import { setup } from "./lighting-scenes.js";

function caster(T,scene) {
  const mesh=new T.Mesh(new T.PlaneGeometry(.42,.6),new T.MeshBasicMaterial({side:T.DoubleSide}));
  mesh.position.set(.5,0,1);
  mesh.castShadow=true;
  scene.add(mesh);
  return mesh;
}

export async function measure(T,backend,grab) {
  const {S,r,mesh,scene,mat,read,finish}=await setup(T,backend,grab);
  const block=caster(T,scene);
  mesh.receiveShadow=true;
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  sun.position.set(2,0,4);
  sun.castShadow=true;
  sun.shadow.mapSize.set(128,128);
  const cam=sun.shadow.camera;
  Object.assign(cam,{left:-1,right:1,top:1,bottom:-1,far:20});
  cam.updateProjectionMatrix();
  scene.add(sun,sun.target);
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  const raw=new T.MeshBasicNodeMaterial();
  const visible=S.shadow(sun);
  raw.colorNode=S.vec3(visible);
  read("raw",raw);
  sun.shadow.intensity=.6;
  read("strength",raw,false);
  sun.shadow.intensity=1;
  raw.receivedShadowPositionNode=S.positionWorld.add(S.vec3(.8,0,0));
  read("offset",raw);
  raw.receivedShadowPositionNode=null;
  raw.receivedShadowNode=S.Fn(([v])=>v.mul(.5).add(.25));
  read("override",raw);
  raw.receivedShadowNode=null;
  mat.lightsNode=S.lights([sun]);
  read("selected",mat);
  block.position.y=.8;
  read("open",mat,false);
  mat.contextNode=S.builtinShadowContext(S.float(.4),sun);
  read("context",mat);
  mat.contextNode=S.builtinShadowContext(S.float(.4),new T.DirectionalLight());
  read("other",mat);
  mat.contextNode=null;
  block.position.y=0;
  sun.shadow.bias=-.15;
  read("bias",mat);
  sun.shadow.bias=0;
  read("closed",mat,false);
  const fill=new T.AmbientLight(0xffffff,Math.PI*.25);
  scene.add(fill);
  mat.lightsNode=S.lights([sun,fill]);
  read("fill",mat);
  const skip=new T.MeshLambertNodeMaterial({color:mat.color});
  mesh.receiveShadow=false;
  skip.lightsNode=mat.lightsNode;
  read("off",skip);
  mesh.receiveShadow=true;
  r.shadowMap.type=T.PCFShadowMap;
  read("soft",mat);
  block.position.y=.8;
  read("softOpen",mat,false);
  for (const o of [block.geometry,block.material,sun,skip,raw]) o.dispose();
  return finish();
}

export async function passState(T,backend,grab) {
  const {S,r,mesh,scene,mat,read,finish}=await setup(T,backend,grab);
  const block=caster(T,scene);
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  sun.position.set(2,0,4);
  sun.shadow.mapSize.set(64,64);
  Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1,far:20});
  // The explicit graph references a light outside the scene.
  sun.updateMatrixWorld();
  const node=S.shadow(sun);
  const companion=S.shadow(sun);
  if (!node.getShadowMaterial().isShadowPassMaterial || node.getShadowMaterial()!==companion.getShadowMaterial())
    throw Error("Shadow material not shared");
  const pass=node.getShadowMaterial();
  companion.disposeShadowMaterial();
  if (node.getShadowMaterial()===pass) throw Error("Disposed shadow material reused");
  let passes=0;
  block.onBeforeShadow=()=>{passes++;};
  const raw=new T.MeshBasicNodeMaterial({colorNode:S.vec3(node)});
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  read("outside",raw);
  sun.shadow.autoUpdate=false;
  block.position.y=.8;
  read("frozen",raw,false);
  if (passes!==1) throw Error("Unnecessary shadow depth render "+passes);
  sun.shadow.needsUpdate=true;
  read("refresh",raw,false);
  if (passes!==2 || sun.shadow.needsUpdate) throw Error("Shadow refresh failed");
  sun.shadow.autoUpdate=true;
  block.position.y=0;
  sun.castShadow=true;
  scene.add(sun,sun.target);
  mat.lightsNode=S.lights([sun]);
  mesh.receiveShadow=true;
  sun.shadow.filterNode=S.Fn(({shadowCoord,shadow})=>{
    if (shadow!==sun.shadow) throw Error("Missing shadow filter configuration");
    return shadowCoord.x.mul(0).add(.25);
  });
  read("filter",mat);
  if (passes!==3) throw Error("Scene shadow rendered twice "+passes);
  delete sun.shadow.filterNode;
  sun.shadow.shadowNode=S.float(.75);
  read("replacement",mat,false);
  mesh.receiveShadow=false;
  read("skip",mat,false);
  mesh.receiveShadow=true;
  r.shadowMap.enabled=false;
  read("disabled",mat,false);
  r.shadowMap.enabled=true;
  delete sun.shadow.shadowNode;
  read("enabled",mat,false);
  for (const o of [block.geometry,block.material,node,companion,sun,raw]) o.dispose();
  return finish();
}
