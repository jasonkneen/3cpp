import { Object3D, Vector3 } from "./core.js";
import { DepthTexture, WebGLRenderTarget, LinearMipmapLinearFilter } from "./render-target.js";
import { HalfFloatType } from "./constants.js";
import { Node, TextureNode, vec2 } from "./tsl-core.js";
import { screenUV } from "./tsl-screen.js";

const reflectedUV=vec2(screenUV.x.oneMinus(),screenUV.y);
const placeholder=new WebGLRenderTarget(1,1,{depthTexture:new DepthTexture(1,1)});
const reflecting=new WeakSet();
const reflect=(direction,normal)=>direction.addScaledVector(normal,-2*direction.dot(normal));

// Replace the near clip plane by the mirror in view space. Scaling against
// the opposite frustum corner in homogeneous coordinates works for shifted
// perspective and orthographic views, including a reversed depth range.
function clipToMirror(eye,origin,normal) {
  const n=normal.clone().transformDirection(eye.matrixWorldInverse);
  const d=-n.dot(origin.clone().applyMatrix4(eye.matrixWorldInverse));
  const matrix=eye.projectionMatrix,e=matrix.elements;
  e[8]*=-1;
  e[12]*=-1;
  const near=eye.reversedDepth ? 1 : eye.coordinateSystem===2001 ? 0 : -1;
  const far=eye.reversedDepth ? 0 : 1;
  const inv=eye.projectionMatrixInverse.copy(matrix).invert().elements;
  const corner=i=>inv[i]*Math.sign(n.x)+inv[i+4]*Math.sign(n.y)+inv[i+8]*far+inv[i+12];
  const dot=n.x*corner(0)+n.y*corner(1)+n.z*corner(2)+d*corner(3);
  if (Math.abs(dot)<1e-8) return;
  const k=(far-near)/dot;
  e[2]=n.x*k+near*e[3];
  e[6]=n.y*k+near*e[7];
  e[10]=n.z*k+near*e[11];
  e[14]=d*k+near*e[15];
  eye.projectionMatrixInverse.copy(matrix).invert();
}

class ReflectorBaseNode extends Node {
  constructor(textureNode,options) {
    super("void");
    this.isReflectorBaseNode=true;
    this.textureNode=textureNode;
    this.target=options.target ?? new Object3D();
    this.resolutionScale=options.resolution ?? options.resolutionScale ?? 1;
    this.bounces=options.bounces ?? true;
    this.depth=options.depth ?? false;
    this.samples=options.samples ?? 0;
    this.generateMipmaps=options.generateMipmaps ?? false;
    this.updateBeforeType=this.bounces ? "render" : "frame";
    this.virtualCameras=new WeakMap();
    this.renderTargets=new Map();
    this.forceUpdate=this.hasOutput=false;
  }
  isCacheable() { return false; }
  getVirtualCamera(camera) {
    let eye=this.virtualCameras.get(camera);
    if (!eye) {
      eye=camera.clone(false);
      eye.matrixAutoUpdate=eye.matrixWorldAutoUpdate=true;
      this.virtualCameras.set(camera,eye);
    }
    return eye;
  }
  getRenderTarget(eye) {
    let target=this.renderTargets.get(eye);
    if (!target) {
      target=new WebGLRenderTarget(1,1,{
        type:HalfFloatType,samples:this.samples,generateMipmaps:this.generateMipmaps,
        depthTexture:this.depth ? new DepthTexture(1,1) : null,
      });
      if (this.generateMipmaps) target.texture.minFilter=LinearMipmapLinearFilter;
      this.renderTargets.set(eye,target);
    }
    return target;
  }
  updateReference({camera}) { return this.getVirtualCamera(camera); }
  _bind(output) {
    this.textureNode.value=output.texture;
    if (this.depth) this.textureNode.getDepthNode().value=output.depthTexture;
  }
  updateBefore({camera,scene,material,renderer}) {
    const nested=reflecting.has(renderer);
    if (nested && !this.bounces || this._active) return false;
    const eye=this.getVirtualCamera(camera);
    const output=this.getRenderTarget(eye);
    const size=renderer.getDrawingBufferSize();
    const scale=v=>Math.max(1,Math.round(v*this.resolutionScale));
    output.setSize(scale(size.x),scale(size.y));
    const center=new Vector3().setFromMatrixPosition(this.target.matrixWorld);
    const normal=new Vector3(0,0,1).transformDirection(this.target.matrixWorld);
    const offset=new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(center);
    const away=offset.dot(normal)<0 && !this.forceUpdate;
    if (!away) {
      eye.position.copy(reflect(offset,normal)).add(center);
      const forward=new Vector3(0,0,-1).transformDirection(camera.matrixWorld);
      reflect(eye.up.set(0,1,0).transformDirection(camera.matrixWorld),normal);
      eye.lookAt(reflect(forward,normal).add(eye.position));
      eye.near=camera.near;
      eye.far=camera.far;
      eye.layers.mask=camera.layers.mask;
      eye.coordinateSystem=camera.coordinateSystem;
      eye._reversedDepth=camera.reversedDepth;
      eye.updateMatrixWorld(true);
      eye.projectionMatrix.copy(camera.projectionMatrix);
      clipToMirror(eye,center,normal);
    }
    const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    const mrt=renderer.getMRT(),auto=renderer.autoClear,visible=material.visible;
    try {
      reflecting.add(renderer);
      this._active=true;
      material.visible=false;
      renderer.autoClear=true;
      renderer.setMRT(null);
      renderer.setRenderTarget(output);
      if (away) renderer.clear();
      else renderer.render(scene,eye);
      this.hasOutput=!away;
      this.forceUpdate=false;
      this._bind(output);
    } finally {
      material.visible=visible;
      this._active=false;
      if (!nested) reflecting.delete(renderer);
      renderer.autoClear=auto;
      renderer.setMRT(mrt);
      renderer.setRenderTarget(prev,face,level);
    }
  }
  dispose() {
    for (const target of this.renderTargets.values()) target.dispose();
    this.renderTargets.clear();
    this.virtualCameras=new WeakMap();
    super.dispose();
  }
}

export class ReflectorNode extends TextureNode {
  static get type() { return "ReflectorNode"; }
  constructor(options={}) {
    super(options.defaultTexture ?? placeholder.texture,reflectedUV);
    this._reflectorBaseNode=options.reflector ?? new ReflectorBaseNode(this,options);
    this.passNode=this.reflector;
    this.updateType="render";
    this._depthNode=null;
    this.setUpdateMatrix(false);
  }
  get reflector() { return this._reflectorBaseNode; }
  get target() { return this.reflector.target; }
  getDepthNode() {
    if (!this.reflector.depth) throw Error("ReflectorNode requires { depth: true } to sample depth");
    return this.reflector.textureNode._depthNode ??= new ReflectorNode({
      reflector:this.reflector,defaultTexture:placeholder.depthTexture,
    });
  }
  update({camera,object}) {
    // A second mirror can render a different view of this one. Bind the
    // right view again before drawing the plane in the original camera.
    if (object?.isQuadMesh) return;
    const eye=this.reflector.virtualCameras.get(camera);
    const output=eye && this.reflector.renderTargets.get(eye);
    if (output) this.reflector._bind(output);
  }
  clone() {
    return this._copyTo(new ReflectorNode({reflector:this.reflector,defaultTexture:this.value}));
  }
  dispose() {
    if (this===this.reflector.textureNode) this.reflector.dispose();
    super.dispose();
  }
}
export const reflector=options=>new ReflectorNode(options);
