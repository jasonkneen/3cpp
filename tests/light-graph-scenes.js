import { setup } from "./lighting-scenes.js";
export async function measure(T,backend,grab) {
  const {r,S,mat,scene,read,finish}=await setup(T,backend,grab);
  const red=new T.AmbientLight(0xff0000,Math.PI*.6);
  const green=new T.DirectionalLight(0x00ff00,Math.PI*.5);
  const blue=new T.PointLight(0x0000ff,Math.PI*2,0,2);
  green.position.z=2;
  green.position.y=0;
  blue.position.z=2;
  scene.add(red,green,blue);
  read("mixed");
  mat.lightsNode=S.lights([red]);
  read("ambient");
  mat.lightsNode=S.lights([green]);
  read("directional");
  mat.lightsNode=S.lights([blue]);
  read("point");
  blue.intensity*=.5;
  read("intensity",mat,false);
  blue.distance=1;
  read("cutoff",mat,false);
  blue.distance=0;
  mat.lightsNode=S.lights([green,red]);
  read("pair");
  mat.lightsNode=S.lights([]);
  read("empty");
  const hemi=new T.HemisphereLight(0xff0000,0x00ff00,Math.PI*.3);
  scene.add(hemi);
  mat.lightsNode=S.lights([hemi]);
  read("hemisphere");
  const spot=new T.SpotLight(0x00ffff,Math.PI*2,0,Math.PI/5,.3,2);
  spot.position.set(0,0,2);
  scene.add(spot);
  mat.lightsNode=S.lights([spot]);
  read("spot");
  spot.target.position.x=5;
  spot.target.updateMatrixWorld();
  read("outside",mat,false);
  const probe=new T.LightProbe();
  probe.sh.coefficients[0].set(.4,.8,.6);
  scene.add(probe);
  mat.lightsNode=S.lights([probe]);
  read("probe");
  const fill=new T.IrradianceNode(S.vec3(.2,.5,.3).mul(Math.PI));
  const ao=new T.AONode(S.float(.4));
  mat.lightsNode=S.lights([red,fill,ao]);
  read("nodes");
  mat.lightsNode=S.lights([new T.AmbientLightNode(red),new T.DirectionalLightNode(green)]);
  read("wrappers");
  mat.lightsNode=null;
  r.lighting.enabled=false;
  read("disabled");
  return finish();
}

export async function custom(T,backend,grab,combined=false) {
  const {S,r,scene,mat,read,finish}=await setup(T,backend,grab);
  const sun=new T.DirectionalLight(0xff0080,.5);
  sun.position.set(0,0,2);
  const fill=new T.AmbientLight(0x00ff00,.6);
  scene.add(sun,fill);
  class Split extends T.LightingModel {
    direct({lightColor,lightDirection,reflectedLight}) {
      reflectedLight.directDiffuse.addAssign(lightColor.mul(lightDirection.dot(S.normalView).clamp()));
    }
    indirect({context}) {
      context.reflectedLight.indirectSpecular.addAssign(context.irradiance.mul(context.ambientOcclusion));
    }
    finish({context}) { context.outgoingLight.mulAssign(.8); }
  }
  const list=S.lights([sun,fill]);
  const model=new Split();
  if (combined) {
    const sum=S.lightingContext(S.lights([sun]),model).add(S.lightingContext(S.lights([fill]),model));
    const both=new T.MeshBasicNodeMaterial({colorNode:sum});
    read("two",both);
    both.dispose();
    const active=r.lighting.getNode(scene);
    const original=active.getLights();
    let seen;
    r.setRenderObjectFunction((o,s,c,g,m,group,lights,clip)=>{
      seen=lights===active && lights.getLights().length;
      r.renderObject(o,s,c,g,m,group,lights,clip);
    });
    read("reused",mat);
    if (seen!==2 || original!==active.getLights()) throw Error("Light list was not restored");
    mat.lightsNode=list;
    read("sources",mat);
    list.setLights([fill]);
    read("changed",mat,false);
    return finish();
  }
  const graph=S.lightingContext(list,model,[new T.AONode(S.float(.5))]);
  const basic=new T.NodeMaterial();
  basic.fragmentNode=S.vec4(graph,1);
  read("graph",basic);
  basic.fragmentNode=S.vec4(S.lightingContext(list,model,[],S.vec3(0,0,.4),S.float(.25)),1);
  read("backdrop");
  mat.lightsNode=list;
  mat.setupLightingModel=()=>model;
  read("override",mat);
  const phong=new T.MeshPhongNodeMaterial({color:new T.Color(.6,.5,.4),shininess:16,specular:0x444444});
  phong.lightsNode=list;
  read("phong",phong);
  phong.specularNode=S.vec3(.05,.15,.25);
  phong.shininessNode=S.float(8);
  read("shiny");
  phong.backdropNode=S.vec3(0,0,1);
  phong.backdropAlphaNode=S.float(.5);
  read("litBackdrop");
  phong.backdropNode=null;
  phong.lightsNode=S.lights([sun]);
  read("single");
  phong.dispose();
  basic.dispose();
  return finish();
}

export const reuse=(T,backend,grab)=>custom(T,backend,grab,true);
