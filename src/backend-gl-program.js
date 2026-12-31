// Direct GLSL programs and transform feedback share the same vertex and
// uniform allocations as the public WebGL backend.
export function compileGL(gl,stage,source) {
  const shader=gl.createShader(stage==="fragment" ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
  gl.shaderSource(shader,source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
    const reason=gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw Error(stage+" shader compilation failed\n"+reason);
  }
  return shader;
}

export function linkGL(backend,vertex,fragment,groups,transforms) {
  const gl=backend.gl, program=gl.createProgram();
  const vs=backend.get(vertex).shaderGPU;
  const fs=fragment ? backend.get(fragment).shaderGPU : compileGL(gl,"fragment",
    "#version 300 es\nprecision highp float;\nvoid main(){}");
  try {
    gl.attachShader(program,vs);
    gl.attachShader(program,fs);
    if (transforms) gl.transformFeedbackVaryings(program,transforms.map(t=>t.varyingName),gl.SEPARATE_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error("Shader link failed\n"+gl.getProgramInfoLog(program));
    const prior=gl.getParameter(gl.CURRENT_PROGRAM);
    gl.useProgram(program);
    try {
      let unit=0,block=0;
      for (const group of groups) for (const item of group.bindings) {
        if (item.isSampledTexture) gl.uniform1i(gl.getUniformLocation(program,item.name),unit++);
        else if (item.isUniformBuffer) {
          const index=gl.getUniformBlockIndex(program,item.name);
          if (index!==gl.INVALID_INDEX) gl.uniformBlockBinding(program,index,block);
          block++;
        }
      }
    } finally { gl.useProgram(prior); }
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    if (!fragment) gl.deleteShader(fs);
  }
}

export function bindGL(backend,groups) {
  const gl=backend.gl;
  let unit=0,block=0;
  for (const group of groups) for (const item of group.bindings) {
    const data=backend.get(item);
    if (item.isUniformBuffer) gl.bindBufferBase(gl.UNIFORM_BUFFER,block++,data.bufferGPU);
    else if (item.isSampledTexture) {
      gl.activeTexture(gl.TEXTURE0+unit++);
      gl.bindTexture(data.glTextureType,data.textureGPU);
    }
  }
}

function allocation(backend,a,index=false) {
  const key=backend.getBufferAttribute(a);
  if (index) backend.createIndexAttribute(a);
  else if (key.isStorageBufferAttribute || key.isStorageInstancedBufferAttribute) backend.createStorageAttribute(a);
  else backend.createAttribute(a);
  const info=backend.get(key);
  if (info.version!==key.version) backend.updateAttribute(a);
  return backend.get(key);
}

export function vertexState(backend,owner,attributes,index=null) {
  const gl=backend.gl, info=backend.get(owner);
  const buffers=attributes.map(a=>allocation(backend,a));
  const indices=index && allocation(backend,index,true);
  const handles=buffers.map(b=>b.bufferGPU);
  handles.push(indices?.bufferGPU);
  // Swapping a feedback buffer invalidates the VAO for its next use.
  if (info.vaoGPU && info.handles.length===handles.length && handles.every((v,i)=>info.handles[i]===v)) {
    gl.bindVertexArray(info.vaoGPU);
    return;
  }
  backend.deleteVertexState(owner);
  const vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  attributes.forEach((a,i)=>{
    const key=backend.getBufferAttribute(a);
    const {bufferGPU,type,bytesPerElement,isInteger}=buffers[i];
    const stride=key.isInterleavedBuffer ? key.stride*bytesPerElement : 0;
    const offset=a.isInterleavedBufferAttribute ? a.offset*bytesPerElement : 0;
    gl.bindBuffer(gl.ARRAY_BUFFER,bufferGPU);
    gl.enableVertexAttribArray(i);
    if (isInteger) gl.vertexAttribIPointer(i,a.itemSize,type,stride,offset);
    else gl.vertexAttribPointer(i,a.itemSize,type,a.normalized,stride,offset);
    gl.vertexAttribDivisor(i,!owner.vertexDispatch && (key.isInstancedBufferAttribute || key.isInstancedInterleavedBuffer) ? key.meshPerAttribute ?? 1 : 0);
  });
  if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices.bufferGPU);
  info.vaoGPU=vao;
  info.handles=handles;
  backend._vertices.set(owner,vao);
}

function transformBuffer(gl,data,partial) {
  const {byteLength}=data;
  if (!data.transformBuffer) {
    data.transformBuffer=gl.createBuffer();
    gl.bindBuffer(gl.COPY_WRITE_BUFFER,data.transformBuffer);
    gl.bufferData(gl.COPY_WRITE_BUFFER,byteLength,gl.DYNAMIC_COPY);
  }
  if (partial) {
    // A short dispatch only touches the prefix. Retain the previous tail,
    // including data written by an earlier feedback pass.
    gl.bindBuffer(gl.COPY_READ_BUFFER,data.bufferGPU);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER,data.transformBuffer);
    gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,byteLength);
  }
  gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);
  gl.bindBuffer(gl.COPY_READ_BUFFER,null);
  return data.transformBuffer;
}

export function feedback(backend,node,bindings,pipeline,size) {
  const gl=backend.gl;
  const {programGPU,attributes,transformAttributes,feedbackGPU}=backend.get(pipeline);
  const n=Array.isArray(size) ? size[0] : size ?? node.count;
  if (!Number.isSafeInteger(n) || n<0 || transformAttributes.some(a=>n>a.count))
    throw RangeError("Invalid transform feedback count");
  if (!n) return;
  const prevVAO=gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  const prevTF=gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING);
  const program=gl.getParameter(gl.CURRENT_PROGRAM),active=gl.getParameter(gl.ACTIVE_TEXTURE);
  const array=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  const read=gl.getParameter(gl.COPY_READ_BUFFER_BINDING),write=gl.getParameter(gl.COPY_WRITE_BUFFER_BINDING);
  const discard=gl.isEnabled(gl.RASTERIZER_DISCARD);
  try {
    gl.useProgram(programGPU);
    vertexState(backend,pipeline,attributes);
    bindGL(backend,bindings);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,feedbackGPU);
    const saved=transformAttributes.map(a=>allocation(backend,a));
    const buffers=saved.map((data,i)=>transformBuffer(gl,data,n<transformAttributes[i].count));
    buffers.forEach((buffer,i)=>gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,buffer));
    if (!discard) gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    try {
      if (!pipeline.vertexDispatch && attributes[0]?.isStorageInstancedBufferAttribute) gl.drawArraysInstanced(gl.POINTS,0,1,n);
      else gl.drawArrays(gl.POINTS,0,n);
    } finally { gl.endTransformFeedback(); }
    saved.forEach((data,i)=>{
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,null);
      [data.bufferGPU,data.transformBuffer]=[data.transformBuffer,data.bufferGPU];
      data.feedbackVersion=(data.feedbackVersion ?? 0)+1;
    });
  } finally {
    if (!discard) gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,prevTF);
    gl.bindVertexArray(prevVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER,array);
    gl.bindBuffer(gl.COPY_READ_BUFFER,read);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER,write);
    gl.activeTexture(active);
    gl.useProgram(program);
    backend.forget();
  }
}
