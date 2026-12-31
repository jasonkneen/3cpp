function stream(T,matrices) {
  const data=new T.InstancedBufferAttribute(new Float32Array(16*matrices.length),16);
  matrices.forEach((m,i)=>m.toArray(data.array,i*16));
  return data;
}
async function setup(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(64,64);
  const scene=new T.Scene(),view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=3;
  scene.background=new T.Color(0);
  const S=T.TSL, result={};
  function frame(name,samples=[8,16,24,32,40,48,56]) {
    r.inspector?.nodeFrame.update();
    r.render(scene,view);
    const bytes=grab(r,64);
    result[name]=samples.flatMap(x=>bytes.slice(4*(32*64+x),4*(32*64+x)+3));
  }
  return {S,r,scene,frame,result};
}
export async function manual(T,backend,grab) {
  const {S,r,scene,frame,result}=await setup(T,backend,grab);
  const source=new T.PlaneGeometry(.38,.6);
  const g=new T.InstancedBufferGeometry().copy(source);
  g.instanceCount=2;
  const matrices=stream(T,[new T.Matrix4().makeTranslation(-.5,0,0),
    new T.Matrix4().makeScale(1.8,.6,1).setPosition(.5,0,0)]);
  const colors=new T.InstancedBufferAttribute(new Float32Array([1,.25,.5,0,.5,1]),3);
  const mat=new T.MeshBasicNodeMaterial(),mesh=new T.Mesh(g,mat);
  mesh.frustumCulled=false;
  scene.add(mesh);
  mat.positionNode=S.Fn(()=>{
    S.instance(matrices,colors);
    return S.positionLocal;
  })();
  mat.fragmentNode=S.vec4(S.instanceColor,1);
  frame("manual");
  new T.Matrix4().makeTranslation(-.25,0,0).toArray(matrices.array);
  matrices.needsUpdate=true;
  colors.setXYZ(1,.75,.5,.125);
  colors.needsUpdate=true;
  frame("edited");
  mat.fragmentNode=S.vec4(S.positionLocal.x.mul(.5).add(.5),S.positionGeometry.x.add(.5),S.normalLocal.z,1);
  mat.needsUpdate=true;
  frame("coordinates",[24,48]);
  mat.dispose();
  g.dispose();
  source.dispose();
  r.dispose();
  return result;
}

export async function copies(T,backend,grab) {
  const {S,r,scene,frame,result}=await setup(T,backend,grab);
  const g=new T.PlaneGeometry(.32,.6);
  const m=new T.MeshBasicNodeMaterial();
  const mesh=new T.InstancedMesh(g,m,2);
  mesh.frustumCulled=false;
  mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(-.25,0,0));
  mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(.25,0,0));
  mesh.instanceMatrix.needsUpdate=true;
  scene.add(mesh);
  m.fragmentNode=S.vec4(S.positionLocal.x.mul(.5).add(.5),S.positionGeometry.x.add(.5),S.normalLocal.z,1);
  frame("automatic",[24,40]);
  m.positionNode=S.Fn(()=>{
    S.instancedMesh(mesh);
    return S.positionLocal;
  })();
  m.needsUpdate=true;
  frame("explicit");
  scene.remove(mesh);
  mesh.dispose();
  const batched=new T.BatchedMesh(3,16,24,m);
  const gi=batched.addGeometry(g);
  const a=batched.addInstance(gi),b=batched.addInstance(gi);
  batched.setMatrixAt(a,new T.Matrix4().makeTranslation(-.25,0,0));
  batched.setMatrixAt(b,new T.Matrix4().makeTranslation(.25,0,0));
  scene.add(batched);
  m.positionNode=S.Fn(()=>{
    S.batch(batched);
    return S.positionLocal;
  })();
  m.needsUpdate=true;
  frame("batch");
  batched.dispose();
  g.dispose();
  m.dispose();
  r.dispose();
  return result;
}
