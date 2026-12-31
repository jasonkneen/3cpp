import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {r,S,view,read,finish}=await setup(T,backend,grab);
  const lamp=new T.DirectionalLight();
  const shadow=lamp.shadow;
  shadow.mapSize.set(32,32);
  shadow.radius=4;
  const depthTexture=new T.DepthTexture(32,32);
  depthTexture.compareFunction=T.LessEqualCompare;
  const target=new T.RenderTarget(32,32,{depthTexture});
  const m=new T.MeshBasicNodeMaterial();
  const occluder=new T.Mesh(new T.PlaneGeometry(1,2),m);
  occluder.position.set(-.5,0,1);
  r.setRenderTarget(target);
  r.render(new T.Scene().add(occluder),view);
  r.setRenderTarget(null);
  const result=new T.MeshBasicNodeMaterial();
  const z=S.uniform(.5);
  function evaluate(filter,map,x,width=.25) {
    const at=u=>filter({depthTexture:map,shadowCoord:S.vec3(u,.5,z),shadow});
    return S.vec4(at(x-width),at(x),at(x+width),1);
  }
  result.fragmentNode=evaluate(S.BasicShadowFilter,depthTexture,.42);
  read("hard",result);
  z.value=.2;
  read("front",result,false);
  z.value=.5;
  result.fragmentNode=evaluate(S.PCFShadowFilter,depthTexture,.53125,.075);
  read("pcf",result);
  shadow.radius=.1;
  read("hardPCF",result,false);
  const distribution=new T.DataTexture(new Uint8Array([127,2,0,255,100,35,0,255,172,24,0,255]),3,1);
  distribution.needsUpdate=true;
  result.fragmentNode=evaluate(S.VSMShadowFilter,distribution,.5,1/3);
  read("moments",result);
  z.value=.8;
  read("far",result,false);
  z.value=.1;
  read("near",result,false);
  for (const o of [occluder.geometry,m,distribution,lamp,target]) o.dispose();
  return finish();
}

export async function cube(T,backend,grab) {
  const {S,read,finish}=await setup(T,backend,grab);
  const {shadow}=new T.PointLight();
  shadow.mapSize.set(64,64);
  shadow.camera.near=1;
  shadow.camera.far=9;
  shadow.radius=.5;
  const map=new T.CubeTexture([16,224,240,8,60,200].map(value=>
    new T.DataTexture(new Uint8Array([value,0,0,255]),1,1)));
  map.minFilter=map.magFilter=T.NearestFilter;
  map.generateMipmaps=false;
  map.needsUpdate=true;
  const result=new T.MeshBasicNodeMaterial();
  const dist=S.uniform(2);
  const render=(name,filter,sign)=>{
    const sample=dir=>filter({depthTexture:map,bd3D:dir.mul(sign),distance:dist,dp:S.float(.5),shadow});
    result.fragmentNode=S.vec4(sample(S.vec3(1,0,0)),sample(S.vec3(0,1,0)),sample(S.vec3(0,0,1)),1);
    read(name,result);
  };
  render("axis",S.BasicPointShadowFilter,1);
  render("opposite",S.BasicPointShadowFilter,-1);
  render("filtered",S.PointShadowFilter,1);
  dist.value=7;
  read("far",result,false);
  shadow.bias=-.97;
  read("bias",result,false);
  map.dispose();
  return finish();
}
