import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {r,scene,view,mesh,finish}=await setup(T,backend,grab);
  const result={};
  const base=r.drawingPipeline;
  result.standard=[+(base instanceof T.StandardDrawingPipeline),+(base.renderer===r)];
  const make=color=>new T.MeshBasicMaterial({color,transparent:true,depthWrite:false,depthTest:false});
  const red=make(0xff0000),green=make(0x00ff00),blue=make(0x0000ff);
  mesh.material=red;
  const a=new T.Group(),b=new T.Group();
  const other=new T.Mesh(mesh.geometry,green);
  a.add(mesh);
  b.add(other);
  scene.add(a,b);
  a.renderOrder=9;
  b.renderOrder=4;
  mesh.renderOrder=-10;
  other.renderOrder=5;
  function draw(name) {
    r.render(scene,view);
    result[name]=grab(r,32).slice(2112,2115);
  }
  draw("parent");
  const c=new T.Group();
  c.add(mesh);
  a.add(c);
  draw("nested");
  a.renderOrder=b.renderOrder=mesh.renderOrder=other.renderOrder=0;
  const shifted=mesh.geometry.clone().translate(0,0,1);
  mesh.geometry=shifted;
  mesh.position.z=-.25;
  draw("bounds");
  const log=[];
  class Custom extends T.StandardDrawingPipeline {
    async prepareAsync(s,v) { log.push(+(s===scene && v===view)); }
    begin(camera,ctx) {
      super.begin(camera,ctx);
      log.push(2);
    }
    beginRenderList(list) {
      super.beginRenderList(list);
      log.push(3);
    }
    project(o,...args) {
      if (o===scene) log.push(4);
      super.project(o,...args);
    }
    isCulled(o,camera) {
      if (o===other) return true;
      return super.isCulled(o,camera);
    }
    pushRenderItem(list,o,g,m,order,z,group,clip) {
      if (o===mesh && m===red && g===shifted && group===null && Number.isFinite(z)) log.push(5);
      super.pushRenderItem(list,o,g,blue,order,z,group,clip);
    }
    finishRenderList(list) {
      super.finishRenderList(list);
      if (list.transparent.length===1 && list.opaque.length===0 && list.lightsArray.length===1)
        log.push(6);
    }
  }
  const custom=new Custom();
  r.drawingPipeline=custom;
  scene.add(new T.AmbientLight());
  const offscreen=new T.Mesh(other.geometry,green);
  offscreen.position.x=10;
  scene.add(offscreen);
  await r.compileAsync(scene,view);
  result.prepared=[+(log[0]===1),+(custom.renderer===r),+(log.at(-1)===6)];
  log.length=0;
  draw("custom");
  result.calls=log.slice();
  r.drawingPipeline=base;
  draw("restored");
  red.dispose(); green.dispose(); blue.dispose();
  shifted.dispose();
  finish();
  return result;
}
