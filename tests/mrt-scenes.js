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
  return finish();
}

export async function scissor(T,backend) {
  const {mrt,r,target,read,finish}=await setup(T,backend);
  r.setClearColor(0xff0000,1);
  mrt.setClearColor("mask",0x00ff00).setClearColor("motion",0x0000ff,.6);
  r.clear();
  target.scissor.set(0,0,8,16);
  target.scissorTest=true;
  r.setRenderTarget(target);
  mrt.setClearColor("output",0x0000ff,.8).setClearColor("mask",0xff0000,.4).setClearColor("motion",0x00ff00);
  r.clear();
  r.clear(false,true,false);
  await read("inside",4);
  await read("outside",12);
  return finish();
}
