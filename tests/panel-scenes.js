import { setup } from "./lighting-scenes.js";

async function tables(T) {
  if (T.RectAreaLightTexturesLib) return T.RectAreaLightTexturesLib.init();
  const data=new Float32Array(await (await fetch("/ggx.ltc")).arrayBuffer());
  const result={};
  for (let i=0;i<2;i++) {
    const a=data.subarray(i*16384,(i+1)*16384);
    for (const half of [false,true]) {
      const bytes=half ? Uint16Array.from(a,x=>T.DataUtils.toHalfFloat(x)) : a;
      const map=new T.DataTexture(bytes,64,64,T.RGBAFormat,half ? T.HalfFloatType : T.FloatType);
      map.magFilter=T.LinearFilter;
      map.needsUpdate=true;
      result["LTC_"+(half ? "HALF_" : "FLOAT_")+(i+1)]=map;
    }
  }
  return result;
}

export async function measure(T,backend,grab) {
  const {S,scene,view,mat,read,finish}=await setup(T,backend,grab);
  const lib=await tables(T);
  T.RectAreaLightNode.setLTC(lib);
  const panel=new T.RectAreaLight(0xffdbac,2.2,1.9,1.1);
  panel.position.set(.6,-.2,1.8);
  scene.add(panel);
  view.position.set(.75,.4,4);
  view.lookAt(0,0,0);
  const m=new T.MeshStandardNodeMaterial({color:mat.color,roughness:.35});
  m.lightsNode=S.lights([panel]);
  read("selected",m);
  m.metalness=.7;
  read("metal",m,false);
  m.roughness=.65;
  read("rough",m,false);
  panel.position.set(-.6,.45,1.5);
  read("move",m,false);
  panel.width=.7;
  panel.height=1.75;
  read("resize",m,false);
  panel.rotation.set(.2,-.3,.7);
  read("rotate",m,false);
  panel.scale.set(10,2,5);
  read("ignoreScale",m,false);
  panel.intensity=1.1;
  read("dimmer",m,false);
  panel.rotation.y=Math.PI;
  read("back",m,false);
  panel.rotation.set(0,0,0);
  const coat=new T.MeshPhysicalNodeMaterial({color:mat.color,roughness:.55,clearcoat:.85,clearcoatRoughness:.3});
  coat.lightsNode=S.lights([panel]);
  read("coat",coat);
  const extra=new T.RectAreaLight(0x8888ff,1.8,1.1,2);
  extra.position.set(.1,-.3,1.1);
  scene.add(extra);
  coat.lightsNode=null;
  read("pair",coat);
  const classic=new T.MeshStandardMaterial({color:mat.color,roughness:.4,metalness:.4});
  read("classic",classic);
  const red=new T.DirectionalLight(0xff0000,1);
  red.position.set(0,0,1);
  scene.add(red);
  read("mixed",classic);
  panel.dispose();
  extra.dispose();
  m.dispose();
  coat.dispose();
  return finish();
}

export async function volume(T,backend,grab) {
  const {scene,mesh,read,finish}=await setup(T,backend,grab);
  T.RectAreaLightNode.setLTC(await tables(T));
  const panel=new T.RectAreaLight(new T.Color(1,.5,.25),18,2.5,1.5);
  panel.position.set(.3,0,3);
  scene.add(panel);
  const box=mesh.geometry=new T.BoxGeometry(2,2,2);
  const fog=mesh.material=new T.VolumeNodeMaterial({steps:18});
  read("fog");
  panel.width=1;
  read("narrow",fog,false);
  panel.rotation.y=Math.PI;
  read("rotated",fog,false);
  box.dispose();
  return finish();
}
