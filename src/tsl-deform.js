import { Node, vec4, varying, instanceIndex, storage, uniform, StorageBufferAttribute, append, referenceAttribute } from "./tsl-core.js";
import { instanceTransform } from "./deform-shader.js";
import { values } from "./engine.js";

// The atlas is evaluated once per vertex. A graph may supply its own
// starting color without changing what vertexColor() reads from geometry.
export function morphColor(color) {
  const base=vec4(color);
  return varying(new Node("vec4",[base],s=>{
    const value=s.build(base);
    return s.geometry?.morphAttributes.color?.length && s.material?.vertexColors ?
      "cpp3MorphColor("+value+")" : value;
  },true));
}

// Only unpack interleaved or normalized streams again after an attribute
// version change. GPU storage inputs can be consumed directly.
const streams=new WeakMap(),poses=new WeakMap();
function stream(geometry,name,size,Type) {
  const input=geometry.getAttribute(name);
  if (input?.itemSize!==size || input.count!==geometry.attributes.position.count)
    throw TypeError("Invalid skinning attribute "+name);
  let node=streams.get(input);
  if (node && node.value.array.constructor===Type) return node;
  const attr=input.data ?? input;
  let version=attr.version;
  const direct=(input.isStorageBufferAttribute || input.isStorageInstancedBufferAttribute) &&
    !input.normalized && input.array instanceof Type;
  const data=direct ? input : new StorageBufferAttribute(values(input,size,Type),size);
  node=storage(data).toReadOnly();
  if (!direct) {
    node.onFrameUpdate(()=>{
      if (attr.version===version) return;
      if (input.count!==data.count) throw RangeError("Rebuild compute skinning after changing vertex count");
      data.array=values(input,size,Type);
      data.needsUpdate=true;
      version=attr.version;
    });
    geometry.addEventListener("dispose",()=>data.dispose());
  }
  streams.set(input,node);
  return node;
}

function transforms(rig) {
  const count=rig.bones.length;
  let node=poses.get(rig);
  if (node && node.bufferCount===count && rig._computeBones===node.value) return node;
  rig._computeBones?.dispose();
  // A storage matrix array avoids a uniform limit on the number of bones.
  const data=new StorageBufferAttribute(rig.boneMatrices.subarray(0,16*count),16);
  rig._computeBones=data;
  node=storage(data,"mat4",count).toReadOnly().onFrameUpdate(()=>{
    rig._computeBones=data;
    if (rig.bones.length!==count) throw RangeError("Rebuild compute skinning after resizing a skeleton");
    rig.update();
    if (data.array.buffer!==rig.boneMatrices.buffer)
      data.array=rig.boneMatrices.subarray(0,16*count);
    data.needsUpdate=true;
  });
  poses.set(rig,node);
  return node;
}

export function computeSkinning(mesh,toPosition=null) {
  if (!mesh?.isSkinnedMesh || !mesh.skeleton?.bones.length)
    throw TypeError("computeSkinning requires a bound SkinnedMesh");
  const geometry=mesh.geometry;
  const input=stream(geometry,"position",3,Float32Array).element(instanceIndex);
  const index=stream(geometry,"skinIndex",4,Uint32Array).element(instanceIndex);
  const weights=stream(geometry,"skinWeight",4,Float32Array).element(instanceIndex);
  const matrices=transforms(mesh.skeleton);
  const bind=uniform(mesh.bindMatrix,"mat4");
  const inverse=uniform(mesh.bindMatrixInverse,"mat4").onObjectUpdate(()=>
    mesh.bindMatrixInverse.copy(mesh.bindMode==="detached" ? mesh.bindMatrix : mesh.matrixWorld).invert());
  const pose=["x","y","z","w"].map(axis=>matrices.element(index[axis]).mul(weights[axis]))
    .reduce((a,b)=>a.add(b));
  const result=inverse.mul(pose.mul(bind.mul(vec4(input,1)))).xyz;
  if (toPosition) toPosition.assign(result);
  return result;
}

function copies(source,batched) {
  return append(new Node("void",[],s=>{
    if (!s.vertex) throw Error("Instance transforms require a vertex shader");
    const current=batched ? s.object?._batchOwner===source : s.object===source ||
      (s.object?.instanceMatrix && s.object.instanceMatrix===source.instanceMatrix);
    if (batched && !current) throw Error("A batch node must address the current BatchedMesh");
    if (!current && !source.instanceMatrix?.isInstancedBufferAttribute)
      throw TypeError("Expected an instanced matrix attribute");
    const matrix=current ? "cpp3InstanceTransform" :
      s.build(referenceAttribute("instanceMatrix","mat4",source));
    s.lines.push(instanceTransform(matrix));
    if (!current && source.instanceColor)
      s.link.instanceTint=s.build(referenceAttribute("instanceColor","vec3",source));
    return "";
  },true));
}

export function instance(matrices,colors=null) {
  return copies({instanceMatrix:matrices,instanceColor:colors},false);
}
export function instancedMesh(mesh) { return copies(mesh,false); }
export function batch(mesh) { return copies(mesh,true); }

export function morphReference(mesh) {
  return append(new Node("void",[],s=>{
    if (!s.vertex || s.geometry!==mesh.geometry)
      throw Error("morphReference requires a vertex stage with matching geometry");
    const a=s.geometry.morphAttributes;
    if (a.position?.length)
      s.lines.push("transformed=transformed*cpp3PositionBase+cpp3PositionDelta;");
    if (a.normal?.length && s.hasGeometryAttribute("normal"))
      s.lines.push("objectNormal=objectNormal*cpp3NormalBase+cpp3NormalDelta;");
    // Color morphs are an absolute sum of the same target samples. The
    // initial vertex pass already computed that value for morphColor().
    return "";
  },true));
}

export function skinning(mesh) {
  return append(new Node("void",[],s=>{
    if (!s.vertex || !mesh?.skeleton || s.object?.skeleton!==mesh.skeleton)
      throw Error("skinning requires a vertex stage with the bound skeleton");
    s.lines.push("transformed=(skinTransform*vec4(transformed,1.)).xyz;");
    if (s.hasGeometryAttribute("normal"))
      s.lines.push("objectNormal=mat3(skinTransform)*objectNormal;");
    return "";
  },true));
}
