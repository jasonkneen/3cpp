// Exercise the public WGSL snippets independently of GLSL translation.
// The sampler uses a four-texel image. A compute pass writes the second
// texture and the fragment shader reads it using a storage binding.
export async function measure(T,backend) {
  const r=new T[backend]({antialias:false});
  await r.init();
  const device=r.backend.device,b=new T.WGSLNodeBuilder(null,r);
  const t=new T.Texture(),storage=new T.StorageTexture(1,1);
  const data=new T.DataTexture(),depth=new T.DepthTexture(2,2);
  const volume=new T.Data3DTexture(),layers=new T.DataArrayTexture();
  depth.compareFunction=T.LessCompare;
  const tex=(w,h,usage)=>device.createTexture({size:[w,h],format:"rgba8unorm",usage});
  const input=tex(2,2,GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING);
  device.queue.writeTexture({texture:input},new Uint8Array([
    255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,0,255,
  ]),{bytesPerRow:8},[2,2]);
  const shared=tex(1,1,GPUTextureUsage.STORAGE_BINDING);
  b.setShaderStage("compute");
  const write=b.generateTextureStore(storage,"dst","vec2i(0)",null,"vec4f(0.2,0.4,0.6,1.0)");
  const kernel=device.createShaderModule({code:
    "@group(0) @binding(0) var dst:texture_storage_2d<rgba8unorm,write>;"+
    "@compute @workgroup_size(1) fn main(){"+write+";}"});
  const compute=await device.createComputePipelineAsync({layout:"auto",compute:{module:kernel,entryPoint:"main"}});
  b.setShaderStage("fragment");
  data.wrapS=T.RepeatWrapping;
  const p="vec2f(0.25,0.25)",q="vec2f(0.75,0.25)",center="vec2f(0.5)";
  const values={
    regular:b.generateTexture(t,"src",p),
    level:b.generateTextureLevel(t,"src",q,"0.0"),
    grad:b.generateTextureGrad(t,"src",p,["vec2f(0.2,0.0)","vec2f(0.0,0.2)"],null,"vec2i(1,0)"),
    bias:b.generateTextureBias(t,"src","vec2f(0.25,0.75)","0.0"),
    offset:b.generateTextureLoad(t,"src","vec2i(0,0)",null,null,"vec2i(1,1)"),
    gather:b.generateTextureGather(t,"src",center,"0"),
    wrapped:b.generateTexture(data,"src","vec2f(-0.25,0.25)"),
    filtered:b.generateFilteredTexture(data,"src",center,null,"0u"),
    seam:b.generateFilteredTexture(data,"src","vec2f(0.0,0.25)",null,"0u"),
    storage:b.generateStorageTextureLoad(storage,"stored","vec2i(0)"),
  };
  data.wrapS=T.MirroredRepeatWrapping;
  values.mirrored=b.generateTexture(data,"src","vec2f(-0.25,0.25)");
  // Compile the extra dimensions and comparison overloads too. They are in
  // a separate helper so no additional bound resources affect the draw.
  const validate=[
    b.generateTextureCompare(depth,"d",p,"0.5"),
    b.generateTextureGatherCompare(depth,"d",p,"0.5"),
    b.generateFilteredTexture(volume,"v","vec3f(0.2)",null,"1u"),
    b.generateFilteredTexture(layers,"a",p,"vec2i(0,1)","1u","2u"),
    b.generateTextureGather({samples:4},"ms",p,"1"),
  ];
  const width=Object.keys(values).length;
  const code=b.getCodes("fragment")+"\n"+
    "@group(0) @binding(0) var src:texture_2d<f32>;\n"+
    "@group(0) @binding(1) var src_sampler:sampler;\n"+
    "@group(0) @binding(2) var stored:texture_storage_2d<rgba8unorm,read>;\n"+
    "fn check(d:texture_depth_2d,d_sampler:sampler_comparison,v:texture_3d<f32>,"+
    "a:texture_2d_array<f32>,ms:texture_multisampled_2d<f32>){\n"+
    validate.map((expr,i)=>"let test"+i+"="+expr+";").join("\n")+"\n}\n"+
    "@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{"+
    "return vec4f(vec2f(f32(i&1u),f32(i>>1u))*4.-1.,0.,1.);}\n"+
    "@fragment fn fs(@builtin(position) position:vec4f)->@location(0) vec4f {\n"+
    "let colors=array<vec4f,"+width+">(\n"+Object.values(values).join(",\n")+"\n);"+
    "return colors[u32(position.x)];}";
  const module=device.createShaderModule({code});
  const messages=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");
  if (messages.length) throw Error(messages.map(m=>m.message+" at "+code.split("\n")[m.lineNum-1]).join("\n"));
  const pipeline=await device.createRenderPipelineAsync({layout:"auto",vertex:{module,entryPoint:"vs"},
    fragment:{module,entryPoint:"fs",targets:[{format:"rgba8unorm"}]}});
  const bind=(pipeline,...resources)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:resources.map((resource,binding)=>({resource,binding}))});
  const target=tex(width,1,GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC);
  const output=device.createBuffer({size:256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const encoder=device.createCommandEncoder();
  const dispatch=encoder.beginComputePass();
  dispatch.setPipeline(compute);
  dispatch.setBindGroup(0,bind(compute,shared.createView()));
  dispatch.dispatchWorkgroups(1);
  dispatch.end();
  const draw=encoder.beginRenderPass({colorAttachments:[{view:target.createView(),
    loadOp:"clear",storeOp:"store",clearValue:[0,0,0,0]}]});
  draw.setPipeline(pipeline);
  draw.setBindGroup(0,bind(pipeline,input.createView(),device.createSampler({minFilter:"linear",magFilter:"linear"}),shared.createView()));
  draw.draw(3);
  draw.end();
  encoder.copyTextureToBuffer({texture:target},{buffer:output,bytesPerRow:256},[width,1]);
  device.queue.submit([encoder.finish()]);
  await output.mapAsync(GPUMapMode.READ);
  const bytes=new Uint8Array(output.getMappedRange());
  const result=Object.fromEntries(Object.keys(values).map((key,i)=>[key,Array.from(bytes.slice(4*i,4*i+4))]));
  output.unmap();output.destroy();
  input.destroy();target.destroy();shared.destroy();
  r.dispose();
  return result;
}
