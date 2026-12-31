import { Matrix3, Matrix4, Vector3 } from "./math.js";
import {
  Node, uniform, renderGroup, vec3, vec4, varying, positionGeometry, positionView,
  positionWorld, cameraProjectionMatrix, cameraViewMatrix, modelWorldMatrix, modelScale,
  cameraPosition, modelPosition,
} from "./tsl-core.js";

// Multi-camera views are submitted separately. A render-scoped uniform
// follows the active eye, including nested draws to a different target.
const eye = frame => {
  const view = frame.renderer?._eye;
  return view?.camera === frame.camera ? view : null;
};
export const cameraIndex = uniform(0,"uint").setGroup(renderGroup).onRenderUpdate(f=>eye(f)?.index ?? 0);
export const cameraViewport = uniform([0,0,1,1],"vec4").setGroup(renderGroup).onRenderUpdate(f=>{
  const bounds = eye(f)?.viewport;
  if (bounds) return bounds;
  const {width,height} = f.renderer._surfaceSize();
  return [0,0,width,height];
});
export const cameraNormalMatrix = uniform(new Matrix3()).setGroup(renderGroup)
  .onRenderUpdate(({camera})=>camera.normalMatrix);
export const mediumpModelViewMatrix = cameraViewMatrix.mul(modelWorldMatrix);
const defaultProjection=cameraProjectionMatrix.mul(vec4(positionView,1));
export const modelViewProjection = varying(new Node("vec4",[],s=>
  s.build(s.context.setupModelViewProjection?.() ?? defaultProjection),true));

const sources = new WeakMap();
function fromLight(light,key,create) {
  if (!light?.isLight) throw TypeError("A light is required");
  let values = sources.get(light);
  if (!values) sources.set(light,values={});
  return values[key] ??= create();
}
function location(read) {
  return uniform(new Vector3()).setGroup(renderGroup)
    .onRenderUpdate((_,self)=>self.value.setFromMatrixPosition(read().matrixWorld));
}
export const lightPosition = light => fromLight(light,"world",()=>location(()=>light));
export const lightTargetPosition = light => fromLight(light,"target",()=>location(()=>light.target));
export const lightViewPosition = light => fromLight(light,"view",
  ()=>cameraViewMatrix.mul(vec4(lightPosition(light),1)).xyz);
export const lightTargetDirection = light =>
  cameraViewMatrix.transformDirection(lightPosition(light).sub(lightTargetPosition(light)));
export const lightShadowMatrix = light => fromLight(light,"shadow",()=>
  uniform(new Matrix4()).setGroup(renderGroup).onRenderUpdate(({camera,renderer})=>{
    const shadow = light.shadow;
    if (!shadow) throw TypeError("Light has no shadow camera");
    if (!light.castShadow || !renderer.shadowMap.enabled) {
      if (shadow.camera.coordinateSystem !== camera.coordinateSystem) {
        shadow.camera.coordinateSystem = camera.coordinateSystem;
        shadow.camera.updateProjectionMatrix();
      }
      shadow.updateMatrices(light);
    }
    return shadow.matrix;
  }));
export function lightProjectionUV(light,position=positionWorld) {
  const coords = lightShadowMatrix(light).mul(vec4(position,1));
  return coords.xyz.div(coords.w);
}

// Produce a clip-space vertex directly. The selected axes follow the eye
// without changing the object's world matrix or flattening its scale.
export function billboarding({position=null,horizontal=true,vertical=false,horizontalRotation=false}={}) {
  const center = position == null ? modelPosition : vec3(position);
  const origin = cameraViewMatrix.mul(vec4(center,1)).xyz;
  const basis = mediumpModelViewMatrix;
  let right = horizontal ? vec3(modelScale.x,0,0) : basis[0].xyz;
  let up = vertical ? vec3(0,modelScale.y,0) : basis[1].xyz;
  let forward = vec3(0,0,1);
  if (horizontalRotation) {
    const delta = cameraPosition.sub(center);
    const look = vec3(delta.x,0,delta.z).normalize();
    right = cameraViewMatrix.mul(vec4(look.z,0,look.x.negate(),0)).xyz.mul(modelScale.x);
    up = cameraViewMatrix[1].xyz.mul(modelScale.y);
    forward = cameraViewMatrix.mul(vec4(look,0)).xyz.mul(modelScale.z);
  }
  const view = origin.add(right.mul(positionGeometry.x),up.mul(positionGeometry.y),forward.mul(positionGeometry.z));
  return cameraProjectionMatrix.mul(vec4(view,1));
}
