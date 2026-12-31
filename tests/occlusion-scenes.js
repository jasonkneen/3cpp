async function run(T,backend,samples,forceWebGL) {
  const r=new T[backend]({forceWebGL,antialias:!!samples,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const target=new T.WebGLRenderTarget(32,32,{samples});
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,8);
  camera.position.z=4;
  const plane=new T.PlaneGeometry(1,1);
  const red=new T.MeshBasicMaterial({color:0xff0000});
  const green=new T.MeshBasicMaterial({color:0x00ff00});
  function add(x,z,scale,mat,order) {
    const mesh=new T.Mesh(plane,mat);
    mesh.scale.setScalar(scale);
    mesh.position.set(x,0,z);
    mesh.renderOrder=order;
    mesh.occlusionTest=true;
    scene.add(mesh);
    return mesh;
  }
  const wall=add(-.5,1,1,red,-1), hidden=add(-.5,0,.25,green,1);
  const visible=add(.5,0,.25,green,2),partial=add(0,0,.25,green,3);
  const result={}, state=()=>[wall,hidden,visible,partial].map(o=>+r.isOccluded(o));
  r.setRenderTarget(target);
  result.initial=state();
  async function draw(name,view=camera) {
    r.render(scene,view);
    // A read on the same queue guarantees completion on native test hosts,
    // which only tick the animation loop once. Browser queries are async.
    const bytes=r.isWebGPURenderer ?
      await r.readRenderTargetPixelsAsync(target,8,16,1,1) :
      await r.readRenderTargetPixelsAsync(target,8,16,1,1,new Uint8Array(4));
    result[name+"Pixel"]=Array.from(bytes.slice(0,3));
    if (r.backend.resolveOccludedAsync) await r.backend.resolveOccludedAsync();
    else await r._visibility.resolve();
    result[name]=state();
  }
  await draw("left");
  wall.position.x=.5;
  await draw("right");
  wall.visible=false;
  await draw("removed");
  wall.visible=true;
  wall.position.x=-.5;
  hidden.material=new T.MeshBasicMaterial({color:0x00ff00,depthTest:false});
  await draw("untested");
  hidden.material.dispose();
  hidden.material=green;
  // A second camera owns independent results, even on the same attachment.
  const second=camera.clone();
  second.position.x=.02;
  wall.position.x=.5;
  await draw("second",second);
  // The first triangle passes the depth test, the second one fails it.
  // A last-query-wins implementation would classify the entire mesh hidden.
  const pair=visible.geometry=plane.clone();
  pair.clearGroups();
  pair.addGroup(0,3,0);
  pair.addGroup(3,3,1);
  const front=new T.MeshBasicMaterial({color:0x00ff00,depthTest:false});
  visible.material=[front,green];
  await draw("grouped");
  front.dispose();
  pair.dispose();
  hidden.occlusionTest=visible.occlusionTest=false;
  result.disabled=state();
  r.setRenderTarget(null);
  target.dispose(); plane.dispose(); green.dispose(); red.dispose(); r.dispose();
  return result;
}
export const measure=(T,backend)=>run(T,backend,0,false);
export const msaa=(T,backend)=>run(T,backend,4,false);
export const fallback=(T,backend)=>run(T,backend,0,true);
