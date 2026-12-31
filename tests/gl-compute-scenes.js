export async function measure(T) {
  const r=new T.WebGPURenderer({forceWebGL:true});
  await r.init();
  const S=T.TSL,n=5;
  const a=new T.StorageInstancedBufferAttribute(new Float32Array([2,4,6,8,10]),1);
  const data=S.storage(a,"float",n),delta=S.uniform(2);
  const kernel=S.Fn(()=>{
    const element=data.element(S.instanceIndex);
    element.assign(element.mul(delta).add(S.float(S.instanceIndex)));
  })().compute(n,[2]);
  try {
    r.compute(kernel);
    const first=Array.from(new Float32Array(await r.getArrayBufferAsync(a)));
    delta.value=.5;
    r.compute(kernel);
    const second=Array.from(new Float32Array(await r.getArrayBufferAsync(a)));
    return {first,second,unchanged:Array.from(a.array),error:[r.backend.gl.getError()]};
  } finally { kernel.dispose();a.dispose();r.dispose(); }
}

export async function streams(T,_,grab) {
  const r=new T.WebGPURenderer({forceWebGL:true,preserveDrawingBuffer:true});
  await r.init();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL,n=5,out={};
  const data=new T.StorageBufferAttribute(n,3),ids=new T.StorageBufferAttribute(n,1,Uint32Array);
  const color=S.storage(data,"vec3",n);
  const numbers=S.storage(ids,"uint",n).setPBO(true);
  const delta=S.uniform(.2);
  const compute=S.Fn(()=>{
    const i=S.instanceIndex;
    color.element(i).assign(S.vec3(delta,S.float(i).mul(.2),.6));
    numbers.element(i).assign(S.uint(4000000000).add(i));
  })().compute(n,[2]);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const geometry=new T.PlaneGeometry(2,2);
  const m=new T.MeshBasicNodeMaterial();
  scene.add(new T.Mesh(geometry,m));
  function render(node) {
    m.fragmentNode=node;
    m.needsUpdate=true;
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  }
  try {
    await r.compileComputeAsync(compute);
    r.compute(compute);
    const tint=color.toAttribute();
    out.direct=render(S.vec4(tint.x,tint.z,0,1));
    const good=numbers.element(S.uint(4)).equal(S.uint(4000000004));
    const frag=good.select(S.vec4(color.element(S.uint(4)),1),S.vec4(1,0,0,1));
    out.indexed=render(frag);
    delta.value=.8;
    r.compute(compute);
    out.indexed2=render(frag);
    out.direct2=render(S.vec4(tint.x,tint.z,0,1));
    out.gpu=Array.from(new Uint32Array(await r.getArrayBufferAsync(ids)));
    out.host=[data.array[0],ids.array[4]];
    out.state=[r.backend.gl.getError(),+r.backend.gl.isEnabled(r.backend.gl.RASTERIZER_DISCARD)];
    return out;
  } finally { geometry.dispose();m.dispose();compute.dispose();data.dispose();ids.dispose();r.dispose(); }
}
