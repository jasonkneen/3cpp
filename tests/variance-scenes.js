import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {r,mesh,scene,mat,read,finish}=await setup(T,backend,grab);
  const plane=new T.Mesh(new T.PlaneGeometry(.42,.6),new T.MeshBasicMaterial());
  plane.position.set(.5,0,1);
  plane.castShadow=true;
  scene.add(plane);
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  const spot=new T.SpotLight(0xffffff,Math.PI,0,.5,.1,0);
  Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1});
  r.shadowMap.enabled=true;
  r.shadowMap.type=T.VSMShadowMap;
  for (const light of [sun,spot]) {
    const prefix=light.isSpotLight ? "spot" : "sun";
    light.position.set(2,0,4);
    light.castShadow=true;
    const {shadow}=light;
    shadow.camera.near=1;
    shadow.camera.far=10;
    shadow.camera.updateProjectionMatrix();
    shadow.mapSize.set(64,64);
    shadow.blurSamples=7;
    shadow.radius=6;
    scene.add(light,light.target);
    mesh.receiveShadow=true;
    shadow.bias=-.002;
    plane.position.set(.5,0,1);
    read(prefix+"Inside",mat);
    for(const [suffix,x,y] of [["Near",.66,0],["Edge",.75,0],["Out",.84,0],["Vertical",.5,.34],["Corner",.72,.29]]) {
      plane.position.set(x,y,1);
      read(prefix+suffix,mat,false);
    }
    shadow.blurSamples=1;
    read(prefix+"Sharp",mat,false);
    shadow.blurSamples=13;
    shadow.radius=10;
    read(prefix+"Wide",mat,false);
    shadow.mapSize.set(128,128);
    read(prefix+"Resize",mat,false);
    plane.position.set(.5,0,1);
    read(prefix+"Center",mat);
    plane.position.set(.5,.8,1);
    read(prefix+"Lit",mat,false);
    scene.remove(light,light.target);
    light.dispose();
  }
  plane.geometry.dispose();
  plane.material.dispose();
  return finish();
}
