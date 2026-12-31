import * as T from "./core.js";
import * as geometries from "./geometry.js";
import { Sphere } from "./spatial.js";
import { Loader, FileLoader, ImageLoader } from "./loaders.js";
import { CubeTexture, LoaderUtils } from "./textures.js";
import { DataArrayTexture, Data3DTexture } from "./resources.js";
import { MaterialLoader } from "./material-loader.js";
import { NodeLoader, NodeMaterialLoader } from "./node-loader.js";
import { AnimationClip } from "./animation.js";
import { Line2, LineSegments2, Wireframe, LineSegmentsGeometry, LineGeometry, WireframeGeometry2 } from "./lines.js";
import { Sprite, BatchedMesh } from "./objects.js";
import { readBatch } from "./batch-document.js";
import { Bone, Skeleton, SkinnedMesh } from "./skeleton.js";
import { LightProbe, RectAreaLight, IESSpotLight, ProjectorLight } from "./lights.js";

const arrays = { Float32Array, Float64Array, Int8Array, Int16Array, Int32Array,
  Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array };
function typed(type, data) {
  if (!Object.hasOwn(arrays,type)) throw TypeError("Unknown array type " + type);
  return new arrays[type](data);
}
function file(loader) {
  return new FileLoader(loader.manager).setPath(loader.path).setRequestHeader(loader.requestHeader)
    .setWithCredentials(loader.withCredentials).setPriority(loader.priority).setCache(loader.cache);
}
function assignFields(target,source,keys) {
  for (const key of keys) if (source[key] !== undefined) target[key] = source[key];
  return target;
}
function attribute(item, data, buffers, views) {
  let a;
  if (item.isInterleavedBufferAttribute) {
    const key = item.data;
    if (!views.has(key)) {
      const b = data.interleavedBuffers[key];
      if (!b) throw Error("Missing interleaved buffer " + key);
      if (b.buffer && !buffers.has(b.buffer)) {
        const words = data.arrayBuffers[b.buffer];
        if (!words) throw Error("Missing array buffer " + b.buffer);
        buffers.set(b.buffer,new Uint32Array(words).buffer);
      }
      const array = typed(b.type,b.buffer ? buffers.get(b.buffer) : b.array).subarray(0,b.length);
      const Class = b.isInstancedInterleavedBuffer ? T.InstancedInterleavedBuffer : T.InterleavedBuffer;
      const view = new Class(array,b.stride ?? b.itemSize,b.meshPerAttribute);
      view.uuid = key;
      if (b.usage != null) view.usage = b.usage;
      views.set(key,view);
    }
    a = new T.InterleavedBufferAttribute(views.get(key),item.itemSize,item.offset,item.normalized);
  } else {
    const Class = item.isInstancedBufferAttribute ? T.InstancedBufferAttribute : T.BufferAttribute;
    a = new Class(typed(item.type,item.array),item.itemSize,item.normalized,item.meshPerAttribute);
    assignFields(a,item,["usage","gpuType","updateRange"]);
  }
  return assignFields(a,item,["name"]);
}

export class BufferGeometryLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    file(this).setResponseType("json").load(url,json => {
      let result;
      try { result = this.parse(json); }
      catch (error) {
        this.manager.itemError(url);
        if (onError) return onError(error);
        throw error;
      }
      onLoad?.(result);
    },onProgress,onError);
  }
  parse(json) {
    const data = json.data ?? json;
    const geometry=json.type==="LineGeometry" ? new LineGeometry() :
      json.type==="LineSegmentsGeometry" ? new LineSegmentsGeometry() :
      json.type==="WireframeGeometry2" ? new WireframeGeometry2() :
      json.isInstancedBufferGeometry || json.type==="InstancedBufferGeometry" ?
        new T.InstancedBufferGeometry() : new T.BufferGeometry();
    const buffers = new Map(), views = new Map();
    const make = item => attribute(item,data,buffers,views);
    if (data.index) geometry.setIndex(make({...data.index,itemSize:1}));
    for (const [name,item] of Object.entries(data.attributes ?? {})) geometry.setAttribute(name,make(item));
    for (const [name,list] of Object.entries(data.morphAttributes ?? {}))
      geometry.morphAttributes[name] = list.map(make);
    geometry.morphTargetsRelative = !!data.morphTargetsRelative;
    for (const group of data.groups ?? data.drawcalls ?? data.offsets ?? [])
      geometry.addGroup(group.start,group.count,group.materialIndex);
    const sphere = data.boundingSphere;
    if (sphere) geometry.boundingSphere = new Sphere(
      new T.Vector3().fromArray(sphere.center ?? [0,0,0]),sphere.radius);
    assignFields(geometry,json,["name","uuid","userData","instanceCount"]);
    if (data.drawRange) geometry.setDrawRange(data.drawRange.start,data.drawRange.count);
    return geometry;
  }
}

