import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {S,r,scene,mat,read,finish}=await setup(T,backend,grab);
  const ambient=new T.AmbientLight(0x80ffcc,Math.PI*.7);
  const sun=new T.DirectionalLight(0xffbb99,Math.PI*.6);
  sun.position.set(.8,.5,1);
  const point=new T.PointLight(0x6699ff,Math.PI,0,2);
  point.position.set(1,0,2);
  scene.add(ambient,sun,point);
  const mat1=new T.MeshStandardNodeMaterial({color:mat.color,roughness:.6,metalness:.12});
  const mat2=new T.MeshPhysicalNodeMaterial({color:mat.color,roughness:.5,metalness:.15,ior:1.75,
    specularIntensity:.8,specularColor:new T.Color(.65,.85,.95)});
  for (const [i,m] of [mat1,mat2].entries()) {
    for (const [name,lights] of Object.entries({all:[sun,point,ambient],fill:[ambient],sun:[sun],point:[point],pair:[sun,point]})) {
      m.lightsNode=S.lights(lights);
      read(name+i,m);
    }
    m.lightsNode=S.lights([ambient,sun]);
    m.aoNode=S.float(.5);
    read("ao"+i,m);
    m.aoNode=null;
    m.metalness=.88;
    read("metal"+i,m);
    m.roughnessNode=S.float(.35);
    m.metalnessNode=S.float(.15);
    read("overrides"+i,m);
  }
  mat2.roughnessNode=mat2.metalnessNode=null;
  mat2.metalness=.1;
  for (const [key,options] of Object.entries({
    clearcoat:{clearcoat:.8,clearcoatRoughness:.5},
    sheen:{sheen:.6,sheenRoughness:.4,sheenColor:new T.Color(.7,.3,.6)},
    diffuseRoughness:{diffuseRoughness:.75},iridescence:{iridescence:.8},
    retroreflectivity:{retroreflectivity:.6},anisotropy:{anisotropy:.6},
  })) {
    Object.assign(mat2,options);
    read(key,mat2);
    mat2[key]=0;
  }
  mat1.dispose();
  return finish();
}
