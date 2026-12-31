import { setup } from "./lighting-scenes.js";
function constant(T,rgba) {
  const data=new Uint8Array(64*32*4);
  for (let i=0;i<data.length;i+=4) data.set(rgba,i);
  const tex=new T.DataTexture(data,64,32);
  tex.mapping=T.EquirectangularReflectionMapping;
  tex.needsUpdate=true;
  return tex;
}
export async function measure(T,backend,grab) {
  const {S,r,mat,read,scene,finish}=await setup(T,backend,grab);
  const eq=constant(T,[160,96,208,255]);
  const second=constant(T,[96,192,48,255]);
  const fill=new T.AmbientLight(0xcccccc,Math.PI*.25);
  scene.add(fill);
  const basic=new T.MeshBasicNodeMaterial({color:mat.color,envMap:eq,reflectivity:.6,combine:T.MixOperation});
  basic.lightsNode=S.lights([fill]);
  read("basic",basic);
  basic.envMap=null;
  basic.lightsNode=S.lights([new T.BasicEnvironmentNode(S.texture(eq))]);
  read("basicNode",basic);
  const standard=new T.MeshStandardNodeMaterial({color:mat.color,roughness:.4,metalness:.2});
  standard.lightsNode=S.lights([fill]);
  standard.envMap=eq;
  read("standard",standard);
  standard.envMapIntensity=.4;
  read("intensity",standard,false);
  standard.envMap=second;
  read("swap",standard,false);
  standard.envMap=null;
  scene.environment=eq;
  read("scene",standard);
  scene.environment=null;
  const source=S.texture(eq);
  standard.lightsNode=S.lights([new T.EnvironmentNode(source)]);
  read("layer",standard);
  source.value=second;
  read("changed",standard,false);
  standard.lightsNode=S.lights([fill]);
  standard.envNode=S.vec3(.6,.2,.4);
  read("constant",standard);
  const coat=new T.MeshPhysicalNodeMaterial({color:mat.color,metalness:.1,roughness:.6,
    envMap:eq,clearcoat:.7,clearcoatRoughness:.15});
  coat.lightsNode=S.lights([fill]);
  read("coat",coat);
  const baked=new T.MeshBasicNodeMaterial({color:mat.color});
  baked.lightsNode=S.lights([new T.BasicLightMapNode(S.vec3(.2,.8,.6).mul(Math.PI))]);
  read("lightMap",baked);
  for (const o of [basic,standard,coat,eq,second]) o.dispose();
  return finish();
}
