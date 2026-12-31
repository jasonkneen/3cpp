import { RenderObjectRefreshType as refresh } from "./utils.js";

const dynamicDraw=35048;
const fields=(`alphaMap alphaTest anisotropy anisotropyMap anisotropyRotation aoMap aoMapIntensity
  attenuationColor attenuationDistance bumpMap bumpScale clearcoat clearcoatMap clearcoatNormalMap
  clearcoatNormalScale clearcoatRoughness clearcoatRoughnessMap color dashOffset dashSize
  diffuseRoughness diffuseRoughnessMap dispersion displacementBias displacementMap displacementScale
  emissive emissiveIntensity emissiveMap envMap envMapIntensity envMapRotation gapSize gradientMap
  ior iridescence iridescenceIOR iridescenceMap iridescenceThicknessMap iridescenceThicknessMaximum
  iridescenceThicknessMinimum lightMap lightMapIntensity linewidth map matcap metalness metalnessMap
  normalMap normalScale opacity reflectivity refractionRatio retroreflectivity rotation roughness
  roughnessMap scale sheen sheenColor sheenColorMap sheenRoughness sheenRoughnessMap shininess
  size specular specularColor specularColorMap specularIntensity specularIntensityMap specularMap
  steps thickness thicknessMap transmission transmissionMap wireframe`).split(/\s+/);
const geometryCache=new WeakMap(), textureCache=new WeakMap(), targetCache=new WeakMap();
function resource(cache,key,create) {
  if (!cache.has(key)) {
    const value=create();
    cache.set(key,value);
    (key.renderTarget ?? key).addEventListener?.("dispose",()=>value._version++);
  }
  return cache.get(key);
}
function sameArray(a,b) {
  return a===b || (a && b && a.length===b.length && a.every((v,i)=>v===b[i]));
}
function changed(data,key,value) {
  if (data[key]===value) return false;
  data[key]=value;
  return true;
}
function streams(object) {
  const state={};
  if (object.isInstancedMesh) {
    state.instanceMatrix=object.instanceMatrix;
    state.instanceColor=object.instanceColor;
    state.instanceMatrixVersion=object.instanceMatrix.version;
    state.instanceColorVersion=object.instanceColor?.version ?? null;
    state.morphTextureVersion=object.morphTexture?.version ?? null;
  }
  if (object.isBatchedMesh) {
    state.matricesTextureVersion=object._matricesTexture?.version ?? object._version;
    state.colorsTextureVersion=object._colorsTexture?.version ?? null;
    state.indirectTextureVersion=object._indirectTexture?.version ?? null;
  }
  return state;
}

