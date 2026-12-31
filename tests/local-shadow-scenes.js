import { setup } from "./lighting-scenes.js";
export async function measure(T,backend,grab) {
  const {S,r,mesh,scene,mat,read,finish}=await setup(T,backend,grab);
  const block=new T.Mesh(new T.PlaneGeometry(.48,.5),new T.MeshBasicMaterial({side:T.DoubleSide}));
  block.position.set(.5,0,1);
  mesh.receiveShadow=block.castShadow=true;
  scene.add(block);
  const spot=new T.SpotLight(0xffffff,Math.PI,0,.6,.1,0);
  const point=new T.PointLight(0xffffff,Math.PI,0,0);
  const raw=new T.MeshBasicNodeMaterial();
  r.shadowMap.enabled=true;
  for (const lamp of [spot,point]) {
    const prefix=lamp.isPointLight ? "point" : "spot";
    lamp.position.set(1,0,2);
    lamp.castShadow=true;
    lamp.shadow.mapSize.set(128,128);
    lamp.shadow.camera.near=.1;
    lamp.shadow.camera.far=10;
    lamp.shadow.camera.updateProjectionMatrix();
    scene.add(lamp);
    if (lamp.target) scene.add(lamp.target);
    r.shadowMap.type=T.BasicShadowMap;
    const visible=lamp.isPointLight ? S.pointShadow(lamp) : S.shadow(lamp);
    raw.colorNode=S.vec3(visible);
    read(prefix+"Raw",raw);
    lamp.shadow.intensity=.7;
    read(prefix+"Strength",raw,false);
    lamp.shadow.intensity=1;
    mat.lightsNode=S.lights([lamp]);
    read(prefix+"Selected",mat);
    block.position.y=.8;
    read(prefix+"Open",mat,false);
    block.position.y=0;
    lamp.shadow.bias=-.1;
    read(prefix+"Bias",mat,false);
    lamp.shadow.bias=0;
    read(prefix+"Closed",mat,false);
    r.shadowMap.type=T.PCFShadowMap;
    read(prefix+"PCF",mat);
    block.position.y=.8;
    read(prefix+"SoftOpen",mat,false);
    block.position.y=0;
    scene.remove(lamp);
  }
  point.position.x=-1;
  scene.add(spot,point);
  r.shadowMap.type=T.BasicShadowMap;
  mat.lightsNode=S.lights([spot,point]);
  read("independent",mat);
  block.position.x=-.5;
  spot.color.set(0xff0000);
  point.color.set(0x00ffff);
  read("red",mat,false);
  block.position.x=.5;
  read("blue",mat,false);
  block.position.y=.8;
  read("both",mat,false);
  for (const o of [block.geometry,block.material,point,spot,raw]) o.dispose();
  return finish();
}

export async function faces(T,backend,grab) {
  const {S,r,scene,read,finish}=await setup(T,backend,grab);
  const lamp=new T.PointLight();
  lamp.position.set(4,3,5);
  lamp.castShadow=true;
  lamp.shadow.mapSize.set(96,96);
  const block=new T.Mesh(new T.BoxGeometry(.22,.22,.22),new T.MeshBasicMaterial());
  block.castShadow=true;
  scene.add(lamp,block);
  const at=S.uniform(new T.Vector3());
  const raw=new T.MeshBasicNodeMaterial({colorNode:S.vec3(S.pointShadow(lamp)),receivedShadowPositionNode:at});
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  for (const axis of ["x","y","z"]) for (const sign of [1,-1]) {
    const d=new T.Vector3(.25,-.35,.12);
    d[axis]=sign;
    block.position.copy(lamp.position).add(d);
    at.value.copy(lamp.position).addScaledVector(d,2);
    read(axis+sign+"In",raw,false);
    at.value[axis==="x"?"y":"x"]+=.65;
    read(axis+sign+"Out",raw,false);
  }
  for (const o of [block.geometry,block.material,lamp]) o.dispose();
  return finish();
}

export async function cache(T,backend,grab) {
  const {S,r,scene,read,finish}=await setup(T,backend,grab);
  const block=new T.Mesh(new T.PlaneGeometry(.42,.5),new T.MeshBasicMaterial({side:T.DoubleSide}));
  block.position.set(.5,0,1);
  block.castShadow=true;
  block.frustumCulled=false; // Count all six point faces regardless of the block's position.
  scene.add(block);
  const spot=new T.SpotLight(0xffffff,1,0,.6),point=new T.PointLight();
  for (const lamp of [spot,point]) {
    lamp.position.set(1,0,2);
    lamp.castShadow=true;
    lamp.shadow.mapSize.set(64,64);
    scene.add(lamp);
  }
  const raw=new T.MeshBasicNodeMaterial({colorNode:S.vec3(S.shadow(spot),S.pointShadow(point),0)});
  let count=0;
  block.onBeforeShadow=()=>{count++;};
  const frame=(name,passes)=>{
    count=0;
    read(name,raw,false);
    if (count!==passes) throw Error(name+" expected "+passes+" shadow draws, got "+count);
  };
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  frame("initial",7);
  block.position.y=.8;
  point.shadow.autoUpdate=false;
  frame("spotOnly",1);
  point.shadow.needsUpdate=true;
  frame("both",7);
  spot.shadow.autoUpdate=false;
  block.position.y=0;
  frame("frozen",0);
  point.shadow.needsUpdate=true;
  frame("pointOnly",6);
  spot.shadow.autoUpdate=point.shadow.autoUpdate=true;
  r.shadowMap.autoUpdate=false;
  frame("global",0);
  r.shadowMap.needsUpdate=true;
  frame("reset",7);
  frame("idle",0);
  r.shadowMap.autoUpdate=true;
  scene.remove(spot,point);
  block.position.y=.8;
  frame("detached",7);
  for (const o of [block.geometry,block.material,spot,point]) o.dispose();
  return finish();
}
