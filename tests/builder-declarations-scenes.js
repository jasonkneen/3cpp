// Compile public builder fragments directly on both browser APIs. The
// external reference runs the identical code on a separate page.
export function declarations(T,b) {
  const S=T.TSL;
  b.setShaderStage("vertex");
  const attr=b.getAttribute("xy","vec2");
  const color=S.vec3(0);
  const tint=b.getBufferAttributeFromNode(color,"vec3","tint");
  const out=b.getVaryingFromNode(color,"shade","vec3");
  out.needsInterpolation=true;
  const attrs=b.getAttributes("vertex"),vertex=b.getVaryings("vertex");
  b.setShaderStage("fragment");
  const f=S.vec3(1);
  const members=[{name:"rgb",type:"vec3",index:0}];
  const item=b.getStructTypeFromNode(f,members,"SampleData");
  const result=b.getOutputStructTypeFromNode(S.vec4(.5),[
    {name:"first",type:"vec4",index:0},{name:"second",type:"vec4",index:1},
  ]);
  const local=b.getVarFromNode(S.vec3(.5),"pixel","vec3");
  if (!result.output || b.getStructTypeNode(item.name)!==f || b.getBufferAttributeFromNode(color,"vec3")!==tint ||
      b.getStructTypeFromNode(f,members)!==item || attr.name!=="xy" || local.name!=="pixel") throw Error("Invalid declaration cache");
  return {attrs,vertex,fragment:b.getVaryings("fragment"),structs:b.getStructs("fragment"),vars:b.getVars("fragment")};
}

const vertices=new Float32Array([-1,-1,.2,.4,.6,3,-1,.2,.4,.6,-1,3,.2,.4,.6]);
function glPixels(d) {
  const gl=document.createElement("canvas").getContext("webgl2");
  const program=gl.createProgram();
  function stage(type,body) {
    const s=gl.createShader(type);
    gl.shaderSource(s,"#version 300 es\nprecision highp float;\n"+body);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program,s);
    gl.deleteShader(s);
  }
  stage(gl.VERTEX_SHADER,d.attrs+d.vertex+"void main(){gl_Position=vec4(xy,0.,1.);shade=tint;}");
  stage(gl.FRAGMENT_SHADER,d.structs+d.fragment+"void main(){"+d.vars+
    "SampleData s=SampleData(shade);pixel=s.rgb;first=vec4(pixel,1.);second=vec4(pixel.bgr,1.);}");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
  const fb=gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  const targets=[gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1];
  const textures=targets.map((target,i)=>{
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,2+i,gl.FLOAT,false,20,i*8);
    const t=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,1,1);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,target,gl.TEXTURE_2D,t,0);
    return t;
  });
  gl.drawBuffers(targets);
  gl.viewport(0,0,1,1);
  gl.drawArrays(gl.TRIANGLES,0,3);
  const bytes=new Uint8Array(8);
  targets.forEach((target,i)=>{
    gl.readBuffer(target);
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes.subarray(4*i));
  });
  if (gl.getError()!==gl.NO_ERROR) throw Error("WebGL declaration render failed");
  textures.forEach(t=>gl.deleteTexture(t));
  gl.deleteFramebuffer(fb);
  gl.deleteProgram(program);
  gl.deleteBuffer(buffer);
  return Array.from(bytes);
}

export async function measure(T,backend) {
  const r=new T[backend]({antialias:false});
  await r.init();
  const gl=glPixels(declarations(T,new T.GLSLNodeBuilder(null,r)));
  const b=new T.WGSLNodeBuilder(null,r),d=declarations(T,b),device=r.backend.device;
  const code=d.structs+d.vertex+
    "@vertex fn vs("+d.attrs+")->VaryingsStruct{var varyings:VaryingsStruct;"+
    "varyings.builtinClipSpace=vec4f(xy,0.,1.);varyings.shade=tint;return varyings;}"+
    "@fragment fn fs("+d.fragment+")->OutputType{"+d.vars+
    "let s=SampleData(shade);pixel=s.rgb;return OutputType(vec4f(pixel,1.),vec4f(pixel.bgr,1.));}";
  const module=device.createShaderModule({code});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");
  if (errors.length) throw Error(errors.map(m=>m.message).join("\n")+"\n"+code);
  const destinations=[0,1].map(()=>device.createTexture({size:[1,1],format:"rgba8unorm",
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}));
  const pipeline=await device.createRenderPipelineAsync({layout:"auto",vertex:{module,entryPoint:"vs",
    buffers:[{arrayStride:20,attributes:[{shaderLocation:0,offset:0,format:"float32x2"},
      {shaderLocation:1,offset:8,format:"float32x3"}]}]},
    fragment:{module,entryPoint:"fs",targets:destinations.map(t=>({format:t.format}))}});
  const buffer=device.createBuffer({size:vertices.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(buffer,0,vertices);
  const copy=device.createBuffer({size:8,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const enc=device.createCommandEncoder();
  const pass=enc.beginRenderPass({colorAttachments:destinations.map(t=>({
    view:t.createView(),loadOp:"clear",storeOp:"store",clearValue:[0,0,0,0],
  }))});
  pass.setPipeline(pipeline);
  pass.setVertexBuffer(0,buffer);
  pass.draw(3);
  pass.end();
  destinations.forEach((texture,i)=>enc.copyTextureToBuffer({texture},{buffer:copy,offset:i*4},[1,1]));
  device.queue.submit([enc.finish()]);
  await copy.mapAsync(GPUMapMode.READ);
  const gpu=Array.from(new Uint8Array(copy.getMappedRange()));
  copy.unmap();
  copy.destroy();
  buffer.destroy();
  destinations.forEach(t=>t.destroy());
  r.dispose();
  return {gl,gpu};
}
