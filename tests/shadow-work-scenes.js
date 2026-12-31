// How much of the scene a frame with cascaded shadows walks and draws. Three
// lists the lights and meshes of a view once, however many shadows they cast.
function setup(T,backend) {
  const r=new T[backend]({canvas:document.createElement("canvas"),antialias:false});
  r.setSize(64,64,false);
  r.shadowMap.enabled=true;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(50,1,.1,30);
  camera.position.z=4;
  const ground=new T.Mesh(new T.PlaneGeometry(4,4),new T.MeshLambertMaterial());
  ground.receiveShadow=true;
  const casters=[-.6,.6].map((x,i)=>{
    const m=new T.Mesh(new T.BoxGeometry(.4,.4,.4),new T.MeshLambertMaterial());
    m.position.set(x,0,1+i*.2);
    m.castShadow=true;
    m.frustumCulled=false;
    return m;
  });
  scene.add(ground,...casters);
  const sun=new T.CSM({camera,parent:scene,cascades:3,mode:"uniform",shadowMapSize:64,
    lightDirection:new T.Vector3(-1,0,-1),lightMargin:2,lightFar:20});
  sun.setupMaterial(ground.material);
  return {r,scene,camera,casters,sun,done(){sun.remove();sun.dispose();r.dispose()}};
}
export async function walks(T,backend) {
  const {r,scene,camera,casters,done}=setup(T,backend);
  await r.init?.();
  let count=0;
  const own=scene.traverseVisible;
  scene.traverseVisible=function(f){count++;return own.call(this,f)};
  const frame=()=>{count=0;r.render(scene,camera);return count};
  frame();
  const still=frame();
  // Another shadowed light joins the same list.
  const spot=new T.SpotLight(0xffffff,1);
  spot.position.z=5;
  spot.castShadow=true;
  spot.shadow.mapSize.set(32,32);
  scene.add(spot,spot.target);
  frame();
  const lamps=frame();
  casters[0].visible=false;
  const hidden=frame();
  done();
  return {still:[still],lamps:[lamps],hidden:[hidden]};
}
// What a shadow callback changes must show in the views drawn after it.
export async function changes(T,backend) {
  const {r,scene,camera,casters:[a,b],done}=setup(T,backend);
  await r.init?.();
  const drawn=change=>{
    const seen=[0,0];
    a.visible=b.visible=a.castShadow=b.castShadow=true;
    a.onBeforeShadow=()=>{seen[0]++;change?.()};
    b.onBeforeShadow=()=>{seen[1]++};
    r.render(scene,camera);
    return seen;
  };
  drawn();
  const result={
    both:drawn(),
    hides:drawn(()=>{b.visible=false}),
    stops:drawn(()=>{b.castShadow=false}),
    removes:drawn(()=>{b.removeFromParent()}),
  };
  scene.add(b);
  result.back=drawn();
  // Between frames nothing may be remembered.
  a.onBeforeShadow=b.onBeforeShadow=()=>{};
  b.visible=false;
  r.render(scene,camera);
  result.next=drawn();
  done();
  return result;
}
// A mesh is uploaded again exactly when one of its streams changes.
export async function uploads(T,backend) {
  const {r,scene,camera,casters:[mesh],done}=setup(T,backend);
  await r.init?.();
  const g=mesh.geometry, name=r.backend.uploadPlanes ? "uploadPlanes" : "upload", own=r.backend[name];
  let count=0;
  r.backend[name]=function(...a){count++;return own.apply(this,a)};
  const frame=change=>{count=0;change?.();r.render(scene,camera);return [count]};
  frame();
  const first=g.attributes.position, other=first.clone();
  const result={
    still:frame(),
    version:frame(()=>{first.needsUpdate=true}),
    replaced:frame(()=>{g.setAttribute("position",other)}),
    swappedBack:frame(()=>{g.setAttribute("position",first)}),
    removed:frame(()=>{g.deleteAttribute("uv")}),
    index:frame(()=>{g.index.needsUpdate=true}),
    wire:frame(()=>{mesh.material=new T.MeshBasicMaterial({wireframe:true})}),
    after:frame(),
  };
  r.backend[name]=own;
  done();
  return result;
}
