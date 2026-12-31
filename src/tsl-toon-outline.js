import {
  PassNode, nodeObject, vec3, vec4, normalLocal, positionLocal, cameraProjectionMatrix, modelViewMatrix,
} from "./tsl-core.js";

// Expand the back faces in clip space. Multiplying by w preserves the
// screen-space border width as a perspective camera moves.
export class ToonOutlinePassNode extends PassNode {
  static get type() { return "ToonOutlinePassNode"; }
  constructor(scene,camera,colorNode=vec3(0),thicknessNode=.003,alphaNode=1) {
    super(PassNode.COLOR,scene,camera);
    this.name="Outline Pass";
    this.colorNode=nodeObject(colorNode);
    this.thicknessNode=nodeObject(thicknessNode);
    this.alphaNode=nodeObject(alphaNode);
    this._materialCache=new Map();
    this._onMaterialDispose=({target})=>this._release(target);
  }
  _release(source) {
    source.removeEventListener("dispose",this._onMaterialDispose);
    this._materialCache.get(source)?.dispose();
    this._materialCache.delete(source);
  }
  _createMaterial(source) {
    const material=source._createOutlineMaterial();
    material.name="Toon_Outline";
    material.isMeshToonOutlineMaterial=true;
    const projection=cameraProjectionMatrix.mul(modelViewMatrix);
    const clip=projection.mul(vec4(source.positionNode ?? positionLocal,1));
    const outward=projection.mul(vec4(normalLocal,0)).normalize();
    material.vertexNode=clip.add(outward.mul(this.thicknessNode,clip.w));
    material.colorNode=vec4(this.colorNode,this.alphaNode);
    material.positionNode=source.positionNode ?? null;
    material._sourceVersion=source.version;
    return material;
  }
  _getOutlineMaterial(source) {
    if (!source.positionNode) return this._outlineMaterial ??= this._createMaterial(source);
    let outline=this._materialCache.get(source);
    if (!outline || outline._sourceVersion!==source.version || outline.positionNode!==source.positionNode) {
      if (outline) this._release(source);
      outline=this._createMaterial(source);
      this._materialCache.set(source,outline);
      source.addEventListener("dispose",this._onMaterialDispose);
    }
    return outline;
  }
  updateBefore(frame) {
    const {renderer}=frame;
    const previous=renderer.getRenderObjectFunction();
    try {
      renderer.setRenderObjectFunction((object,scene,camera,geometry,material,...rest)=>{
        if ((material.isMeshToonMaterial || material.isMeshToonNodeMaterial) && !material.wireframe) {
          const outline=this._getOutlineMaterial(material);
          renderer.renderObject(object,scene,camera,geometry,outline,...rest);
        }
        renderer.renderObject(object,scene,camera,geometry,material,...rest);
      });
      super.updateBefore(frame);
    } finally {
      renderer.setRenderObjectFunction(previous);
    }
  }
  dispose() {
    for (const source of this._materialCache.keys()) this._release(source);
    this._outlineMaterial?.dispose();
    this._outlineMaterial=null;
    super.dispose();
  }
}

export const toonOutlinePass=(...args)=>new ToonOutlinePassNode(...args);
