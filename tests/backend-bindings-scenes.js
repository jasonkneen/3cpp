function setup(T,b,gl) {
  const u={name:"weights",isUniformBuffer:true,visibility:4,buffer:new Float32Array([1,.5,.25,1]),
    updateRanges:[],byteLength:16,clearUpdateRanges(){this.updateRanges.length=0;}};
  const texture=new T.DataTexture(new Uint8Array([128,128,128,255]),1,1);
  const opts={width:1,height:1,levels:1,depth:1,image:texture.image};
  const sampler={isSampler:true,texture,visibility:4};
  const image={isSampledTexture:true,isSampler:true,texture,visibility:4};
  const store={attribute:new T.StorageBufferAttribute(1,4),isStorageBuffer:true,access:"readWrite",visibility:4};
  b.createTexture(texture,opts);
  b.updateTexture(texture,opts);
  b.createUniformBuffer(u);
  b.updateBinding(u);
  if (!gl) {
    b.createStorageAttribute(store.attribute);
    b.updateSampler(sampler);
  }
  const group={name:"test",bindings:gl ? [u,image] : [u,sampler,image,store]};
  const copy={name:"same",bindings:group.bindings.slice()};
  const dispose=()=>{
    b.destroyTexture(texture);
    b.destroyUniformBuffer(u);
    if (!gl) {
      b.destroyAttribute(store.attribute);
      b.destroySampler(sampler);
    }
  };
  return {u,sampler,image,store,group,copy,opts,dispose};
}

export async function measure(T) {
  const r=new T.WebGPURenderer();
  await r.init();
  const b=r.backend,d=b.device;
  const {group,copy,u,store,dispose}=setup(T,b,false);
  const out={};
  try {
    b.createBindings(group,[group],"material",1);
    b.createBindings(copy,[copy],"",0);
    const data=b.get(group),layout=data.layout,old=data.group;
    out.shared=[+(layout===b.get(copy).layout),layout.usedTimes];
    b.updateBindings(group,[group],"material",1);
    out.cached=[+(data.group===old)];
    b.updateBindings(group,[group],"material",2);
    out.cached.push(+(data.group!==old),+(layout===data.layout));
    const code=[
      "@group(0) @binding(0) var<uniform> weights:vec4f;",
      "@group(0) @binding(1) var s:sampler;",
      "@group(0) @binding(2) var image:texture_2d<f32>;",
      "@group(0) @binding(3) var<storage,read_write> dest:array<vec4f>;",
      "@compute @workgroup_size(1) fn main(){dest[0]=textureSampleLevel(image,s,vec2f(0.5),0.)*weights;}",
    ].join("\n");
    const pipeline=await d.createComputePipelineAsync({
      layout:d.createPipelineLayout({bindGroupLayouts:[layout.layoutGPU]}),
      compute:{module:d.createShaderModule({code}),entryPoint:"main"}});
    async function run() {
      const enc=d.createCommandEncoder(),pass=enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,data.group);
      pass.dispatchWorkgroups(1);
      pass.end();
      d.queue.submit([enc.finish()]);
      const buf=await b.getArrayBufferAsync(store.attribute);
      return Array.from(new Float32Array(buf),x=>Math.round(x*255));
    }
    out.first=await run();
    u.buffer[1]=.75;
    u.updateRanges.push({start:1,count:1});
    b.updateBinding(u);
    out.second=await run();
    b.deleteBindGroupData(copy);
    out.released=[+!b.get(copy).layout,layout.usedTimes];
    b.deleteBindGroupData(group);
    out.released.push(+!data.layout,layout.usedTimes);
    return out;
  } finally { dispose();r.dispose(); }
}

export async function gl(T) {
  const r=new T.WebGPURenderer({forceWebGL:true});
  await r.init();
  const b=r.backend;
  const {group,copy,u,image,dispose}=setup(T,b,true);
  try {
    const all=[group,copy];
    b.createBindings(group,all);
    b.createBindings(copy,all);
    const meta=b.get(image);
    const result={units:all.flatMap(g=>[b.get(g).textures,b.get(g).uniformBuffers]),
      sampled:[+(meta.glTextureType===b.gl.TEXTURE_2D),+(meta.textureGPU===b.get(image.texture).textureGPU)]};
    u.buffer.set([4,5,6,7]);
    b.updateBindings(group,all);
    const gl=b.gl,values=new Float32Array(4);
    gl.bindBuffer(gl.UNIFORM_BUFFER,b.get(u).bufferGPU);
    gl.getBufferSubData(gl.UNIFORM_BUFFER,0,values);
    result.uniform=Array.from(values);
    return result;
  } finally { dispose();r.dispose(); }
}

export async function replace(T) {
  const r=new T.WebGPURenderer();
  await r.init();
  const b=r.backend;
  const {group,image,opts,store,dispose}=setup(T,b,false);
  try {
    const all=[group],data=b.get(group);
    b.createBindings(group,all,"fixed");
    let prev=data.group;
    b.destroyTexture(image.texture);
    b.createTexture(image.texture,opts);
    b.updateTexture(image.texture,opts);
    b.updateBindings(group,all,"fixed");
    const swaps=[+(prev!==data.group)];
    prev=data.group;
    b.destroyAttribute(store.attribute);
    b.createStorageAttribute(store.attribute);
    b.updateBindings(group,all,"fixed");
    swaps.push(+(prev!==data.group));
    b.deleteBindGroupData(group);
    return {swaps};
  } finally { dispose();r.dispose(); }
}
