async function setup(T,backend) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const target=new T.RenderTarget(16,16,{count:3});
  const S=T.TSL;
  const names=["output","mask","motion"];
  target.textures.forEach((t,i)=>{t.name=names[i];});
  const mrt=S.mrt({output:S.output,mask:S.vec4(1),motion:S.vec4(1)});
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const result={};
  r.setMRT(mrt);
  r.setRenderTarget(target);
  async function read(tag,x=4) {
    r.setRenderTarget(null);
    const pixels=[];
    for (let index=0;index<3;index++) {
      const value=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,x,8,1,1,index) :
        await r.readRenderTargetPixelsAsync(target,x,8,1,1,new Uint8Array(4),0,index);
      pixels.push(...value.slice(0,4));
    }
    r.setRenderTarget(target);
    result[tag]=pixels;
  }
  function finish() {
    r.setRenderTarget(null);
    r.setMRT(null);
    target.dispose();
    r.dispose();
    return result;
  }
  return {mrt,r,scene,camera,target,read,finish};
}

export async function measure(T,backend) {
  const {mrt,r,scene,camera,read,finish}=await setup(T,backend);
  r.setClearColor(0xff0000,1);
  mrt.setClearColor("mask",new T.Color(.2,.4,.6),.8);
  r.render(scene,camera);
  await read("initial");
  mrt.setClearColor("output",new T.Color(.6,.4,.2),.4);
  mrt.setClearColor("mask",0x0000ff,.2);
  mrt.setClearColor("motion",0x00ff00,1);
  r.render(scene,camera);
  await read("changed");
  r.setClearColor(0xff00ff,1);
  r.clear();
  await read("explicit");
  r.setMRT(T.TSL.mrt(mrt.outputNodes));
  r.render(scene,camera);
  await read("automatic");
  return finish();
}

export async function scissor(T,backend) {
  const {mrt,r,target,scene,camera,read,finish}=await setup(T,backend);
  r.setClearColor(0xff0000,1);
  mrt.setClearColor("mask",0x00ff00).setClearColor("motion",0x0000ff,.6);
  r.render(scene,camera);
  target.scissor.set(0,0,8,16);
  target.scissorTest=true;
  r.setRenderTarget(target);
  mrt.setClearColor("output",0x0000ff,.8).setClearColor("mask",0xff0000,.4).setClearColor("motion",0x00ff00);
  r.render(scene,camera);
  r.clear(false,true,false);
  await read("inside",4);
  await read("outside",12);
  return finish();
}
export async function blending(T,backend) {
  const {r,scene,camera,read,finish}=await setup(T,backend);
  const S=T.TSL;
  const geometry=new T.PlaneGeometry(2,2);
  const m=new T.MeshBasicNodeMaterial({transparent:true,opacity:.4});
  m.color.setRGB(.8,.6,.4);
  scene.add(new T.Mesh(geometry,m));
  const mrt=S.mrt({output:S.output,mask:S.vec4(.6,.2,.8,.4),motion:S.vec4(.2,.4,.2,.6)});
  for (const name of ["output","mask","motion"]) mrt.setClearColor(name,new T.Color(.2,.4,.6),.2);
  r.setMRT(mrt);
  async function render(name) {
    m.needsUpdate=true;
    r.render(scene,camera);
    await read(name);
  }
  await render("defaults");
  const add=new T.BlendMode(T.AdditiveBlending);
  const custom=new T.BlendMode(T.CustomBlending);
  custom.blendSrc=T.OneFactor;
  custom.blendDst=T.OneFactor;
  custom.blendEquation=T.ReverseSubtractEquation;
  custom.blendEquationAlpha=T.AddEquation;
  mrt.setBlendMode("output",custom).setBlendMode("mask",add)
    .setBlendMode("motion",new T.BlendMode(T.MaterialBlending));
  // r187 also needs a material pipeline change to pick up an edited MRT.
  m.blending=T.AdditiveBlending;
  await render("custom");
  m.blending=T.NormalBlending;
  m.transparent=false;
  mrt.setBlendMode("output",new T.BlendMode(T.NoBlending)).setBlendMode("mask",custom)
    .setBlendMode("motion",add);
  await render("opaqueMaterial");
  m.transparent=true;
  r.setMRT(S.mrt(mrt.outputNodes).setClearColor("output",new T.Color(.2,.4,.6),.2));
  await render("reset");
  m.dispose();
  geometry.dispose();
  return finish();
}

export async function liveBlending(T,backend) {
  const {r,scene,camera,read,finish}=await setup(T,backend);
  const S=T.TSL;
  const geometry=new T.PlaneGeometry(2,2);
  const material=new T.MeshBasicNodeMaterial({transparent:true,color:0xff0000,opacity:.4});
  scene.add(new T.Mesh(geometry,material));
  const mrt=S.mrt({output:S.output,mask:S.vec4(.2,.4,.6,.2),motion:S.vec4(.4,.6,.8,.4)});
  for (const name of ["output","mask","motion"]) mrt.setClearColor(name,new T.Color(.2,.2,.2),.4);
  r.setMRT(mrt);
  const change=new T.BlendMode(T.AdditiveBlending);
  mrt.setBlendMode("mask",change);
  r.render(scene,camera);
  await read("add");
  change.blending=T.CustomBlending;
  change.blendSrc=change.blendDst=T.ZeroFactor;
  r.render(scene,camera);
  await read("zero");
  change.blendSrc=T.ConstantColorFactor;
  material.blendColor.setRGB(.2,.4,.6);
  material.blendAlpha=.8;
  r.render(scene,camera);
  await read("constant");
  mrt.setBlendMode("mask",new T.BlendMode(T.NoBlending));
  r.render(scene,camera);
  await read("off");
  material.dispose();
  geometry.dispose();
  return finish();
}

export async function plain(T,backend) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const target=new T.WebGLRenderTarget(8,8,{count:2}),result={};
  r.setRenderTarget(target);
  r.setClearColor(0xff00ff,1);
  async function read(tag) {
    r.setRenderTarget(null);
    const bytes=[];
    for (const i of [0,1]) {
      const rgba=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,0,0,1,1,i) :
        await r.readRenderTargetPixelsAsync(target,0,0,1,1,new Uint8Array(4),0,i);
      bytes.push(...rgba.slice(0,4));
    }
    result[tag]=bytes;
    r.setRenderTarget(target);
  }
  r.clear();
  await read("explicit");
  r.setClearColor(0x00ffff,1);
  r.render(new T.Scene(),new T.PerspectiveCamera());
  await read("automatic");
  r.setRenderTarget(null);
  target.dispose();
  r.dispose();
  return result;
}