function byID(items, create) {
  const out = Object.create(null);
  for (const item of items ?? []) if (!Object.hasOwn(out,item.uuid)) out[item.uuid] = create(item);
  return out;
}
const custom = new Map();

export class ObjectLoader extends Loader {
  static registerGeometry(type, Class) { custom.set(type,Class); }
  load(url, onLoad, onProgress, onError) {
    const handle = error => {
      this.manager.itemError(url);
      if (onError) onError(error);
      else console.error(error);
    };
    this.loadAsync(url,onProgress).then(onLoad,handle);
  }
  async loadAsync(url, onProgress) {
    const base = this.resourcePath || LoaderUtils.extractUrlBase(this.path+url);
    const json = await file(this).setResponseType("json").loadAsync(url,onProgress);
    return this.parseAsync(json,base);
  }
  parse(json,onLoad) {
    let root;
    const images = this.parseImages(json.images,() => onLoad?.(root));
    root = this._parse(json,images);
    if (!this._hasExternalImages(json.images)) onLoad?.(root);
    return root;
  }
  async parseAsync(json,base = this.resourcePath) {
    return this._parse(json,await this.parseImagesAsync(json.images,base));
  }
  _parse(json,images) {
    if (!json.object) throw Error("Expected a scene or object JSON document");
    const shapes = this.parseShapes(json.shapes);
    const geometry = this.parseGeometries(json.geometries,shapes);
    const textures = this.parseTextures(json.textures,images);
    const materials = this.parseMaterials(json.materials,textures,json.nodes);
    const animations = this.parseAnimations(json.animations);
    const root = this.parseObject(json.object,geometry,materials,textures,animations);
    this.bindSkeletons(root,this.parseSkeletons(json.skeletons,root));
    this.bindLightTargets(root);
    return root;
  }
  parseShapes(items) { return byID(items,item => new T.Shape().fromJSON(item)); }
  parseAnimations(items) { return byID(items,item => AnimationClip.parse(item)); }
  parseMaterials(items,textures,nodes) {
    const loader=nodes ? new NodeMaterialLoader(this.manager).setNodes(
      new NodeLoader(this.manager).setTextures(textures).parseNodes(nodes)) : new MaterialLoader(this.manager);
    loader.setTextures(textures);
    return byID(items,item => loader.parse(item));
  }
  parseGeometries(items,shapes = {}) {
    const loader = new BufferGeometryLoader(this.manager);
    return byID(items,item => {
      const Class = custom.get(item.type) ?? geometries[item.type];
      let g;
      if (item.data || item.type === "BufferGeometry" || item.type === "InstancedBufferGeometry")
        g = loader.parse(item);
      else if (Class?.fromJSON) g = Class.fromJSON(item,shapes);
      else if (item.type === "LatheGeometry")
        g = new T.LatheGeometry(item.points.map(p=>new T.Vector2(p.x,p.y)),item.segments,item.phiStart,item.phiLength);
      else throw Error("Unregistered geometry " + item.type);
      return assignFields(g,item,["name","uuid","userData"]);
    });
  }
  parseSkeletons(items,root) {
    const bones = Object.create(null);
    root.traverse(o=>{if (o.isBone) bones[o.uuid] = o;});
    return byID(items,item=>new Skeleton().fromJSON(item,bones));
  }
  _hasExternalImages(items) {
    return items?.some(({url})=>[url].flat().some(src=>typeof src === "string"));
  }
  _images(items,base) {
    const loader = new ImageLoader(this.manager).setCrossOrigin(this.crossOrigin);
    const pending = [];
    function decode(src) {
      if (!src) return null;
      if (typeof src !== "string") return {...src,data:typed(src.type,src.data)};
      let image;
      pending.push(new Promise((resolve,reject) => {
        image = loader.load(LoaderUtils.resolveURL(src,base),resolve,undefined,reject);
      }));
      return image;
    }
    const images = byID(items,({url,uuid})=>{
      const source = new T.Source(Array.isArray(url) ? url.map(decode) : decode(url));
      source.uuid = uuid;
      return source;
    });
    return {images,pending};
  }
  parseImages(items,onLoad) {
    const {images,pending} = this._images(items,this.resourcePath);
    if (pending.length) Promise.all(pending).then(() => {
      for (const source of Object.values(images)) source.needsUpdate = true;
      onLoad?.();
    },error=>console.error(error));
    return images;
  }
  async parseImagesAsync(items,base = this.resourcePath) {
    const {images,pending} = this._images(items,base);
    await Promise.all(pending);
    return images;
  }
  parseTextures(items,images) {
    return byID(items,item => {
      const src = images[item.image], data = src?.data;
      const t = item.isDataArrayTexture ? new DataArrayTexture() : item.isData3DTexture ? new Data3DTexture()
        : Array.isArray(data) ? new CubeTexture() : data?.data ? new T.DataTexture() : new T.Texture();
      if (src) t.source = src;
      assignFields(t,item,["uuid","name","mapping","channel","rotation","format","internalFormat",
        "type","colorSpace","minFilter","magFilter","anisotropy","flipY","premultiplyAlpha",
        "unpackAlignment","generateMipmaps","userData","compareFunction"]);
      for (const key of ["offset","repeat","center"]) if (item[key]) t[key].fromArray(item[key]);
      if (item.wrap) [t.wrapS,t.wrapT] = item.wrap;
      if (data) t.needsUpdate = true;
      return t;
    });
  }
  parseObject(d, geometry = {}, materials = {}, textures = {}, animations = {}) {
    const child = item=>this.parseObject(item,geometry,materials,textures,animations);
    const g = geometry[d.geometry];
    const m = Array.isArray(d.material) ? d.material.map(id=>materials[id]) : materials[d.material];
    let o;
    switch (d.type) {
      case "Scene": {
        o = new T.Scene();
        if (typeof d.background === "number") o.background = new T.Color(d.background);
        else if (d.background) o.background = textures[d.background];
        if (d.environment) o.environment = textures[d.environment];
        if (d.fog) {
          const f = d.fog;
          o.fog = f.type === "FogExp2" ? new T.FogExp2(f.color,f.density) : new T.Fog(f.color,f.near,f.far);
          if (f.name) o.fog.name = f.name;
        }
        assignFields(o,d,["backgroundBlurriness","backgroundIntensity","environmentIntensity"]);
        for (const key of ["backgroundRotation","environmentRotation"]) if (d[key])
          o[key] = new T.Euler().fromArray(d[key]);
        break;
      }
      case "PerspectiveCamera":
        o = new T.PerspectiveCamera(d.fov,d.aspect,d.near,d.far);
        break;
      case "OrthographicCamera":
        o = new T.OrthographicCamera(d.left,d.right,d.top,d.bottom,d.near,d.far);
        break;
      case "Mesh": o = new T.Mesh(g,m); break;
      case "Line2": o=new Line2(g,m); break;
      case "LineSegments2": o=new LineSegments2(g,m); break;
      case "Wireframe": o=new Wireframe(g,m); break;
      case "SkinnedMesh":
        o = new SkinnedMesh(g,m);
        assignFields(o,d,["bindMode","skeleton"]);
        if (d.bindMatrix) o.bindMatrix.fromArray(d.bindMatrix);
        break;
      case "BatchedMesh":
        o = readBatch(BatchedMesh,g,m,d,textures);
        break;
      case "InstancedMesh":
        o = new T.InstancedMesh(g,m,d.count);
        if (d.instanceMatrix) o.instanceMatrix.array.set(d.instanceMatrix.array);
        if (d.instanceColor)
          o.instanceColor = new T.InstancedBufferAttribute(new Float32Array(d.instanceColor.array),3);
        break;
      case "Sprite":
        o = new Sprite(m);
        if (d.center) o.center.fromArray(d.center);
        break;
      case "Bone": o = new Bone(); break;
      case "LOD": o = new T.LOD(); break;
      case "Group": o = new T.Group(); break;
      case "BundleGroup": o = new T.BundleGroup(); break;
      case "Line": case "LineSegments": case "LineLoop": case "Points": o = new T[d.type](g,m); break;
      case "LightProbe":
        o = new LightProbe(undefined,d.intensity);
        if (d.sh) o.sh.fromArray(d.sh);
        break;
      case "RectAreaLight": o = new RectAreaLight(d.color,d.intensity,d.width,d.height); break;
      case "AmbientLight": case "DirectionalLight": o = new T[d.type](d.color,d.intensity); break;
      case "PointLight": o = new T.PointLight(d.color,d.intensity,d.distance,d.decay); break;
      case "IESSpotLight":
      case "ProjectorLight":
      case "SpotLight": {
        const Lamp=d.type==="SpotLight" ? T.SpotLight : d.type==="IESSpotLight" ? IESSpotLight : ProjectorLight;
        o = new Lamp(d.color,d.intensity,d.distance,d.angle,d.penumbra,d.decay);
        if (d.aspect!=null) o.aspect=d.aspect;
        for (const key of ["map","iesMap"]) if (d[key]) o[key]=textures[d[key]];
        break;
      }
      case "HemisphereLight": o = new T.HemisphereLight(d.color,d.groundColor,d.intensity); break;
      default: o = new T.Object3D();
    }
    assignFields(o,d,["uuid","name","userData","visible","receiveShadow","castShadow",
      "frustumCulled","renderOrder","matrixAutoUpdate","matrixWorldAutoUpdate","static"]);
    if (o.isCamera) {
      assignFields(o,d,["zoom","focus","filmGauge","filmOffset","view"]);
      o.updateProjectionMatrix?.();
    }
    if (d.layers != null) o.layers.mask = d.layers;
    if (d.pivot) o.pivot = new T.Vector3().fromArray(d.pivot);
    if (d.up) o.up.fromArray(d.up);
    if (d.matrix) {
      o.matrix.fromArray(d.matrix);
      if (o.matrixAutoUpdate) o.matrix.decompose(o.position,o.quaternion,o.scale);
    } else {
      if (d.position) o.position.fromArray(d.position);
      if (d.rotation) o.rotation.fromArray(d.rotation);
      if (d.quaternion) o.quaternion.fromArray(d.quaternion);
      if (d.scale) o.scale.fromArray(d.scale);
    }
    if (o.isLight && d.target) o.target = d.target;
    if (o.shadow && d.shadow) {
      assignFields(o.shadow,d.shadow,["bias","normalBias","radius","intensity","blurSamples","autoUpdate","focus","aspect","mapType"]);
      if (d.shadow.mapSize) o.shadow.mapSize.fromArray(d.shadow.mapSize);
      if (d.shadow.camera) o.shadow.camera = child(d.shadow.camera);
    }
    if (d.morphTargetInfluences) o.morphTargetInfluences = [...d.morphTargetInfluences];
    if (d.animations) o.animations = d.animations.map(id => animations[id]).filter(Boolean);
    for (const item of d.children ?? []) o.add(child(item));
    if (o.isLOD) {
      if (d.autoUpdate != null) o.autoUpdate = d.autoUpdate;
      for (const {object,distance,hysteresis} of d.levels ?? []) {
        const item = o.getObjectByProperty("uuid",object);
        if (item) o.levels.push({object:item,distance,hysteresis:hysteresis ?? 0});
      }
    }
    return o;
  }
  bindSkeletons(root,skeletons) {
    root.traverse(o => {
      if (!o.isSkinnedMesh || typeof o.skeleton !== "string") return;
      const skeleton = skeletons[o.skeleton];
      if (!skeleton) throw Error("Missing skeleton " + o.skeleton);
      o.bind(skeleton,o.bindMatrix);
    });
  }
  bindLightTargets(root) {
    root.traverse(o => {
      if (o.isLight && typeof o.target === "string")
        o.target = root.getObjectByProperty("uuid",o.target) ?? new T.Object3D();
    });
  }
}

export class NodeObjectLoader extends ObjectLoader {
  constructor(manager) {
    super(manager);
    this.nodes={};
    this.nodeMaterials={};
  }
  setNodes(classes) { this.nodes=classes; return this; }
  setNodeMaterials(classes) { this.nodeMaterials=classes; return this; }
  parseNodes(items,textures) {
    return new NodeLoader(this.manager).setNodes(this.nodes).setTextures(textures).parseNodes(items);
  }
  parseMaterials(items,textures,nodeData) {
    const loader=new NodeMaterialLoader(this.manager).setNodeMaterials(this.nodeMaterials)
      .setTextures(textures).setNodes(this.parseNodes(nodeData,textures));
    return byID(items,item=>loader.parse(item));
  }
}
