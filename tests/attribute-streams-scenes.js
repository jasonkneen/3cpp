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

// Copies of one geometry in several InstancedMeshes, beside a plain mesh.
function crowd(T,backend) {
  const r=new T[backend]({canvas:document.createElement("canvas"),antialias:false});
  r.setSize(48,16,false);
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-3,3,1,-1,.1,10);
  camera.position.z=5;
  const g=new T.PlaneGeometry(.8,1.6), m=new T.MeshBasicMaterial();
  const copies=(x,colors)=>{
    const o=new T.InstancedMesh(g,m,2);
    o.frustumCulled=false;
    [x-.5,x+.5].forEach((at,i)=>{
      o.setMatrixAt(i,new T.Matrix4().makeTranslation(at,0,0));
      if (colors) o.setColorAt(i,new T.Color(colors[i]));
    });
    scene.add(o);
    return o;
  };
  const plain=new T.Mesh(g,new T.MeshBasicMaterial({color:0x0000ff}));
  plain.position.x=2.5;
  scene.add(plain);
  return {r,scene,camera,g,m,plain,copies};
}
// Vertex inputs a frame describes again although nothing about them changed.
export async function binds(T,backend) {
  const {r,scene,camera,copies}=crowd(T,backend);
  await r.init?.();
  copies(-2,[0xff0000,0x00ff00]); copies(0); copies(1);
  const gl=backend==="WebGLRenderer" ? r.getContext() : {};
  let count=0;
  for (const name of ["vertexAttribPointer","enableVertexAttribArray","disableVertexAttribArray","vertexAttribDivisor"]) {
    const own=gl[name];
    if (own) gl[name]=function(...a){count++;return own.apply(this,a)};
  }
  const frame=()=>{count=0;r.render(scene,camera);return [count]};
  frame(); frame();
  const still=frame();
  r.dispose();
  return {still};
}
// The six places are left to right: two copies of a, two of b, then plain.
export async function layouts(T,backend,grab) {
  const {r,scene,camera,g,m,plain,copies}=crowd(T,backend);
  await r.init?.();
  const result={};
  const read=async name=>{
    r.render(scene,camera);
    const bytes=grab(r,48);
    const at=x=>bytes.slice((8*48+x)*4,(8*48+x)*4+3);
    result[name]=[4,12,20,28,44].flatMap(at);
  };
  const a=copies(-2,[0xff0000,0x00ff00]), b=copies(0);
  await read("first");
  await read("again");
  a.instanceColor.setXYZ(0,1,1,0); a.instanceColor.needsUpdate=true;
  await read("tinted");
  b.setColorAt(0,new T.Color(0xff00ff)); b.setColorAt(1,new T.Color(0x00ffff));
  m.needsUpdate=true;
  await read("gained");
  a.instanceColor=null; m.needsUpdate=true;
  await read("lost");
  // More copies than before, in the same mesh: the colours move along.
  b.instanceMatrix=new T.InstancedBufferAttribute(new Float32Array(48),16);
  b.instanceColor=new T.InstancedBufferAttribute(new Float32Array([1,0,0,0,1,0,0,0,1]),3);
  [-.5,.5,9].forEach((x,i)=>b.setMatrixAt(i,new T.Matrix4().makeTranslation(x,0,0)));
  b.count=3;
  await read("grown");
  g.setAttribute("position",new T.BufferAttribute(g.attributes.position.array.map((v,i)=>i%3===1 ? v+(v>0 ? 1 : -1) : v),3));
  g.setIndex([1,0,2,3,1,2]);
  await read("reshaped");
  a.dispose(); a.removeFromParent();
  await read("dropped");
  copies(-2,[0x00ff00,0xff0000]); m.needsUpdate=true;
  await read("replaced");
  plain.material=new T.ShaderMaterial({
    vertexShader:"attribute vec3 shade;varying vec3 vShade;void main(){vShade=shade;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:"varying vec3 vShade;void main(){gl_FragColor=vec4(vShade,1.);}",
  });
  const shade=v=>new T.BufferAttribute(new Float32Array(g.attributes.position.count*3).fill(v),3);
  g.setAttribute("shade",shade(1));
  await read("extra");
  g.attributes.shade.array.fill(0); g.attributes.shade.needsUpdate=true;
  await read("edited");
  g.dispose();
  await read("reloaded");
  r.dispose();
  return result;
}
