import { Frustum, Matrix4 } from "./math.js";
import { FrustumArray } from "./math-extra.js";
import { Vector4 } from "./spatial.js";

// The default renderer sends bounds and transforms to arrange() in bulk.
// Subclasses can instead edit a render list before it crosses the native
// boundary, including replacing a material or emitting extra draws.
export class StandardDrawingPipeline {
  renderer=null;
  _frustum=new Frustum();
  _projection=new Matrix4();
  _center=new Vector4();
  prepareAsync() { return this.renderer?.init?.(); }
  dispose() { this._frustumArray=null; this.renderer=null; }
  begin(camera,renderContext={}) {
    this._projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if (camera.isArrayCamera) {
      this._frustumArray=renderContext.frustumArray ??= new FrustumArray();
      this._frustumArray.setFromArrayCamera(camera);
    } else this._frustum.setFromProjectionMatrix(this._projection,camera.coordinateSystem,camera.reversedDepth);
  }
  beginRenderList(list) { list.begin(); }
  finishRenderList(list) { list.finish(); }
  isCulled(object,camera) {
    return object.frustumCulled && !this._bundleDepth &&
      !object.intersectsFrustum(camera.isArrayCamera ? this._frustumArray : this._frustum);
  }
  pushRenderItem(list,object,geometry,material,order,z,group,clipping) {
    list.push(object,geometry,material,order,z,group,clipping);
  }
  project(object,camera,order,list,clipping) {
    if (!object.visible) return;
    if (object.layers.test(camera.layers)) {
      if (object.isGroup) {
        order=object.renderOrder;
        if (object.isClippingGroup && object.enabled) clipping=clipping?.getGroupContext(object);
      } else if (object.isLOD && object.autoUpdate) object.update(camera);
      else if (object.isLight) list.pushLight(object);
      else if ((object.isMesh || object.isLine || object.isPoints || object.isSprite) &&
               !this.isCulled(object,camera)) {
        const {geometry,material}=object;
        let z=0;
        if (this.renderer?.sortObjects!==false) {
          const pos=this._center.set(0,0,0,1);
          if (!object.isSprite && !object.isBatchedMesh) {
            if (!geometry.boundingSphere) geometry.computeBoundingSphere();
            const {x,y,z}=geometry.boundingSphere.center;
            pos.set(x,y,z,1);
          }
          z=pos.applyMatrix4(object.matrixWorld).applyMatrix4(this._projection).z;
        }
        if (Array.isArray(material)) {
          for (const group of geometry.groups) {
            const m=material[group.materialIndex];
            if (m?.visible) this.pushRenderItem(list,object,geometry,m,order,z,group,clipping);
          }
        } else if (material.visible) this.pushRenderItem(list,object,geometry,material,order,z,null,clipping);
      }
    }
    for (const child of object.children) this.project(child,camera,order,list,clipping);
  }
}

class DrawingList {
  opaque=[];
  transparent=[];
  transparentDoublePass=[];
  lightsArray=[];
  renderItems=[];
  bundles=[];
  constructor(renderer,scene,camera) {
    this.scene=scene;
    this.camera=camera;
    this.lighting=renderer.lighting;
    this.lightsNode=renderer.lighting.getNode(scene);
  }
  begin() {
    this.renderItemsIndex=this.opaque.length=this.transparent.length=this.transparentDoublePass.length=0;
    this.lightsArray.length=this.bundles.length=this.occlusionQueryCount=0;
  }
  getNextRenderItem(object,geometry,material,groupOrder,z,group,clippingContext) {
    const entry={object,geometry,material,groupOrder,z,group,clippingContext,
      renderOrder:object.renderOrder,id:object.id};
    return this.renderItems[this.renderItemsIndex++]=entry;
  }
  _insert(method,object,geometry,material,order,z,group,clipping) {
    const entry=this.getNextRenderItem(object,geometry,material,order,
      this.camera.reversedDepth ? -z : z,group,clipping);
    if (object.occlusionTest) this.occlusionQueryCount++;
    if (material.transparent || material.transmission>0 || material.transmissionNode || material.backdropNode) {
      this.transparent[method](entry);
      if (material.side===2 && !material.forceSinglePass) this.transparentDoublePass[method](entry);
    } else this.opaque[method](entry);
  }
  push(...args) { this._insert("push",...args); }
  unshift(...args) { this._insert("unshift",...args); }
  pushLight(light) { this.lightsArray.push(light); }
  pushBundle(bundle) { this.bundles.push(bundle); }
  finish() {
    this.renderItems.length=this.renderItemsIndex;
    this.lightsNode.setLights(this.lightsArray);
  }
}

export function standardDrawing(pipeline) {
  return pipeline.constructor===StandardDrawingPipeline &&
    ["begin","beginRenderList","finishRenderList","project","isCulled","pushRenderItem"]
      .every(name=>pipeline[name]===StandardDrawingPipeline.prototype[name]);
}

export function projectList(renderer,scene,camera,clipping) {
  const pipeline=renderer.drawingPipeline;
  const list=new DrawingList(renderer,scene,camera);
  const context={camera,scene,renderTarget:renderer.getRenderTarget(),clippingContext:clipping,frustumArray:null};
  pipeline.begin(camera,context);
  pipeline.beginRenderList(list);
  pipeline.project(scene,camera,0,list,clipping);
  pipeline.finishRenderList(list);
  return list;
}
