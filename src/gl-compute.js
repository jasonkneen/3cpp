import { feedback } from "./backend-gl-program.js";
import { ComputeBuilder, parameters } from "./compute.js";
import { TextureNode } from "./tsl-core.js";
import { pboTexture, texelRead } from "./storage-pbo.js";

// WebGL2 transform feedback writes one element per invocation. Other
// elements may be read through a texture, but not scattered to or atomically
// modified. Reject such kernels before submitting any draws.
function streamIndex(i) {
  return i.isIndexNode && (i.scope==="instance" || i.scope==="vertex") ||
    i.isSplitNode && i.components==="x" && i.node?.builtinName==="globalId";
}
class FeedbackBuilder extends ComputeBuilder {
  streams=new Map();
  storageElement(element) {
    const {node,indexNode:index}=element,a=node.value;
    if (node.structTypeNode || a.itemSize>4 || a.array.BYTES_PER_ELEMENT!==4)
      throw TypeError("Transform feedback requires 32-bit scalar or vector elements");
    if (!streamIndex(index)) {
      const tex=pboTexture(node,TextureNode);
      const name=this.sampler(tex);
      return texelRead(this,element,name,tex.value.image.width+"u");
    }
    if (!this.streams.has(a)) {
      const slot=this.streams.size;
      this.streams.set(a,{node,type:node.bufferType,slot,name:"element"+slot,write:false});
    }
    return this.streams.get(a).name;
  }
  assign(target,name,op,expr) {
    let element=target;
    while (element.isSplitNode || element.isArrayElementNode && !element.isStorageArrayElementNode)
      element=element.node;
    if (element.isStorageArrayElementNode) {
      if (!streamIndex(element.indexNode)) throw Error("WebGL2 cannot scatter a storage write to another invocation");
      if (element.node.access==="readOnly") throw Error("Cannot write to read-only storage");
      this.streams.get(element.node.value).write=true;
    }
    this.lines.push(name+op+expr+";");
  }
  workgroupArray() { throw Error("Workgroup storage requires WebGPU or Metal"); }
  atomic() { throw Error("Storage atomics require WebGPU or Metal"); }
  barrier() { throw Error("Compute barriers require WebGPU or Metal"); }
  storageImage() { throw Error("Storage images require WebGPU or Metal"); }
  enableSubGroups() { throw Error("Subgroups require WebGPU or Metal"); }
}

export function feedbackSource(node,renderer) {
  const s=new FeedbackBuilder(false,[],{renderer,object:node});
  s.build(node.computeNode);
  const streams=[...s.streams.values()],outputs=streams.filter(a=>a.write);
  if (!outputs.length) throw Error("WebGL compute needs a storage output");
  const uniforms=parameters(s.parameters);
  const source=[
    "#version 300 es","precision highp float;","precision highp int;",
    "#define CPP3_ACTIVE true",
    uniforms.source.replace("std140,set=0,binding=0","std140"),
    ...s.textures.map((t,i)=>"uniform highp "+t.samplerType+" nodeTexture"+i+";"),
    ...streams.map(a=>"layout(location="+a.slot+") in "+a.type+" stream"+a.slot+";"),
    ...outputs.map(a=>"flat out "+a.type+" "+a.name+";"),
    s.helpers(),
    "void main() {",
    "gl_Position=vec4(0.,0.,0.,1.);",
    "uint nodeIndex=uint(gl_VertexID);",
    "uvec3 groupSize=uvec3("+node.workgroupSize.join(",")+");",
    "uvec3 numGroups=run.yzw;",
    "uvec3 span=groupSize*numGroups;",
    "uvec3 globalIndex=uvec3(nodeIndex%span.x,(nodeIndex/span.x)%span.y,nodeIndex/(span.x*span.y));",
    "uvec3 localIndex=globalIndex%groupSize;",
    "uvec3 groupIndex=globalIndex/groupSize;",
    "uint localLane=localIndex.x+groupSize.x*(localIndex.y+groupSize.y*localIndex.z);",
    ...streams.map(a=>(a.write ? "" : a.type+" ")+a.name+"=stream"+a.slot+";"),
    ...s.lines,"}",
  ].join("\n").replace(/\bgl_(GlobalInvocationID|LocalInvocationID|WorkGroupID|NumWorkGroups|LocalInvocationIndex)\b/g,
    (_,symbol)=>({GlobalInvocationID:"globalIndex",LocalInvocationID:"localIndex",WorkGroupID:"groupIndex",
      NumWorkGroups:"numGroups",LocalInvocationIndex:"localLane"})[symbol]);
  const attributes=streams.map(({node})=>({node:{attribute:node.value}}));
  const transforms=outputs.map(({node,name})=>({varyingName:name,attributeNode:{attribute:node.value}}));
  const resources=streams.map(({node,slot})=>({node,slot:slot+1,kind:0}));
  for (const tex of s.textures) resources.push({node:tex,slot:resources.length+1,kind:1});
  return {source,uniforms,attributes,transforms,parameters:s.parameters,textures:s.textures,resources,updates:[...s.updateNodes]};
}

