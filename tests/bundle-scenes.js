import { setup } from "./lighting-scenes.js";

async function fixture(T,backend,grab) {
  const state=await setup(T,backend,grab);
  const {scene,mesh,r,view}=state;
  const group=new T.BundleGroup();
  scene.add(group);
  const material=color=>new T.MeshBasicMaterial({color});
  mesh.material=material(0xff0000);
  const other=new T.Mesh(mesh.geometry,material(0x00ff00));
  group.add(mesh,other);
  mesh.scale.x=other.scale.x=.5;
  mesh.position.x=-.5;
  other.position.x=.5;
  const draw=()=>{
    r.inspector?.nodeFrame.update();
    r.render(scene,view);
    const p=grab(r,32);
    return [...p.slice(2080,2083),...p.slice(2144,2147)];
  };
  return {...state,draw,group,other,material};
}

export async function measure(T,backend,grab) {
  const {group,draw,mesh,other,finish}=await fixture(T,backend,grab);
  const result={flags:[+group.isGroup,+group.isBundleGroup,+group.static,group.version]};
  result.first=draw();
  result.replay=draw();
  group.needsUpdate=false;
  result.ignored=[group.version];
  mesh.position.x=.5;
  other.position.x=-.5;
  group.needsUpdate=true;
  result.swap=draw();
  result.version=[group.version];
  group.remove(mesh);
  group.needsUpdate=true;
  result.removed=draw();
  group.add(mesh);
  mesh.material.color.setHex(0x0000ff);
  group.needsUpdate=true;
  result.updated=draw();
  other.material.dispose();
  finish();
  return result;
}

export async function replay(T,backend,grab) {
  const {group,draw,mesh,other,finish,scene,material,r}=await fixture(T,backend,grab);
  let encodes=0,executes=0,immediate=0,bundled=0;
  const undo=[];
  function count(Class,method,bump) {
    const proto=Class.prototype,previous=proto[method];
    proto[method]=function(...args) { bump(); return previous.apply(this,args); };
    undo.push(()=>{proto[method]=previous;});
  }
  const result={};
  try {
    count(GPUDevice,"createRenderBundleEncoder",()=>encodes++);
    count(GPURenderPassEncoder,"executeBundles",()=>executes++);
    count(GPURenderPassEncoder,"drawIndexed",()=>immediate++);
    count(GPURenderBundleEncoder,"drawIndexed",()=>bundled++);
    const stats=()=>[encodes,executes,immediate,bundled];
    result.first=draw();
    result.created=stats();
    mesh.material.color.setHex(0x0000ff);
    result.tint=draw();
    mesh.position.x=.5;
    other.position.x=-.5;
    result.moved=draw();
    result.reused=stats();
    group.needsUpdate=true;
    draw();
    result.invalidated=stats();
    const middle=new T.Mesh(mesh.geometry,material(0xffff00));
    middle.position.z=-1;
    middle.renderOrder=1;
    other.renderOrder=2;
    scene.add(middle);
    result.split=draw();
    result.splitCalls=stats();
    draw();
    result.splitReplay=stats();
    const geometry=mesh.geometry;
    mesh.geometry=geometry.clone();
    draw();
    result.geometry=stats();
    group.static=false;
    draw();
    result.dynamic=stats();
    const decoded=new T.ObjectLoader().parse(group.toJSON());
    result.saved=[+decoded.isBundleGroup,+decoded.static,decoded.children.length,+!!r.backend.isWebGPUBackend];
    middle.material.dispose();
    other.material.dispose();
    mesh.geometry.dispose();
  } finally {
    for (const fn of undo) fn();
    finish();
  }
  return result;
}

export async function bulk(T,backend) {
  const r=new T[backend]({antialias:true,stencil:true});
  await r.init();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=3;
  const scene=new T.Scene(),group=new T.BundleGroup();
  const geo=new T.PlaneGeometry(.125,.125);
  const material=new T.MeshBasicMaterial({color:0xff0000});
  const tex=new T.DataTexture(new Uint8Array([0,255,0,255]),1,1);
  tex.needsUpdate=true;
  for (let y=0;y<16;y++) for(let x=0;x<16;x++) {
    const quad=new T.Mesh(geo,material);
    quad.position.set((x-7.5)/8,(y-7.5)/8,0);
    group.add(quad);
  }
  scene.add(group);
  const target=new T.RenderTarget(64,64,{samples:4,stencilBuffer:true});
  r.setRenderTarget(target);
  let captures=0,draws=0,executions=0;
  const prototype=GPUDevice.prototype,create=prototype.createRenderBundleEncoder;
  const draw=GPURenderBundleEncoder.prototype.drawIndexed;
  const execute=GPURenderPassEncoder.prototype.executeBundles;
  prototype.createRenderBundleEncoder=function(desc) {
    if (desc.sampleCount===4 && desc.depthStencilFormat==="depth24plus-stencil8") captures++;
    return create.call(this,desc);
  };
  GPURenderBundleEncoder.prototype.drawIndexed=function(...args){draws++;return draw.apply(this,args);};
  GPURenderPassEncoder.prototype.executeBundles=function(...args){executions++;return execute.apply(this,args);};
  const result={};
  async function render(name) {
    r.render(scene,view);
    const bytes=await r.readRenderTargetPixelsAsync(target,0,0,64,64);
    let mismatched=0;
    for (let i=4;i<bytes.length;i+=4)
      if (bytes[i]!==bytes[0] || bytes[i+1]!==bytes[1] || bytes[i+2]!==bytes[2]) mismatched++;
    result[name]=[captures,draws,executions,mismatched,bytes[0],bytes[1],bytes[2]];
  }
  try {
    await render("record");
    await render("replay");
    material.color.setHex(0xffffff);
    material.map=tex;
    material.needsUpdate=true;
    await render("texture");
    await render("rebind");
    material.stencilWrite=true;
    material.stencilRef=1;
    material.stencilZPass=T.ReplaceStencilOp;
    await render("stencil");
  } finally {
    prototype.createRenderBundleEncoder=create;
    GPURenderBundleEncoder.prototype.drawIndexed=draw;
    GPURenderPassEncoder.prototype.executeBundles=execute;
    r.setRenderTarget(null);
    for (const obj of [target,tex,material,geo,r]) obj.dispose();
  }
  return result;
}
