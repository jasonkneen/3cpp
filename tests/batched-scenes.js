// The WebGL and WebGPU renderers default to different canvas alpha modes.
// Compare all backends on opaque canvases, then check WebGPU defaults separately.
export const measure=(T,backend,grab)=>render(T,backend,grab,{alpha:false});
export const defaultAlpha=(T,backend,grab)=>render(T,backend,grab,{});
async function render(T,backend,grab,options) {
  const r = new T[backend]({preserveDrawingBuffer:true,...options});
  await r.init?.();
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const size = 64, result = {};
  r.setSize(size,size);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 4;
  const material = new T.MeshBasicMaterial({side:T.DoubleSide});
  const batch = new T.BatchedMesh(4096,64,96,material);
  const scene = new T.Scene().add(batch);
  const a = batch.addGeometry(new T.PlaneGeometry(.9,1.6),8,12);
  const b = batch.addGeometry(new T.PlaneGeometry(.7,.7),8,12);
  const left = batch.addInstance(a), right = batch.addInstance(a);
  const red = new T.Color(0xff0000), green = new T.Color(0x00ff00);
  const move = (id,x,z=0) => batch.setMatrixAt(id,new T.Matrix4().makeTranslation(x,0,z));
  move(left,-.5);
  move(right,.5);
  batch.setColorAt(left,red);
  batch.setColorAt(right,green);
  function read(key,calls,triangles) {
    r.render(scene,camera);
    const b = grab(r,size);
    result[key] = [16,48].flatMap(x=>{
      const i = (size*32+x)*4;
      return b.slice(i,i+3);
    });
    if (r.backend?.copies) {
      const stats = r.info.render;
      if (stats.calls!==calls || stats.triangles!==triangles)
        throw Error(key+" got "+stats.calls+" draws and "+stats.triangles+" triangles, expected "+calls+" and "+triangles);
    }
  }
  read("colors",1,4);
  batch.setVisibleAt(left,false);
  read("hidden",1,2);
  batch.setVisibleAt(left,true);
  batch.setGeometryIdAt(right,b);
  read("twoRanges",2,4);
  batch.setGeometryAt(b,new T.PlaneGeometry(.1,.1));
  batch.setMatrixAt(right,new T.Matrix4().makeTranslation(.8,0,0));
  read("replacement",2,4);
  batch.setGeometryIdAt(right,a);
  batch.deleteGeometry(b);
  batch.optimize();
  move(right,10);
  read("culled",1,2);
  batch.perObjectFrustumCulled = false;
  read("unculled",1,4);
  batch.perObjectFrustumCulled = true;
  batch.setMatrixAt(right,new T.Matrix4().makeScale(-1,1,1).setPosition(.5,0,0));
  read("mirrored",2,4);
  move(right,1.5);
  batch.position.x = -2;
  read("parent",1,2);
  batch.position.x = 0;
  move(right,.5);
  batch.setCustomSort((items,c)=>{
    if (c!==camera || items.length!==2 || items[0].start!==0 || items[0].count!==6 ||
        items[0].z!==4) throw Error("Invalid custom sort inputs");
    items.reverse();
  });
  read("custom",1,4);
  batch.setCustomSort(null);
  material.transparent = true;
  material.opacity = .5;
  material.depthWrite = false;
  material.needsUpdate = true;
  move(right,-.5,1);
  // Each side is still a single instanced submission. A single-sided plane
  // should produce the same pixels when the back-face pass is disabled.
  read("transparent",2,8);
  material.forceSinglePass=true;
  read("singlePass",1,4);
  material.forceSinglePass=false;
  material.transparent = false;
  material.opacity = 1;
  material.depthWrite = true;
  material.needsUpdate = true;
  batch.deleteInstance(left);
  batch.deleteInstance(right);
  // One packed draw, 4096 different transforms and two colours. Frame two
  // should reuse both instance buffers if nothing has moved.
  const matrix = new T.Matrix4();
  for (let row=0; row<64; row++) for (let col=0; col<64; col++) {
    const id = batch.addInstance(a);
    matrix.makeScale(2/(64*.9),2/(64*1.6),1);
    matrix.setPosition((col+.5)/32-1,(row+.5)/32-1,0);
    batch.setMatrixAt(id,matrix);
    batch.setColorAt(id,col<32 ? red : green);
  }
  if (batch.children.length!==0) throw Error("Unexpected scene graph children");
  read("many",1,8192);
  const version = batch._draws?.[0]?.instanceMatrix.version;
  read("repeat",1,8192);
  if (batch._draws?.[0]?.instanceMatrix.version!==version) throw Error("Redundant instance upload");
  batch.dispose();
  if (r.backend?.copies && r.info.memory.geometries) throw Error("Batch geometry leaked");
  return result;
}