function compile(backend,renderer,node) {
  const cache=backend._feedbackKernels ??= new Map();
  const last=cache.get(node);
  if (last && last.version===node.version) return last;
  last?.release();
  node.onInitFunction?.({renderer});
  const {source,uniforms,attributes,transforms,textures,updates}=feedbackSource(node,renderer);
  const gl=backend.gl;
  if (transforms.length>gl.getParameter(gl.MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS))
    throw RangeError("Too many WebGL transform feedback outputs");
  const program={stage:"compute",code:source,name:node.name};
  const pipeline={computeProgram:program,attributes,transforms,isComputePipeline:true,vertexDispatch:true};
  const args={name:"Arguments",buffer:uniforms.bytes,byteLength:uniforms.bytes.byteLength,
    isUniformBuffer:true,updateRanges:[],clearUpdateRanges() { this.updateRanges.length=0; }};
  const bindings=[args,...textures.map((tex,i)=>({name:"nodeTexture"+i,isSampledTexture:true,
    get texture(){return tex.value;}}))];
  const groups=[{name:"compute",bindings}];
  const release=()=>{
    backend.destroyPipeline(pipeline);
    backend.destroyProgram(program);
    backend.destroyUniformBuffer(args);
    node.removeEventListener("dispose",release);
    cache.delete(node);
  };
  try {
    backend.createProgram(program);
    backend.createComputePipeline(pipeline,groups);
    const entry={version:node.version,uniforms,groups,pipeline,release,updates,textures};
    node.addEventListener("dispose",release);
    cache.set(node,entry);
    return entry;
  } catch (error) {
    release();
    throw Error(error.message+"\n"+source,{cause:error});
  }
}

export function glCompute(backend,renderer,list,size,prewarm=false) {
  backend.activate();
  const frame=renderer.nodeFrame;
  for (const node of Array.isArray(list) ? list : [list]) {
    if (!node?.isComputeNode) throw TypeError("Expected a ComputeNode");
    const state=compile(backend,renderer,node);
    if (prewarm) continue;
    const {groups,pipeline,updates,uniforms,textures}=state;
    const dims=size ?? node.dispatchSize ?? node.count;
    if (dims?.isIndirectStorageBufferAttribute) throw Error("Indirect compute requires WebGPU or Metal");
    const lanes=node.workgroupSize.reduce((n,w)=>n*w,1);
    const grid=Array.isArray(dims) ? [dims[0],dims[1] ?? 1,dims[2] ?? 1] : [Math.ceil(dims/lanes),1,1];
    const count=Array.isArray(dims) ? lanes*grid[0]*grid[1]*grid[2] : dims;
    if (!Number.isSafeInteger(count) || count<0 || pipeline.attributes.some(a=>count>a.node.attribute.count))
      throw RangeError("Invalid transform feedback count");
    if (!count) continue;
    frame.compute=frame.object=node;
    frame.before(updates);
    uniforms.write(count);
    uniforms.bytes.set(grid,1);
    for (const texture of textures) renderer._map(texture.value);
    backend.updateBindings(groups[0],groups);
    // The renderer owns timing around a high-level compute call.
    feedback(backend,node,groups,pipeline,count);
    renderer.info.compute.calls++;
    frame.after(updates);
  }
}
