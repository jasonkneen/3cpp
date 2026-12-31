import { Matrix4 } from "./math.js";
import { Node, uniform, varying, renderGroup, batchIndirectIndex } from "./tsl-core.js";

// Keep the two clip positions homogeneous until the fragment stage. Dividing
// before interpolation introduces false motion on triangles with depth.
export const positionPrevious=varying(new Node("vec3",[],s=>{
  s.link.previous=true;
  if (s.object?.isInstancedMesh) s.link.previousIndex=s.build(batchIndirectIndex);
  return "nodePreviousLocal";
},true),"positionPrevious");

export class VelocityNode extends Node {
  static get type() { return "VelocityNode"; }
  constructor() {
    super("vec2",[],s=>s.build(this.setup(s)),true);
    this.updateType=this.updateAfterType="object";
    this.projectionMatrix=null;
    this.previousModelWorldMatrix=uniform(new Matrix4());
    this.previousCameraViewMatrix=uniform(new Matrix4()).setGroup(renderGroup);
    this.previousProjectionMatrix=uniform(new Matrix4()).setGroup(renderGroup);
    this.currentProjectionMatrix=uniform(new Matrix4()).setGroup(renderGroup);
    this._history=new WeakMap();
  }
  setProjectionMatrix(matrix) { this.projectionMatrix=matrix; }
  _state(renderer) {
    const key=renderer ?? this;
    let data=this._history.get(key);
    if (!data) this._history.set(key,data={cameras:new WeakMap(),models:new WeakMap()});
    return data;
  }
  update({renderer,frameId,camera,object}) {
    const {cameras,models}=this._state(renderer);
    this.previousModelWorldMatrix.value.copy(models.get(object) ?? object.matrixWorld);
    let view=cameras.get(camera);
    const projection=this.projectionMatrix ?? camera.projectionMatrix;
    if (!view) {
      view={projection:projection.clone(),inverse:camera.matrixWorldInverse.clone(),
        lastProjection:new Matrix4(),lastInverse:new Matrix4()};
      cameras.set(camera,view);
    }
    if (view.frame!==frameId || view.frame===undefined) {
      view.frame=frameId;
      view.lastProjection.copy(view.projection);
      view.lastInverse.copy(view.inverse);
      view.projection.copy(projection);
      view.inverse.copy(camera.matrixWorldInverse);
    }
    this.previousCameraViewMatrix.value.copy(view.lastInverse);
    this.previousProjectionMatrix.value.copy(view.lastProjection);
    this.currentProjectionMatrix.value.copy(view.projection);
  }
  updateAfter({renderer,object}) {
    const {models}=this._state(renderer);
    let last=models.get(object);
    if (!last) models.set(object,last=new Matrix4());
    last.copy(object.matrixWorld);
  }
  setup() {
    // The inline vertex expressions run after displacement and positionNode.
    const now=varying(new Node("vec4",[],s=>
      "("+s.build(this.currentProjectionMatrix)+"*"+(s.link.localInstances ? "cpp3BaseView" : "modelViewMatrix")+"*vec4(transformed,1.))",true));
    const then=varying(new Node("vec4",[],s=>
      "("+s.build(this.previousProjectionMatrix)+"*"+s.build(this.previousCameraViewMatrix)+
        "*"+s.build(this.previousModelWorldMatrix)+"*vec4("+s.build(positionPrevious)+",1.))",true));
    return now.xy.div(now.w).sub(then.xy.div(then.w));
  }
}
export const velocity=new VelocityNode();
