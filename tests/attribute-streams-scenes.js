function pair(T, g) {
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const scene=new T.Scene();
  for (const swap of [false,true]) {
    const inputs=swap ? ["secondColor","firstColor"] : ["firstColor","secondColor"];
    const m=new T.ShaderMaterial({
      vertexShader:`attribute vec4 ${inputs[0]};
        attribute vec4 ${inputs[1]};
        varying vec4 vResult;
        void main(){
          vResult = vec4(${inputs[0]}.r,${inputs[1]}.g,${inputs[1]}.b,1.);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }`,
      fragmentShader:"varying vec4 vResult; void main(){ gl_FragColor=vResult; }",
    });
    const mesh=new T.Mesh(g,m);
    mesh.position.x=swap ? .5 : -.5;
    mesh.renderOrder=+swap;
    scene.add(mesh);
  }
  return {scene,camera};
}

// Both draws share the same vertex streams, assigned opposite locations.
// Oversized attributes isolate upload work from raster and triangle cost.
export async function benchmark(T,backend="WebGLRenderer",grab) {
  const native=backend==="native";
  const r=new T[native ? "WebGLRenderer" : backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  const gl=!native && backend==="WebGLRenderer" ? r.getContext() : null;
  const queue=backend==="WebGPURenderer" ? r.backend.device.queue : null;
  const g=new T.PlaneGeometry(1,2);
  const n=1187500;
  const a=new T.BufferAttribute(new Float32Array(n*4).fill(1),4);
  const b=new T.BufferAttribute(new Float32Array(n*4),4);
  g.setAttribute("firstColor",a);
  g.setAttribute("secondColor",b);
  const {scene,camera}=pair(T,g);
  const send=gl?.bufferData, write=gl?.bufferSubData, submit=queue?.writeBuffer;
  let bytes=0;
  function track(target,src,offset=0,count) {
    if (target!==gl.ARRAY_BUFFER) return;
    const size=typeof src==="number" ? src : count ? count*src.BYTES_PER_ELEMENT : src.byteLength-offset*src.BYTES_PER_ELEMENT;
    if (size===n*16) bytes+=size;
  }
  if (gl) gl.bufferData=function(target,src,usage,offset,count) {
    track(target,src,offset,count);
    return send.apply(this,arguments);
  };
  if (gl) gl.bufferSubData=function(target,at,src,offset,count) {
    track(target,src,offset,count);
    return write.apply(this,arguments);
  };
  if (queue) queue.writeBuffer=function(target,offset,src,from=0,size) {
    // WebGPU's offset/count are in elements for typed arrays, bytes for
    // ArrayBuffers. Only the two large vertex streams have this size.
    const unit=src.BYTES_PER_ELEMENT ?? 1;
    const length=size==null ? src.byteLength-from*unit : size*unit;
    if (length===n*16) bytes+=length;
    return submit.apply(this,arguments);
  };
  const pixel=new Uint8Array(4);
  const draw=async()=>{
    bytes=0;
    const last=r.backend?.attributeStats?.bytes;
    const start=performance.now();
    r.render(scene,camera);
    if (gl) gl.readPixels(4,8,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    else {
      if (queue) await queue.onSubmittedWorkDone();
      pixel.set(grab(r,16).slice(4*(8*16+4),4*(8*16+5)));
    }
    const ms=performance.now()-start;
    if (native) bytes=r.backend.attributeStats.bytes-last;
    return {ms,bytes};
  };
  try {
    const first=await draw();
    await draw();
    const frames=[];
    for (let i=0;i<12;i++) frames.push(await draw());
    a.needsUpdate=true;
    const edit=await draw(), clean=await draw();
    return {first,frames,edit,clean,pixel:Array.from(pixel),error:gl?.getError() ?? 0};
  } finally {
    if (gl) {
      gl.bufferData=send;
      gl.bufferSubData=write;
    }
    if (queue) queue.writeBuffer=submit;
    g.dispose();
    for (const mesh of scene.children) mesh.material.dispose();
    r.dispose();
  }
}

export async function measure(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  const g=new T.PlaneGeometry(1,2);
  let sent=0;
  const a=new T.BufferAttribute(new Float32Array(16).fill(1),4).onUpload(()=>sent++);
  const interleaved=new T.InterleavedBuffer(new Uint8Array(24),6);
  const b=new T.InterleavedBufferAttribute(interleaved,4,1,true);
  const assign=g=>g.setAttribute("firstColor",a).setAttribute("secondColor",b);
  assign(g);
  const {scene,camera}=pair(T,g);
  const out={}, stats=r.backend.attributeStats;
  const buffers=()=>[stats.uploads,stats.bytes,stats.buffers,sent];
  const sample=()=>{
    r.render(scene,camera);
    const pixels=grab(r,16);
    return [4,12].flatMap(x=>pixels.slice(4*(128+x),4*(128+x)+4));
  };
  const h=assign(new T.PlaneGeometry(1,2));
  try {
    out.first=sample();
    for (let i=0;i<4;i++) r.render(scene,camera);
    out.clean=sample();
    out.warm=buffers();
    scene.children[1].geometry=h;
    out.shared=sample();
    out.second=buffers();
    for (let i=0;i<4;i++) b.setXYZW(i,0,1,0,1);
    b.needsUpdate=true;
    out.edited=sample();
    out.dirty=buffers();
    a.array.fill(0);
    a.needsUpdate=true;
    out.both=sample();
    out.changed=buffers();
    scene.children[0].geometry=h;
    g.dispose();
    out.live=sample();
    out.retained=buffers();
    a.dispose();
    out.disposed=buffers();
    out.rebound=sample();
    out.fresh=buffers();
    h.dispose();
    out.released=buffers();
    return out;
  } finally {
    g.dispose();h.dispose();
    for (const mesh of scene.children) mesh.material.dispose();
    r.dispose();
  }
}
