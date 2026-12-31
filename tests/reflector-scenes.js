export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  const S=T.TSL,scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,12);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  camera.position.z=3;
  scene.background=new T.Color(.04,.1,.2);
  const mirror=S.reflector({depth:true,generateMipmaps:true,resolutionScale:.5});
  const material=new T.MeshBasicNodeMaterial({colorNode:mirror,side:T.DoubleSide});
  const surface=new T.Mesh(new T.PlaneGeometry(6,6),material);
  surface.add(mirror.target);
  scene.add(surface);
  function panel(x,z,width,color) {
    const object=new T.Mesh(new T.PlaneGeometry(width,9),new T.MeshBasicMaterial({color,side:T.DoubleSide}));
    object.position.set(x,0,z);
    scene.add(object);
    return object;
  }
  // Both colored panels are behind the camera. The blue panel between the
  // reflected eye and the mirror must be clipped from the reflected view.
  const red=panel(-1.9,4,2,0xff0000),green=panel(1.9,4,2,0x00ff00),blue=panel(0,-1,20,0x0000ff);
  const result={};
  function read(name,size=64) {
    r.setSize(size,size);
    r.inspector?.nodeFrame.update();
    r.render(scene,camera);
    const pixels=grab(r,size);
    result[name]=[.25,.5,.75].flatMap(x=>{
      const at=4*(size*size/2+Math.floor(size*x));
      return pixels.slice(at,at+3);
    });
  }
  read("reflected");
  read("resized",96);
  green.position.x=0;
  read("moving");
  material.colorNode=mirror.sample(S.screenUV);
  material.needsUpdate=true;
  read("sample");
  material.colorNode=mirror.level(1);
  material.needsUpdate=true;
  read("mip");
  material.colorNode=S.vec3(mirror.getDepthNode());
  material.needsUpdate=true;
  read("depth");
  material.colorNode=mirror;
  material.needsUpdate=true;
  camera.position.x=1.9;
  read("translated");
  camera.position.x=0;
  mirror.reflector.resolutionScale=1;
  read("full");
  for (const obj of [surface,red,green,blue]) {
    obj.geometry.dispose();
    obj.material.dispose();
  }
  mirror.dispose();
  r.dispose();
  return result;
}

export async function state(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(48,48);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const second=camera.clone();
  second.position.x=.5;
  const mirror=T.TSL.reflector({bounces:false,samples:4,depth:true});
  const surface=new T.Mesh(new T.PlaneGeometry(3,3),
    new T.MeshBasicNodeMaterial({side:T.DoubleSide,colorNode:mirror}));
  surface.add(mirror.target);
  scene.add(surface);
  function panel(x,z,color) {
    const m=new T.Mesh(new T.PlaneGeometry(.45,1),new T.MeshBasicMaterial({color,side:T.DoubleSide}));
    m.position.set(x,0,z);
    scene.add(m);
    return m;
  }
  const red=panel(0,4,0xff0000),green=panel(.5,4,0x00ff00),black=panel(0,-1,0);
  const result={};
  function read(name,view=camera) {
    r.render(scene,view);
    const at=4*(48*24+24);
    result[name]=grab(r,48).slice(at,at+3);
  }
  read("first");
  read("second",second);
  read("again");
  if (mirror.reflector.renderTargets.size!==2) throw Error("Expected one reflection per camera");
  surface.rotation.y=Math.PI;
  read("back");
  surface.rotation.y=0;
  read("front");
  const marker=new Error("injected mirror error");
  scene.onBeforeRender=(renderer,root,eye)=>{if (eye!==camera) throw marker;};
  let caught=false;
  r.autoClear=false;
  try { r.render(scene,camera); } catch(error) {
    if (error!==marker) throw error;
    caught=true;
  }
  if (!caught || r.autoClear || r.getRenderTarget() || !surface.material.visible ||
      r.getMRT() || mirror.reflector._active) throw Error("Failed to restore outer view");
  scene.onBeforeRender=()=>{};
  r.autoClear=true;
  read("recovered");
  let disposed=0;
  for (const target of mirror.reflector.renderTargets.values()) target.addEventListener("dispose",()=>disposed++);
  mirror.dispose();
  if (disposed!==2 || mirror.reflector.renderTargets.size) throw Error("Per-camera targets leaked");
  for (const o of [surface,red,green,black]) {
    o.geometry.dispose();
    o.material.dispose();
  }
  r.dispose();
  return result;
}
