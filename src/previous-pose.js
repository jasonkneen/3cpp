import { DataTexture, RGBAFormat } from "./core.js";
import { FloatType } from "./constants.js";
import { Node } from "./tsl-core.js";

// Cache by source and renderer, independent of materials, groups and the
// current camera's sort order. A batch transform is indexed by its stable id.
const histories=new WeakMap();
function snapshot({frameId,renderer,object}) {
  const batch=object._batchOwner, rig=object.skeleton;
  const key=rig?.boneTexture ?? batch ?? object;
  const data=rig?.boneMatrices ?? batch?._matrices ?? object.instanceMatrix.array;
  const version=rig?.boneTexture.version ?? batch?._version ?? object.instanceMatrix.version;
  let cache=histories.get(renderer);
  if (!cache) histories.set(renderer,cache=new WeakMap());
  let state=cache.get(key);
  if (state && state.source!==data) {
    state.dispose();
    state=null;
  }
  if (!state) {
    const width=Math.max(4,Math.min(data.length/4,2048)), height=Math.max(1,Math.ceil(data.length/(4*width)));
    const pixels=new Float32Array(width*height*4);
    pixels.set(data);
    const texture=new DataTexture(pixels,width,height,RGBAFormat,FloatType);
    texture.needsUpdate=true;
    function dispose() {
      texture.dispose();
      cache.delete(key);
      key.removeEventListener("dispose",dispose);
    }
    key.addEventListener("dispose",dispose);
    state={source:data,texture,version,frameId,dispose};
    cache.set(key,state);
  }
  if (state.frameId!==frameId) {
    state.frameId=frameId;
    // A changed pose is read on the following frame. Stable instances
    // neither copy their matrix array nor re-upload the texture.
    if (state.pending) {
      const pixels=state.texture.image.data;
      state.texture.image.data=state.next;
      state.texture.needsUpdate=true;
      state.next=pixels;
      state.pending=false;
    }
    if (state.version!==version) {
      state.next ??= new Float32Array(state.texture.image.data.length);
      state.next.set(data);
      state.version=version;
      state.pending=true;
    }
  }
  if (rig) {
    rig.previousBoneTexture=state.texture;
    rig.previousBoneMatrices=state.texture.image.data;
  }
  return state.texture;
}

const historyShader=`uniform highp sampler2D previousPose;
mat4 previousTransform(int id){
 int width=textureSize(previousPose,0).x;
 int b=id*4;
 ivec2 p=ivec2(b%width,b/width);
 return mat4(texelFetch(previousPose,p,0),texelFetch(previousPose,p+ivec2(1,0),0),
   texelFetch(previousPose,p+ivec2(2,0),0),texelFetch(previousPose,p+ivec2(3,0),0));
}
`;

// Only graphs consuming positionPrevious or velocity need this sampler.
export function previousVertex(shader,object,index) {
  if (!object?.isSkinnedMesh && !object?.isInstancedMesh) return "position";
  const binding=shader.uniforms.previousPose={value:null};
  shader.nodeUpdates.push(new Node("void").onObjectUpdate(frame=>{
    binding.value=snapshot(frame);
  }));
  shader.vertexShader=historyShader+shader.vertexShader;
  if (object.isSkinnedMesh)
    return `(skinInverse*(previousTransform(int(skinIndex.x))*skinWeight.x+
      previousTransform(int(skinIndex.y))*skinWeight.y+
      previousTransform(int(skinIndex.z))*skinWeight.z+
      previousTransform(int(skinIndex.w))*skinWeight.w)*skinBind*vec4(position,1.)).xyz`;
  return "(previousTransform(int("+index+"))*vec4(position,1.)).xyz";
}
