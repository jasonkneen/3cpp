import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {S,r,mesh,scene,read,finish}=await setup(T,backend,grab);
  scene.background=new T.Color(1,1,1);
  const catcher=new T.ShadowNodeMaterial();
  mesh.receiveShadow=true;
  const block=new T.Mesh(new T.PlaneGeometry(.44,.6),new T.MeshBasicMaterial({side:T.DoubleSide}));
  block.position.set(.5,0,1);
  block.castShadow=true;
  const sun=new T.DirectionalLight(0xffffff,Math.PI),spot=new T.SpotLight(0xffffff,Math.PI,0,.55);
  Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1});
  for(const lamp of [sun,spot]) {
    lamp.position.set(2,0,4);
    lamp.castShadow=true;
    lamp.shadow.mapSize.set(128,128);
    lamp.shadow.camera.near=1;
    lamp.shadow.camera.far=10;
    lamp.shadow.camera.updateProjectionMatrix();
    lamp.shadow.intensity=.5;
  }
  scene.add(sun,sun.target,block);
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.BasicShadowMap;
  read("single",catcher);
  scene.add(spot,spot.target);
  read("pair",catcher);
  catcher.opacity=.5;
  read("opacity",catcher,false);
  catcher.opacity=1;
  catcher.color.setRGB(.6,.2,.4);
  read("color",catcher,false);
  catcher.lightsNode=S.lights([spot]);
  read("selected",catcher);
  block.position.y=.8;
  read("open",catcher,false);
  block.position.y=0;
  catcher.lightsNode=null;
  catcher.color.setRGB(0,0,0);
  scene.remove(spot,spot.target);
  sun.shadow.intensity=1;
  sun.shadow.radius=8;
  sun.shadow.bias=-.002;
  r.shadowMap.type=T.VSMShadowMap;
  block.position.x=.75;
  read("blur",catcher);
  block.position.x=.5;
  read("solid",catcher,false);
  block.position.y=.8;
  read("clear",catcher,false);
  for (const o of [block.geometry,block.material,catcher,sun,spot]) o.dispose();
  return finish();
}
