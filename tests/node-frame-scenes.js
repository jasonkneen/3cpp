export async function measure(T,backend,grab) {
  const S = T.TSL;
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=2;
  const scene = new T.Scene();
  const material = new T.MeshBasicNodeMaterial();
  const geo = new T.PlaneGeometry(1,2);
  const objects = [-.5,.5].map((x,i)=>{
    const mesh = new T.Mesh(geo,material);
    mesh.position.x=x;
    mesh.userData.value = i ? .75 : .25;
    scene.add(mesh);
    return mesh;
  });
  const log = [], frames = [], renders = [], times = [];
  function push(frame,code) {
    if (frame.scene!==scene || frame.camera!==camera || frame.material!==material ||
        frame.renderer!==r || !objects.includes(frame.object)) throw Error("Wrong frame bindings");
    log.push(code);
  }
  const amount = S.uniform(0).onObjectUpdate(f=>f.object.userData.value);
  const gain = S.uniform(0).onFrameUpdate(f=>{frames.push(f.frameId);return 1;});
  const bias = S.uniform(0).onRenderUpdate(f=>{
    renders.push(f.renderId);
    times.push(Number(f.time>=0 && f.deltaTime>=0 && Number.isFinite(f.time)));
    return 0;
  });
  material.colorNode = S.Fn(()=>{
    S.OnBeforeFrameUpdate(f=>push(f,1));
    S.OnBeforeMaterialUpdate(f=>push(f,2));
    S.OnBeforeObjectUpdate(f=>push(f,3));
    S.OnFrameUpdate(f=>push(f,4));
    S.OnMaterialUpdate(f=>push(f,5));
    S.OnObjectUpdate(f=>push(f,6));
    S.OnAfterObjectUpdate(f=>push(f,7));
    const valid = S.time.greaterThanEqual(S.deltaTime).select(1,0);
    return S.vec3(amount.mul(gain).add(bias),valid,S.float(S.frameId).mul(.25));
  })();
  function pixels() {
    r.render(scene,camera);
    const p = grab(r,16);
    return [4,12].flatMap(x=>p.slice(4*(8*16+x),4*(8*16+x)+3));
  }
  const first = pixels(), second = pixels();
  // Low bits change even with the high bit set. Include a NaN bit pattern,
  // a signed vector array (16-byte stride) and a 2x2 matrix uniform.
  const bits = S.uniform(0xf1234567,"uint");
  const mask = S.uniform(new Uint32Array([0xffffffff,0x81000007,42]),"uvec3");
  const signed = S.buffer(new Int32Array([1,2,-123456789,4]),"ivec2",2);
  const flags = S.uniform(new Uint32Array([1,0]),"bvec2");
  const transform = S.uniform(new Float32Array([0,1,1,0]),"mat2");
  material.colorNode = S.vec3(
    bits.equal(S.uint(0xf1234567)).select(1,0),
    mask.x.equal(S.uint(0xffffffff)).and(mask.y.equal(S.uint(0x81000007)))
      .and(signed.element(1).x.equal(S.int(-123456789))).select(1,0),
    flags.x.and(flags.y.not()).select(transform.mul(S.vec2(1,0)).y,0));
  material.needsUpdate = true;
  const words = pixels();
  bits.value++;
  const changed = pixels();
  const pipeline = [];
  const post = new T.RenderPipeline(r,S.Fn(()=>{
    S.OnBeforeRenderPipeline(()=>pipeline.push(1));
    S.OnBeforeObjectUpdate(()=>pipeline.push(2));
    S.OnAfterObjectUpdate(()=>pipeline.push(3));
    S.OnAfterRenderPipeline(()=>pipeline.push(4));
    return S.vec4(1,0,0,1);
  })());
  post.render();
  post.render();
  post.dispose();
  material.dispose();
  geo.dispose();
  r.dispose();
  return {log,frames,renders,times,first,second,words,changed,pipeline};
}

export async function inspector(T,backend,grab) {
  const S=T.TSL, log=[], result={};
  const r=new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=2;
  const m=new T.MeshBasicNodeMaterial(),geometry=new T.PlaneGeometry(1,2);
  const value=S.uniform(.5).setName("gain");
  const onRead=()=>log.push(3);
  const texture=new T.FramebufferTexture(16,16);
  let key;
  class Monitor extends T.InspectorBase {
    beginRender(uid,s,c) {
      if (s===scene && c===camera) {
        key=uid;
        log.push(1);
      }
    }
    inspect(node) {
      if (node.isInspectorNode && node.node===value && node.getName()==="gain" &&
          this.nodeFrame.renderer===r) log.push(2);
      node.callback?.();
    }
    finishRender(uid) { if (key===uid) log.push(4); }
    copyFramebufferToTexture(t) { if (t===texture) log.push(5); }
  }
  const old=r.inspector, monitor=new Monitor();
  r.inspector=monitor;
  monitor.addEventListener("dispose",()=>log.push(6));
  result.binding=[+(old.getRenderer()===null),+(monitor.getRenderer()===r),
    +(value.toInspector("",onRead)===value)];
  const raw=S.builtin("0.25");
  result.raw=[+raw.isBuiltinNode,+raw.isCacheable(),+(raw.generate()==="0.25")];
  m.colorNode=S.vec3(raw,value,value.add(raw));
  for (const x of [-.5,.5]) {
    const mesh=new T.Mesh(geometry,m);
    mesh.position.x=x;
    scene.add(mesh);
  }
  r.render(scene,camera);
  const pixels=grab(r,16);
  result.color=pixels.slice(4*132,4*132+3);
  const target=new T.RenderTarget(16,16);
  r.setRenderTarget(target);
  r.clear();
  r.copyFramebufferToTexture(texture);
  r.setRenderTarget(null);
  target.dispose();
  texture.dispose();
  m.dispose();
  geometry.dispose();
  r.dispose();
  result.events=log;
  return result;
}