// Share a change counter for each resource. Two objects using the same
// geometry must both refresh when the first one detects a changed attribute.
export class NodeMaterialObserver {
  constructor(builder) {
    this.renderObjects=new WeakMap();
    this.materials=new WeakMap();
    this.lightSets=new WeakMap();
    this.hasNode=this.containsNode(builder);
    this.hasAnimation=!!builder.object?.isSkinnedMesh;
    this.refreshUniforms=fields;
    this.renderId=0;
  }
  containsNode({material,context={}}) {
    return Object.values(material ?? {}).some(value=>value?.isNode) ||
      !!(context.modelViewMatrix || context.modelNormalViewMatrix || context.getAO || context.getGI || context.getShadow);
  }
  hasDynamicInstancing(o) {
    return !!o.isInstancedMesh && (o.instanceMatrix.usage===dynamicDraw || o.instanceColor?.usage===dynamicDraw);
  }
  needsVelocity(renderer) { return !!renderer.getMRT()?.has("velocity"); }
  getOutputTarget(r) {
    return r.getRenderTarget() ?? r.getOutputRenderTarget?.() ?? r.getCanvasTarget?.() ?? r.domElement;
  }
  getOutputTargetData(target,{width,height}) {
    let data=targetCache.get(target);
    if (!data) targetCache.set(target,data={width,height,_version:0});
    else if (width!==data.width || height!==data.height)
      Object.assign(data,{width,height,_version:data._version+1});
    return data;
  }
  getTextureData(texture) { return resource(textureCache,texture,()=>({_version:0})); }
  getTextureTransformData(t) {
    return {matrix:t.matrix.clone(),rotation:t.rotation,offset:t.offset.clone(),
      repeat:t.repeat.clone(),center:t.center.clone()};
  }
  equalsTextureTransform(old,t) {
    if (!t.matrixAutoUpdate) return old.matrix.equals(t.matrix);
    return old.rotation===t.rotation && old.offset.equals(t.offset) &&
      old.repeat.equals(t.repeat) && old.center.equals(t.center);
  }
  _property(value) {
    if (!value?.isTexture) return value?.clone ? value.clone() : value ?? null;
    return {id:value.id,version:value.version,cacheVersion:this.getTextureData(value)._version,
      transform:this.getTextureTransformData(value)};
  }
  getMaterialData(m) {
    let state=this.materials.get(m);
    if (!state) {
      this.materials.set(m,state={_version:0,_renderId:-1});
      for (const key of this.refreshUniforms)
        if (m[key]!==undefined) state[key]=this._property(m[key]);
    }
    return state;
  }
  _updateMaterial(m,id) {
    const state=this.getMaterialData(m);
    if (state._renderId===id) return state;
    state._renderId=id;
    let dirty=false;
    for (const key of this.refreshUniforms) {
      const old=state[key],value=m[key];
      if (old===value || (value==null && old==null)) continue;
      if (value?.isTexture) {
        if (old?.id===value.id && old.version===value.version &&
            old.cacheVersion===this.getTextureData(value)._version &&
            this.equalsTextureTransform(old.transform,value)) continue;
      } else if (value && old?.equals?.(value)) continue;
      state[key]=this._property(value);
      dirty=true;
    }
    if (dirty) state._version++;
    return state;
  }
  getAttributesData(attributes) {
    return Object.fromEntries(Object.entries(attributes).map(([key,a])=>
      [key,{id:a.data?.uuid ?? a.id,version:(a.data ?? a).version}]));
  }
  getGeometryData(g) {
    return resource(geometryCache,g,()=>({_renderId:-1,_version:0,
      attributes:this.getAttributesData(g.attributes),indexId:g.index?.id ?? null,
      indexVersion:g.index?.version ?? null,drawRange:{...g.drawRange}}));
  }
  _updateGeometry(g,id) {
    const state=this.getGeometryData(g);
    if (state._renderId===id) return state;
    state._renderId=id;
    let dirty=changed(state,"indexId",g.index?.id ?? null);
    dirty=changed(state,"indexVersion",g.index?.version ?? null) || dirty;
    for (const key of ["start","count"]) dirty=changed(state.drawRange,key,g.drawRange[key]) || dirty;
    const names=Object.keys(g.attributes);
    if (names.length!==Object.keys(state.attributes).length || names.some(key=>{
      const a=g.attributes[key], b=state.attributes[key];
      return !b || b.id!==(a.data?.uuid ?? a.id) || b.version!==(a.data ?? a).version;
    })) {
      state.attributes=this.getAttributesData(g.attributes);
      dirty=true;
    }
    if (dirty) state._version++;
    return state;
  }
  getLightsData(lights,out=[]) {
    out.length=0;
    for (const light of lights) {
      const value={};
      if (light.isSpotLight && light.map) {
        value.map=light.map.version;
        value.cacheVersion=this.getTextureData(light.map)._version;
      }
      if (light.castShadow && light.shadow) {
        value.shadowMapWidth=light.shadow.mapSize.width;
        value.shadowMapHeight=light.shadow.mapSize.height;
      }
      if (value.map!==undefined || value.shadowMapWidth!==undefined) out.push(value);
    }
    return out;
  }
  getLights(node,renderId) {
    if (!node) return [];
    let data=this.lightSets.get(node);
    if (data?.renderId!==renderId) {
      data={renderId,lights:this.getLightsData(node.getBuiltinLights())};
      this.lightSets.set(node,data);
    }
    return data.lights;
  }
  firstInitialization(item) {
    if (this.renderObjects.has(item)) return false;
    this.getRenderObjectData(item);
    return true;
  }
  getRenderObjectData(item) {
    if (this.renderObjects.has(item)) return this.renderObjects.get(item);
    const {geometry,object,renderer,scene}=item;
    const outputTarget=this.getOutputTarget(renderer);
    const data={
      geometryId:geometry.id,geometryVersion:this.getGeometryData(geometry)._version,
      materialVersion:this.getMaterialData(item.material)._version,
      attributesDisposeVersion:item._geometries?.attributes.disposeVersion,
      worldMatrix:object.matrixWorld.clone(),...streams(object),
      outputTarget,outputTargetVersion:this.getOutputTargetData(outputTarget,item.context)._version,
      environmentIntensity:scene.environmentIntensity,environmentRotation:scene.environmentRotation.clone(),
      environmentVersion:scene.environment ? this.getTextureData(scene.environment)._version : null,
      lights:this.getLightsData(item.lightsNode?.getBuiltinLights() ?? []),
    };
    if (item.bundle) data.version=item.bundle.version;
    if (object.center) data.center=object.center.clone();
    if (object.morphTargetInfluences) data.morphTargetInfluences=object.morphTargetInfluences.slice();
    this.renderObjects.set(item,data);
    return data;
  }
  equals(item,lights,id) {
    const {object,material,geometry,scene}=item, data=this.getRenderObjectData(item);
    if (!data.worldMatrix.equals(object.matrixWorld)) {
      data.worldMatrix.copy(object.matrixWorld);
      return false;
    }
    if (changed(data,"materialVersion",this._updateMaterial(material,id)._version) ||
        changed(data,"outputTargetVersion",this.getOutputTargetData(data.outputTarget,item.context)._version)) return false;
    if (changed(data,"geometryId",geometry.id)) {
      data.geometryVersion=this.getGeometryData(geometry)._version;
      return false;
    }
    if (changed(data,"geometryVersion",this._updateGeometry(geometry,id)._version)) return false;
    if (!sameArray(data.morphTargetInfluences,object.morphTargetInfluences)) {
      data.morphTargetInfluences=object.morphTargetInfluences?.slice();
      return false;
    }
    if (object.isInstancedMesh || object.isBatchedMesh) {
      const next=streams(object);
      if (Object.keys(next).some(k=>data[k]!==next[k])) {
        Object.assign(data,next);
        return false;
      }
    }
    if (lights.length!==data.lights.length || lights.some((light,i)=>
      Object.keys(light).length!==Object.keys(data.lights[i]).length ||
      Object.keys(light).some(key=>light[key]!==data.lights[i][key]))) {
      data.lights=lights;
      return false;
    }
    if (scene.environment) {
      const version=this.getTextureData(scene.environment)._version;
      if (version!==data.environmentVersion || scene.environmentIntensity!==data.environmentIntensity ||
          !scene.environmentRotation.equals(data.environmentRotation)) {
        data.environmentIntensity=scene.environmentIntensity;
        data.environmentRotation.copy(scene.environmentRotation);
        data.environmentVersion=version;
        return false;
      }
    }
    if (object.center && !data.center.equals(object.center)) {
      data.center.copy(object.center);
      return false;
    }
    if (item.bundle) data.version=item.bundle.version;
    return true;
  }
  hasDisposedAttributes(item,data) {
    const attributes=item._geometries.attributes;
    for (const buffer of item.getVertexBuffers()) if (!attributes.has(buffer)) return true;
    const index=item.getIndex();
    if (index && !attributes.has(index)) return true;
    data.attributesDisposeVersion=attributes.disposeVersion;
    return false;
  }
  needsRefresh(item,frame) {
    if (this.hasNode || this.hasAnimation || this.hasDynamicInstancing(item.object) ||
        this.firstInitialization(item) || this.needsVelocity(frame.renderer)) return refresh.FULL;
    const data=this.getRenderObjectData(item);
    const shared=this.renderId!==frame.renderId;
    this.renderId=frame.renderId;
    const targetChanged=changed(data,"outputTarget",this.getOutputTarget(frame.renderer));
    const disposed=data.attributesDisposeVersion!==item._geometries?.attributes.disposeVersion &&
      this.hasDisposedAttributes(item,data);
    const fixed=item.object.static || (item.bundle?.static && item.bundle.version===data.version);
    if (!fixed && !this.equals(item,this.getLights(item.lightsNode,frame.renderId),frame.renderId)) return refresh.FULL;
    return targetChanged || disposed ? refresh.FULL : shared ? refresh.SHARED : refresh.NONE;
  }
}
