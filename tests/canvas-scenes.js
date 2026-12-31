export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(32,32);
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  eye.position.z=3;
  const object=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());
  scene.add(object);
  const result={};
  function paint(name,min,max,secondMin,secondMax) {
    r.autoClear=true;
    r.setViewport(2,2,28,28,min,max);
    object.position.z=.4;
    object.material.color.set(0xff0000);
    r.render(scene,eye);
    r.autoClear=false;
    r.setViewport(2,2,28,28,secondMin,secondMax);
    object.position.z=-.4;
    object.material.color.set(0x0000ff);
    r.render(scene,eye);
    const pixels=grab(r,32);
    result[name]=pixels.slice(2112,2115);
  }
  paint("ordinary",0,1,0,1);
  paint("reordered",.75,1,0,.25);
  paint("restore",0,.25,.75,1);
  object.geometry.dispose();
  object.material.dispose();
  r.dispose();
  return result;
}

export async function canvases(T,backend,grab) {
  const r=new T[backend]({antialias:true});
  await r.init();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(48,48);
  const initial=r.getCanvasTarget(),device=r.backend.device;
  const alternate=new T.CanvasTarget(document.createElement("canvas"));
  let resize=0,dispose=0;
  alternate.addEventListener("resize",()=>resize++);
  alternate.addEventListener("dispose",()=>dispose++);
  alternate.setDrawingBufferSize(16,16,2);
  alternate.setViewport(new T.Vector4(0,0,16,16));
  alternate.setScissor(new T.Vector4(0,0,8,16));
  alternate.setScissorTest(true);
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  eye.position.z=3;
  const object=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());
  scene.add(object);
  const result={};
  function sample(name,canvas) {
    const w=canvas.domElement.width,pixels=grab(canvas,w);
    result[name]=[.25,.75].flatMap(x=>{
      const at=4*(w*w/2+Math.floor(w*x));
      return pixels.slice(at,at+3);
    });
  }
  function paint(name,color) {
    object.material.color.set(color);
    r.render(scene,eye);
    sample(name,r.getCanvasTarget());
  }
  paint("red",0xff0000);
  r.setCanvasTarget(alternate);
  result.size=[r.getPixelRatio(),...r.getSize(new T.Vector2()).toArray(),...r.getDrawingBufferSize(new T.Vector2()).toArray(),
    ...r.getViewport(new T.Vector4()).toArray(),...r.getScissor(new T.Vector4()).toArray(),+r.getScissorTest()];
  paint("split",0x00ff00);
  sample("initialPreserved",initial);
  r.setCanvasTarget(initial);
  result.restored=[r.getPixelRatio(),+r.getScissorTest(),...r.getViewport(new T.Vector4()).toArray()];
  paint("blue",0x0000ff);
  sample("alternatePreserved",alternate);
  r.setCanvasTarget(alternate);
  r.setScissorTest(false);
  r.setPixelRatio(1.5);
  r.setSize(24,24);
  paint("resize",0xff00ff);
  result.device=[+(r.backend.device===device),+(r.domElement===alternate.domElement),r.domElement.width,
    +(r.domElement.style.width==="24px"),resize];
  r.setCanvasTarget(initial);
  alternate.dispose();
  paint("disposed",0xffff00);
  result.lifetime=[dispose,+(initial===r.getCanvasTarget()),+initial.colorTexture.isFramebufferTexture,+initial.depthTexture.isDepthTexture];
  object.geometry.dispose();
  object.material.dispose();
  r.dispose();
  return result;
}
