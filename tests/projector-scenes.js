import { setup } from "./lighting-scenes.js";

function pattern(T,width,height,texel) {
  const bytes=new Uint8Array(width*height*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++)
    bytes.set([...texel(x,y),255],(y*width+x)*4);
  const map=new T.DataTexture(bytes,width,height);
  map.needsUpdate=true;
  return map;
}
export async function measure(T,backend,grab) {
  const {S,scene,read,finish,mat}=await setup(T,backend,grab);
  const put=(light,x,y,z=2)=>{
    light.position.set(x,y,z);
    light.target.position.set(x,y,0);
    scene.add(light,light.target);
  };
  const map=pattern(T,8,4,(x,y)=>[32+24*x,32+64*y,200]);
  const flat=pattern(T,4,4,()=>[32,192,80]);
  const cookie=new T.SpotLight(0xffffff,Math.PI,0,.60,.2,0);
  put(cookie,-.55,.35);
  cookie.map=map;
  read("spot");
  cookie.map=flat;
  read("map",mat,false);
  const classic=new T.MeshLambertMaterial({color:mat.color});
  read("classic",classic);
  cookie.map=null;
  cookie.colorNode=S.Fn(([uv])=>S.vec3(uv.xy,.75));
  read("function",mat);
  mat.lightsNode=S.lights([cookie]);
  read("selected");
  scene.remove(cookie,cookie.target);
  mat.lightsNode=null;
  const profile=pattern(T,16,8,(x,y)=>[24+12*x+6*y,0,0]);
  const ies=new T.IESSpotLight(0xffffff,Math.PI,0,.2,0,0);
  ies.iesMap=profile;
  put(ies,.7,-.32);
  read("profile");
  put(ies,.7,.32);
  read("twist",mat,false);
  put(ies,.4,.1,1);
  read("tilt",mat,false);
  scene.remove(ies,ies.target);
  const projector=new T.ProjectorLight(0xffffff,Math.PI,0,.45,.12,0);
  projector.map=map;
  put(projector,1.2,.25);
  read("wide");
  projector.aspect=1;
  read("square",mat,false);
  put(projector,.89,.1);
  read("edge",mat,false);
  projector.penumbra=1;
  read("sharp",mat,false);
  put(projector,.2,.1,-2);
  read("behind",mat,false);
  scene.remove(projector,projector.target);
  const clone=projector.clone();
  put(clone,.5,.45);
  read("clone");
  mat.lightsNode=S.lights([clone]);
  read("graph");
  for (const o of [map,flat,profile,cookie,ies,projector,clone,classic]) o.dispose();
  return finish();
}

// r187 retains the old IES sampler after a live replacement. Exercise the
// intensity numerically instead, including the fallback to a normal cone.
export async function updates(T,backend,grab) {
  const {scene,read,finish,mat}=await setup(T,backend,grab);
  const light=new T.IESSpotLight(0xffffff,Math.PI,0,.2,0,0);
  light.position.set(.4,.1,1);
  light.target.position.set(.4,.1,0);
  const dim=pattern(T,4,4,()=>[32,0,0]), bright=pattern(T,4,4,()=>[128,0,0]);
  light.iesMap=dim;
  const projector=new T.ProjectorLight();
  projector.map=dim;
  projector.aspect=1.25;
  scene.add(light,light.target,projector);
  const [mesh,a,,b]=new T.ObjectLoader().parse(JSON.parse(JSON.stringify(scene))).children;
  if (!mesh.material.isMeshLambertNodeMaterial) throw Error("Node material was lost on reload");
  if (!a.isIESSpotLight || !b.isProjectorLight || a.iesMap!==b.map || b.aspect!==1.25)
    throw Error("Shared IES and projector map failed to round trip");
  scene.remove(projector);
  read("dim");
  light.iesMap=bright;
  read("bright",mat,false);
  light.iesMap=null;
  read("cutoff",mat,false);
  for (const o of [light,projector,dim,bright]) o.dispose();
  return finish();
}
