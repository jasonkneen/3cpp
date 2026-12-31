const wgsl=[
  "@group(0) @binding(0) var<uniform> input:vec4u;",
  "@group(0) @binding(1) var<storage,read_write> values:array<u32>;",
  "@compute @workgroup_size(2) fn main(@builtin(global_invocation_id) id:vec3u) {",
  "  values[id.x]=values[id.x]*input.x+id.x+input.y;",
  "}",
].join("\n");
const native=[
  "#version 450",
  "layout(local_size_x=2) in;",
  "layout(set=0,binding=0,std140) uniform Params { uvec4 inputs; };",
  "layout(set=0,binding=1,std430) buffer Values { uint values[]; };",
  "void main() {uint i=gl_GlobalInvocationID.x;values[i]=values[i]*inputs.x+i+inputs.y;}",
].join("\n");
const glsl=[
  "#version 300 es",
  "layout(location=0) in highp uint current;",
  "layout(std140) uniform Params { highp uvec4 inputs; };",
  "flat out highp uint nextValue;",
  "void main(){nextValue=current*inputs.x+uint(gl_VertexID)+inputs.y;gl_Position=vec4(0,0,0,1);}",
].join("\n");

export const measure=T=>run(T,false,false);
export const gl=T=>run(T,true,false);
export const extraGL=T=>run(T,true,true);
async function run(T,forceWebGL,partial) {
  const r=new T.WebGPURenderer({forceWebGL});
  await r.init();
  const b=r.backend,out={},asyncJobs=[];
  const data=new T.StorageBufferAttribute(new Uint32Array([2,3,4,5,6,7]),1);
  const u={isUniformBuffer:true,buffer:new Uint32Array([2,3,0,0]),byteLength:16,visibility:4,
    updateRanges:[],name:"Params",clearUpdateRanges(){this.updateRanges.length=0;}};
  const storage={attribute:data,isStorageBuffer:true,access:"readWrite",visibility:4};
  const group={name:"inputs",bindings:forceWebGL ? [u] : [u,storage]};
  const groups=[group];
  const program={stage:"compute",code:forceWebGL ? glsl : b.isMetalBackend ? native : wgsl,name:"double"};
  const attr={attribute:data};
  const pipeline={isComputePipeline:true,computeProgram:program,attributes:[{node:attr}],
    transforms:[{varyingName:"nextValue",attributeNode:attr}]};
  const node={count:6,workgroupSize:[2],id:1,isComputeNode:true};
  const dispatch=size=>{
    b.beginCompute(node);
    b.compute(node,node,groups,pipeline,size);
    b.finishCompute(node);
  };
  const values=async()=>Array.from(new Uint32Array(await b.getArrayBufferAsync(data)));
  try {
    b.createStorageAttribute(data);
    b.createUniformBuffer(u);
    b.updateBinding(u);
    b.createBindings(group,groups,"");
    b.createProgram(program);
    b.createComputePipeline(pipeline,groups,asyncJobs);
    await Promise.all(asyncJobs);
    dispatch(null);
    out.first=await values();
    u.buffer[1]=1;
    b.updateBinding(u);
    dispatch(partial ? 2 : forceWebGL ? 6 : [3,1,1]);
    out.second=await values();
    if (!forceWebGL) {
      const indirect=new T.IndirectStorageBufferAttribute(new Uint32Array([1,1,1]),1);
      b.createIndirectStorageAttribute(indirect);
      dispatch(indirect);
      out.indirect=await values();
      b.destroyAttribute(indirect);
    }
    if (partial) {
      b.deleteVertexState(pipeline);
      dispatch(6);
      out.full=await values();
    }
    if (forceWebGL) out.gl=[b.gl.getError(),+b.gl.isEnabled(b.gl.RASTERIZER_DISCARD)];
    b.destroyPipeline(pipeline);
    b.destroyProgram(program);
    b.deleteBindGroupData(group);
    b.destroyAttribute(data);
    b.destroyUniformBuffer(u);
    out.disposed=[+b.has(program),+b.has(data),+b.has(u)];
    return out;
  } finally { r.dispose(); }
}
