function pixel(r,grab) { return grab(r,16).slice(544,548); }
async function start(T,backend) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true,alpha:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  r.setClearColor(0x000000,1);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicNodeMaterial());
  scene.add(mesh);
  const result={};
  function render(name,m,grab) {
    mesh.material=m;
    r.render(scene,camera);
    result[name]=pixel(r,grab);
  }
  function end() { mesh.geometry.dispose();r.dispose();return result; }
  return {r,mesh,scene,camera,result,render,end};
}
export async function measure(T,backend,grab) {
  const S=T.TSL,{scene,render,end}=await start(T,backend);
  class Tint extends T.MeshBasicNodeMaterial {
    setupOutput(builder,color) {
      const c=super.setupOutput(builder,color);
      return S.vec4(c.bgr.mul(S.vec3(.5,1,.5)),c.a);
    }
  }
  class ColoredFog extends T.MeshBasicNodeMaterial {
    setupFog(builder,c) { return S.vec4(super.setupFog(builder,c).rgb.mul(.5),c.a); }
  }
  class Opacity extends T.MeshBasicNodeMaterial {
    setupPremultipliedAlpha(builder,c) { return super.setupPremultipliedAlpha(builder,c).bgra; }
  }
  const tint=new Tint({color:new T.Color(.2,.4,.8)});
  render("basic",tint,grab);
  tint.outputNode=S.output.bgra;
  tint.needsUpdate=true;
  render("output",tint,grab);
  tint.contextNode=S.context({getOutput:(value,builder)=>S.vec4(value.rgb.mul(.5),value.a)});
  tint.needsUpdate=true;
  render("context",tint,grab);
  tint.fragmentNode=S.vec4(.8,.4,.2,1);
  tint.needsUpdate=true;
  render("fragment",tint,grab);
  const blend=new Opacity({color:new T.Color(.8,.2,.4),opacity:.5,premultipliedAlpha:true,transparent:true});
  render("premul",blend,grab);
  const haze=new ColoredFog({color:new T.Color(.2,.4,.8),fog:true});
  render("override",haze,grab);
  scene.fog=new T.Fog(0xff0000,1,5);
  render("distance",haze,grab);
  scene.fog=null;
  scene.fogNode=S.fog(S.vec3(0,1,0),S.float(.25));
  render("scene",new ColoredFog({color:new T.Color(.2,.4,.8),fog:true}),grab);
  render("bypass",new ColoredFog({color:new T.Color(.2,.4,.8),fog:false}),grab);
  return end();
}
