export const measure=(T,backend)=>opacity(T,backend,false);
export const nodes=(T,backend)=>opacity(T,backend,true);

async function opacity(T,backend,nodes) {
  const r=new T[backend]({alpha:true});
  await r.init?.();
  const S=T.TSL;
  const target=new T.WebGLRenderTarget(16,16);
  const scene=new T.Scene(),view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=2;
  const Material=nodes ? T.MeshBasicNodeMaterial : T.MeshBasicMaterial;
  const material=new Material({color:0xff0000,opacity:.25});
  const plane=new T.PlaneGeometry(2,2);
  scene.add(new T.Mesh(plane,material));
  r.setClearColor(0,0);
  const data={};
  async function sample(key) {
    material.needsUpdate=true;
    r.setRenderTarget(target);
    r.render(scene,view);
    r.setRenderTarget(null);
    const p=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,6,6,1,1) :
      await r.readRenderTargetPixelsAsync(target,6,6,1,1,new Uint8Array(4));
    data[key]=Array.from(p.slice(0,4));
  }
  await sample("opaque");
  material.alphaTest=.5;
  await sample("discard");
  material.alphaTest=.25;
  await sample("edge");
  material.alphaTest=0;
  material.transparent=true;
  await sample("transparent");
  material.transparent=false;
  material.blending=T.NoBlending;
  await sample("unblended");
  material.blending=T.NormalBlending;
  if (nodes) {
    material.opacityNode=S.float(.5);
    await sample("opacityNode");
    material.alphaTestNode=S.float(.55);
    await sample("cut");
    material.alphaTestNode=null;
    material.outputNode=S.vec4(0,1,0,.75);
    await sample("output");
    material.outputNode=null;
    material.fragmentNode=S.vec4(0,0,1,.5);
    await sample("fragment");
  }
  plane.dispose();material.dispose();target.dispose();r.dispose();
  return data;
}
