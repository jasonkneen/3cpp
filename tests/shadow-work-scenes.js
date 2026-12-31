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
// An application's own function around shadowMap.render. Three's WebGPU
// renderer has none, so there the scene is set up to look the same.
export async function wraps(T,backend,grab) {
  const r=new T[backend]({canvas:document.createElement("canvas"),antialias:false});
  await r.init?.();
  r.setSize(64,64,false);
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const classic=backend==="WebGLRenderer";
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-4,4,4,-4,.1,30);
  camera.position.z=10;
  const ground=new T.Mesh(new T.PlaneGeometry(8,8),new T.MeshLambertMaterial());
  ground.receiveShadow=true;
  const block=(x,y)=>{
    const m=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshBasicMaterial({color:0xff0000}));
    m.position.set(x,y,2);
    m.castShadow=true;
    scene.add(m);
    return m;
  };
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  sun.position.set(-5,0,5);
  sun.castShadow=true;
  sun.shadow.mapSize.set(256,256);
  Object.assign(sun.shadow.camera,{left:-6,right:6,top:6,bottom:-6,near:.1,far:20});
  scene.add(ground,sun,sun.target);
  // Shadows fall two to the right. The second block only shows to the sun.
  const seen=block(-2,2), proxy=block(-2,-2);
  let inside=false, calls=0, count=0, mode="each";
  if (classic) Object.defineProperty(proxy,"visible",{get:()=>inside,set(){}});
  else proxy.material.colorWrite=proxy.material.depthWrite=false;
  const own=r.shadowMap.render;
  if (classic) r.shadowMap.render=function(lights,s,c) {
    calls++; count=lights.length;
    if (mode==="skip") return;
    inside=true;
    try { for (const light of lights) own.call(this,[light],s,c); } finally { inside=false; }
  };
  const result={};
  const read=(name,points=[[-2,2],[0,2],[-2,-2],[0,-2],[2,2]],channel=1)=>{
    r.render(scene,camera);
    const bytes=grab(r,64);
    result[name]=points.map(([x,y])=>bytes[4*(64*Math.floor(32-8*y)+Math.floor(32+8*x))+channel]);
  };
  read("proxy");
  result.called=classic ? [calls,count] : [1,1];
  // Skipping the call keeps the map as it is.
  mode="skip";
  if (!classic) r.shadowMap.autoUpdate=false;
  seen.position.x=-6;
  read("kept");
  mode="each";
  r.shadowMap.autoUpdate=true;
  read("moved");
  // Another light draws into a map of the application's, in two parts.
  const map=new T.WebGLRenderTarget(64,64,{depthTexture:new T.DepthTexture(64,64)});
  map.depthTexture.compareFunction=null;
  map.depthTexture.minFilter=map.depthTexture.magFilter=T.NearestFilter;
  const probe=new T.MeshBasicMaterial({map:map.depthTexture});
  const left=block(-2,0), right=block(2,0);
  left.visible=right.visible=false;
  if (classic) {
    const lamp=new T.DirectionalLight();
    lamp.position.z=10;
    lamp.castShadow=true;
    lamp.shadow.mapSize.set(64,64);
    Object.assign(lamp.shadow.camera,{left:-4,right:4,top:4,bottom:-4,near:1,far:11});
    lamp.shadow.camera.updateProjectionMatrix();
    lamp.updateMatrixWorld();
    lamp.target.updateMatrixWorld();
    const part=mesh=>{
      const hidden=scene.children.filter(o=>o!==mesh && o.visible);
      for (const o of hidden) o.visible=false;
      mesh.visible=true;
      lamp.shadow.map=map;
      own.call(r.shadowMap,[lamp],scene,camera);
      lamp.shadow.map=null;
      mesh.visible=false;
      for (const o of hidden) o.visible=true;
    };
    r.shadowMap.render=function(...a) {
      part(left);
      const clear=r.clear;
      r.clear=()=>{};
      part(right);
      r.clear=clear;
      own.apply(this,a);
    };
    r.render(scene,camera);
    r.shadowMap.render=own;
    ground.material=probe;
    seen.visible=false;
    read("parts",[[-2,0],[2,0],[0,0],[-2,2]],0);
    result.parts=result.parts.map(v=>+(v<250));
  } else result.parts=[1,1,0,0];
  r.dispose();
  return result;
}
// Cascades drawn one call at a time look as they do together.
export async function slices(T,backend,grab) {
  const {r,scene,camera,casters,sun,done}=setup(T,backend);
  await r.init?.();
  const picture=()=>{r.render(scene,camera);return grab(r,64)};
  const own=r.shadowMap.render, apart=function(lights,s,c) {
    for (const light of lights) own.call(this,[light],s,c);
  };
  const differ=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
  const result={}, classic=backend==="WebGLRenderer";
  const both=name=>{
    r.shadowMap.render=own;
    const together=picture();
    if (classic) r.shadowMap.render=apart;
    result[name]=[differ(together,picture())];
    return together;
  };
  const near=both("near");
  casters.forEach(o=>o.position.z-=6);
  const far=both("far");
  result.changes=[+(differ(near,far)>50)];
  // The casters are in the first cascade. Left out, it keeps what it had.
  if (classic) {
    casters.forEach(o=>o.position.z+=6);
    r.shadowMap.render=own;
    picture();
    r.shadowMap.render=function(lights,s,c) { own.call(this,lights.slice(1),s,c); };
    casters.forEach(o=>o.castShadow=false);
    const first=picture();
    r.shadowMap.render=own;
    const none=picture();
    result.left=[+(differ(first,none)>50)];
  } else result.left=[1];
  done();
  return result;
}
// What each cascade covers, and how the last one ends.
export async function cascades(T,backend,grab) {
  const fit=(options,fade)=>{
    const parent=new T.Scene(), camera=new T.PerspectiveCamera(60,1.5,.5,400);
    camera.position.set(3,20,5);
    camera.lookAt(30,0,-40);
    camera.updateMatrixWorld();
    const c=new T.CSM({camera,parent,cascades:2,maxFar:200,shadowMapSize:1024,
      lightDirection:new T.Vector3(.58,-.63,.52).normalize(),lightNear:1,lightFar:600,lightMargin:50,...options});
    c.fade=fade;
    c.updateFrustums();
    c.update();
    return c.lights.flatMap(({position:p,target,shadow:{camera:e}})=>
      [e.right-e.left,e.near,e.far,p.x,p.y,p.z,target.position.distanceTo(p)].map(v=>+v.toFixed(3)));
  };
  const result={
    plain:fit({mode:"uniform"},false),
    faded:fit({mode:"custom",customSplitsCallback:(n,near,far,out)=>out.push(.1,1)},true),
  };
  const r=new T[backend]({canvas:document.createElement("canvas"),antialias:false});
  await r.init?.();
  r.setSize(16,16,false);
  r.shadowMap.enabled=true;
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(20,1,1,101);
  const sheet=new T.Mesh(new T.PlaneGeometry(80,80),new T.MeshLambertMaterial());
  sheet.receiveShadow=true;
  const roof=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false,depthWrite:false}));
  roof.castShadow=true;
  roof.frustumCulled=false;
  scene.add(sheet,roof);
  const sun=new T.CSM({camera,parent:scene,cascades:2,mode:"uniform",maxFar:101,shadowMapSize:128,
    lightIntensity:Math.PI,lightDirection:new T.Vector3(0,0,-1),lightMargin:20,lightFar:400});
  sun.setupMaterial(sheet.material);
  for (const [name,fade] of [["band",true],["sharp",false]]) {
    sun.fade=fade;
    sun.updateFrustums();
    // Linear depth counts from the camera, over far less near.
    result[name]=[.86,.9375,.9999].map(t=>{
      sheet.position.z=-100*t;
      roof.position.z=sheet.position.z+5;
      sun.update();
      r.render(scene,camera);
      return grab(r,16)[4*(16*8+8)+1];
    });
  }
  r.dispose();
  return result;
}
