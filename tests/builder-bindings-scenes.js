function data(T,b,stage) {
  const S=T.TSL;
  b.setShaderStage(stage);
  const tint=S.uniform(new T.Vector3(.2,.4,.6));
  const gain=S.uniform(1);
  const index=S.uniform(-20000001,"int");
  const matrix=S.uniform(new T.Matrix3().set(0,0,1,0,1,0,1,0,0));
  const add=(node,type,name)=>b.getUniformFromNode(node,type,stage,name);
  add(tint,"vec3","tint");
  add(gain,"float","gain");
  add(index,"int","idx");
  add(matrix,"mat3","rotateRGB");
  if (stage==="compute") add(S.storage(new T.StorageBufferAttribute(1,4),"vec4",1),"storageBuffer","dest");
  b.sortBindingGroups();
  const src=b.getUniforms(stage);
  const block=b.getBindings()[0].bindings[0];
  if (block.byteLength!==80 || !block.update() || block.update()) throw Error("Uniform layout or change detection");
  const initial=block.buffer.slice();
  block.clearUpdateRanges();
  tint.value.z=.8;
  gain.value=.4;
  if (!block.update() || block.updateRanges.length!==2) throw Error("Changed ranges");
  return {src,initial,updated:block.buffer};
}

function draw(T,r) {
  const {src,initial,updated}=data(T,new T.GLSLNodeBuilder(null,r),"fragment");
  const gl=document.createElement("canvas").getContext("webgl2");
  const program=gl.createProgram();
  function shader(type,body) {
    const s=gl.createShader(type);
    gl.shaderSource(s,"#version 300 es\nprecision highp float;\nprecision highp int;\n"+body);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)+"\n"+body);
    gl.attachShader(program,s);
    gl.deleteShader(s);
  }
  shader(gl.VERTEX_SHADER,"void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}");
  shader(gl.FRAGMENT_SHADER,src+"\nout vec4 color;void main(){color=vec4(rotateRGB*tint*gain,idx == -20000001 ? 1.:0.);}");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.uniformBlockBinding(program,gl.getUniformBlockIndex(program,"object"),0);
  gl.bindBufferBase(gl.UNIFORM_BUFFER,0,buffer);
  gl.viewport(0,0,1,1);
  const bytes=new Uint8Array(8);
  [initial,updated].forEach((v,i)=>{
    gl.bufferData(gl.UNIFORM_BUFFER,v,gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes.subarray(i*4));
  });
  gl.deleteProgram(program);
  gl.deleteBuffer(buffer);
  if (gl.getError()!==gl.NO_ERROR) throw Error("WebGL uniform binding failed");
  return Array.from(bytes);
}

async function compute(T,r) {
  const {src,initial,updated}=data(T,new T.WGSLNodeBuilder(null,r),"compute");
  const d=r.backend.device;
  const code=src+"\n@compute @workgroup_size(1) fn main(){dest.value[0]=vec4f("+
    "object.rotateRGB*object.tint*object.gain,select(0.,1.,object.idx == -20000001));}";
  const module=d.createShaderModule({code});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");
  if (errors.length) throw Error(errors.map(m=>m.message).join("\n")+"\n"+code);
  const pipeline=await d.createComputePipelineAsync({layout:"auto",compute:{module,entryPoint:"main"}});
  const buffer=d.createBuffer({size:initial.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const out=d.createBuffer({size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const read=d.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:{buffer}},{binding:1,resource:{buffer:out}},
  ]});
  [initial,updated].forEach((v,i)=>{
    d.queue.writeBuffer(buffer,0,v);
    const enc=d.createCommandEncoder();
    const pass=enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(1);
    pass.end();
    enc.copyBufferToBuffer(out,0,read,i*16,16);
    d.queue.submit([enc.finish()]);
  });
  await read.mapAsync(GPUMapMode.READ);
  const pixels=Array.from(new Float32Array(read.getMappedRange()),v=>Math.round(v*255));
  read.unmap();
  [read,buffer,out].forEach(b=>b.destroy());
  return pixels;
}

export async function measure(T,backend) {
  const r=new T[backend]();
  await r.init();
  try { return {gl:draw(T,r),gpu:await compute(T,r)}; }
  finally { r.dispose(); }
}
