// Each channel tests both the depth comparison and stencil reference before
// writing a color. A failed clear cannot pass by returning the background.
async function setup(T,backend,samples=0) {
  const r=new T[backend]({stencil:true,alpha:false});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  r.setClearColor(0,1);
  r.autoClear=false;
  const target=new T.WebGLRenderTarget(16,16,{stencilBuffer:true,samples});
  const scene=new T.Scene(),view=new T.OrthographicCamera(-1,1,1,-1,0,8);
  view.position.z=4;
  const geometry=new T.PlaneGeometry(2,2);
  const mat=new T.MeshBasicMaterial({color:0xff0000,stencilWrite:true,
    stencilFunc:T.EqualStencilFunc,stencilWriteMask:0,depthWrite:false,depthFunc:T.LessDepth});
  scene.add(new T.Mesh(geometry,mat));
  r.setRenderTarget(target);
  const values={};
  function draw(stencil,color=0xff0000,greater=false) {
    mat.depthFunc=greater ? T.GreaterDepth : T.LessDepth;
    mat.stencilRef=stencil;
    mat.color.setHex(color);
    mat.needsUpdate=true;
    r.render(scene,view);
  }
  async function read(key) {
    r.setRenderTarget(null);
    values[key]=[];
    for (const x of [3,12]) {
      const p=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,x,8,1,1) :
        await r.readRenderTargetPixelsAsync(target,x,8,1,1,new Uint8Array(4));
      values[key].push(...p.slice(0,3));
    }
    r.setRenderTarget(target);
  }
  function finish() {
    r.setRenderTarget(null);
    target.dispose();mat.dispose();geometry.dispose();r.dispose();
    return values;
  }
  return {r,draw,read,finish,target,values};
}
export async function measure(T,backend) {
  const {r,draw,read,finish,values}=await setup(T,backend);
  values.defaults=[r.getClearDepth(),r.getClearStencil()];
  r.setClearDepth(.75);r.setClearStencil(193);
  r.clear();
  draw(193);
  await read("complete");
  r.setClearDepth(.25);
  r.clearDepth();
  draw(193,0x0000ff,true);
  await read("depth");
  r.setClearStencil(29);
  r.clearStencil();
  draw(29,0x00ff00,true);
  await read("stencil");
  r.autoClear=true;
  r.setClearDepth(.875);r.setClearStencil(247);
  draw(247);
  await read("automatic");
  values.changed=[r.getClearDepth()*8,r.getClearStencil()];
  return finish();
}

async function parts(T,backend,samples) {
  const {r,draw,read,finish,target,values}=await setup(T,backend,samples);
  function scissor(enabled) {
    target.scissor.set(0,0,8,16);
    target.scissorTest=enabled;
    r.setRenderTarget(target);
  }
  r.setClearDepth(.25);r.setClearStencil(64);
  r.clear();
  scissor(true);
  r.setClearDepth(.75);r.setClearStencil(201);
  r.clear(false,true,true);
  scissor(false);
  draw(201);
  draw(64,0x00ff00,true);
  await read("split");
  scissor(true);
  r.setClearDepth(0);
  r.clearDepth();
  scissor(false);
  draw(201,0x0000ff,true);
  await read("depth");
  scissor(true);
  r.setClearStencil(255);
  r.clearStencil();
  scissor(false);
  draw(255,0xff00ff,true);
  await read("stencil");
  const state=T.RendererUtils.resetRendererState(r);
  values.reset=[r.getClearDepth(),r.getClearStencil()];
  T.RendererUtils.restoreRendererState(r,state);
  values.restore=[r.getClearDepth(),r.getClearStencil()];
  return finish();
}
export const scissored=(T,backend)=>parts(T,backend,0);
export const msaa=(T,backend)=>parts(T,backend,4);
