import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {r,S,scene,view,mesh,finish}=await setup(T,backend,grab);
  const result={},scale=S.uniform(.5);
  const ordinary=new T.MeshBasicMaterial({color:new T.Color(.25,.5,.75)});
  mesh.material=ordinary;
  mesh.scale.setScalar(.5);
  scene.background=new T.Color(.6,.4,.2);
  const pipeline=new T.DirectRenderPipeline(r);
  function read(key,draw=()=>pipeline.render(scene,view)) {
    r.inspector?.nodeFrame.update();
    const before=[r.contextNode,r.toneMapping,r.outputColorSpace,scene.backgroundNode];
    draw();
    const bytes=grab(r,32);
    const rgb=(x,y)=>bytes.slice(4*(32*y+x),4*(32*y+x)+3);
    result[key]=[...rgb(16,16),...rgb(1,1)];
    if (!before.every((v,i)=>v===[r.contextNode,r.toneMapping,r.outputColorSpace,scene.backgroundNode][i]))
      throw Error("Pipeline leaked output or scene state");
  }
  result.flags=[+pipeline.isRenderPipeline,+pipeline.isDirectRenderPipeline,+r.isOutputTarget];
  read("identity");
  pipeline.outputNode=S.vec4(S.output.bgr.mul(scale),S.output.a);
  pipeline.needsUpdate=true;
  read("swap");
  const updated=ordinary.clone();
  mesh.material=updated;
  scale.value=1;
  scene.background.setRGB(.1,.3,.9);
  read("live");
  const m=new T.MeshBasicNodeMaterial({color:new T.Color(.2,.4,.6)});
  m.outputNode=S.vec4(S.output.rgb.add(.1),1);
  mesh.material=m;
  read("material");
  scene.backgroundNode=S.vec4(.3,.5,.7,1);
  read("background");
  scene.backgroundNode=null;
  r.outputColorSpace=T.SRGBColorSpace;
  read("srgb");
  pipeline.outputColorTransform=false;
  pipeline.needsUpdate=true;
  read("raw");
  r.outputColorSpace=T.LinearSRGBColorSpace;
  read("restored",()=>r.render(scene,view));
  const rt=new T.RenderTarget(32,32);
  r.setRenderTarget(rt);
  result.intermediate=[+r.isOutputTarget];
  pipeline.render(scene,view);
  result.offscreen=Array.from(await r.readRenderTargetPixelsAsync(rt,16,16,1,1,backend==="WebGLRenderer" ? new Uint8Array(4) : 0)).slice(0,3);
  r.setRenderTarget(null);
  rt.dispose();
  pipeline.dispose();
  ordinary.dispose();
  updated.dispose();
  finish();
  return result;
}

export async function lifecycle(T,backend,grab) {
  const {r,S,scene,view,mesh,finish}=await setup(T,backend,grab);
  mesh.material=new T.MeshBasicMaterial({color:new T.Color(.25,.5,.75)});
  const log=[],values=[],gain=S.uniform(.5);
  const pipeline=new T.DirectRenderPipeline(r,S.Fn(()=>{
    S.OnBeforeRenderPipeline(()=>log.push(1));
    S.OnAfterRenderPipeline(()=>log.push(3));
    return S.vec4(S.output.rgb.mul(gain),1);
  })());
  mesh.onBeforeRender=()=>log.push(2);
  function sample() {
    pipeline.render(scene,view);
    values.push(r.info.render.calls,...grab(r,32).slice(2112,2115));
  }
  sample();
  gain.value=1;
  sample();
  scene.background=new T.Color(.3,.7,.9);
  sample();
  const rt=new T.RenderTarget(32,32);
  r.setOutputRenderTarget(rt);
  gain.value=.8;
  pipeline.render(scene,view);
  const offscreen=Array.from(await r.readRenderTargetPixelsAsync(rt,16,16,1,1,
    backend==="WebGLRenderer" ? new Uint8Array(4) : 0)).slice(0,3);
  r.setOutputRenderTarget(null);
  rt.dispose();
  mesh.onBeforeRender=()=>{ throw Error("draw failure"); };
  let caught=false;
  try { pipeline.render(scene,view); }
  catch (error) { caught=error.message==="draw failure"; }
  mesh.onBeforeRender=()=>{};
  r.render(scene,view);
  const restored=[+caught,+(r.getRenderTarget()===null),...grab(r,32).slice(2112,2115)];
  pipeline.dispose();
  finish();
  return {log,values,offscreen,restored};
}
