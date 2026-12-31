export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const U=T.RendererUtils, S=T.TSL, result={};
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.01,10);
  camera.position.z=2;
  const geometry=new T.PlaneGeometry(1,2);
  const red=new T.MeshBasicMaterial({color:0xff0000});
  const green=new T.MeshBasicMaterial({color:0x00ff00,transparent:true});
  const blue=new T.MeshBasicMaterial({color:0x0000ff});
  const left=new T.Mesh(geometry,red), right=new T.Mesh(geometry,green);
  left.position.x=-.5;
  right.position.x=.5;
  scene.add(left,right);
  const cube=new T.CubeRenderTarget(8,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter});
  const background=scene.background=new T.Color(0xff00ff);
  const node=scene.backgroundNode=S.vec3(1);
  scene.overrideMaterial=red;
  const handler=()=>{}, mrt=S.mrt({output:S.vec4(0)});
  r.setMRT(mrt);
  r.setRenderTarget(cube,3,1);
  r.setRenderObjectFunction(handler);
  r.setClearColor(0xff0000,.25);
  r.autoClear=r.autoClearColor=r.autoClearDepth=r.autoClearStencil=false;
  r.opaque=r.transparent=false;
  r.setScissorTest(true);
  const color=new T.Color(), state={clearColor:color};
  const saved=U.resetRendererAndSceneState(r,scene,state);
  const switches=()=>[r.autoClear,r.autoClearColor,r.autoClearDepth,r.autoClearStencil,
    r.opaque,r.transparent,r.getScissorTest()].map(Number);
  result.reset=[+(saved===state),+(saved.clearColor===color),+!r.getMRT(),+!r.getRenderObjectFunction(),
    +!scene.background,+!scene.backgroundNode,+!scene.overrideMaterial,
    r.getClearColor(new T.Color()).r,r.getClearAlpha(),...switches()];
  r.setRenderTarget(null);
  r.setScissorTest(false);
  r.toneMappingExposure=2;
  U.restoreRendererAndSceneState(r,scene,state);
  result.restore=[+(r.getRenderTarget()===cube),r.getActiveCubeFace(),r.getActiveMipmapLevel(),
    +(r.getRenderObjectFunction()===handler),+(r.getMRT()===mrt),+(scene.background===background),
    +(scene.backgroundNode===node),+(scene.overrideMaterial===red),
    r.getClearColor(new T.Color()).r,4*r.getClearAlpha(),r.toneMappingExposure,...switches()];
  U.resetRendererAndSceneState(r,scene,state);
  r.setRenderTarget(null);
  r.setScissorTest(false);
  let before=0,after=0,draws=0;
  scene.onBeforeRender=(renderer,s,c)=>{ if (renderer===r && s===scene && c===camera) before++; };
  scene.onAfterRender=()=>after++;
  function render(name) {
    r.render(scene,camera);
    const pixels=grab(r,32);
    const rgb=x=>pixels.slice((32*16+x)*4,(32*16+x)*4+3);
    result[name]=[...rgb(8),...rgb(24)];
  }
  render("both");
  r.opaque=false;
  render("transparent");
  r.transparent=false;
  render("neither");
  r.opaque=true;
  render("opaque");
  r.transparent=true;
  r.setRenderObjectFunction((o,s,c,g,m,group,lights,clip,pass)=>{
    draws++;
    if (o===left) r.renderObject(o,s,c,g,blue,group,lights,clip,pass);
  });
  render("substitution");
  r.setRenderObjectFunction(null);
  right.position.x=-.5;
  right.renderOrder=1;
  green.transparent=false;
  green.needsUpdate=true;
  render("ordered");
  let opaque=0,transparent=0;
  const reverse=(a,b)=>b.object.renderOrder-a.object.renderOrder;
  r.setOpaqueSort((a,b)=>{ opaque++;return reverse(a,b); });
  render("reverse");
  r.setOpaqueSort(null);
  green.transparent=red.transparent=true;
  green.needsUpdate=red.needsUpdate=true;
  r.setTransparentSort((a,b)=>{ transparent++;return reverse(a,b); });
  render("reverseTransparent");
  r.sortObjects=false;
  render("unsorted");
  result.hooks=[before,after,draws,+(opaque>0),+(transparent>0)];
  for (const resource of [geometry,red,green,blue,cube,r]) resource.dispose();
  return result;
}
