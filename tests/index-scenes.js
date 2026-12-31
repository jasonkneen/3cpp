async function setup(T,backend,grab) {
  const renderer=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await renderer.init?.();
  renderer.setSize(32,32);
  renderer.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=4;
  const material=new T.MeshBasicNodeMaterial();
  material.outputColorTransform=false;
  const scene=new T.Scene(), values={};
  const plane=new T.PlaneGeometry(.6,.7);
  function read(key) {
    renderer.render(scene,camera);
    const data=grab(renderer,32);
    const samples=[8,24].flatMap(x=>{
      const index=4*(16*32+x);
      return data.slice(index,index+3);
    });
    if (key) values[key]=samples;
    return samples;
  }
  function done() {
    plane.dispose(); material.dispose(); renderer.dispose();
    return values;
  }
  return {material,scene,plane,read,done,values};
}
export async function measure(T,backend,grab) {
  const S=T.TSL, {material,scene,plane,read,done,values}=await setup(T,backend,grab);
  const mesh=new T.InstancedMesh(plane,material,2);
  mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(-.5,0,0));
  mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(.5,0,0));
  mesh.setColorAt(0,new T.Color(.25,.5,1));
  mesh.setColorAt(1,new T.Color(1,.75,.5));
  mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
  scene.add(mesh);
  material.fragmentNode=S.vec4(S.instanceColor.rg,S.float(S.instanceIndex),1);
  read("color");
  mesh.setColorAt(0,new T.Color(.75,.25,.5));
  mesh.instanceColor.needsUpdate=true;
  read("recolor");
  // The object id is allocated by the renderer. Compare against the expected
  // permutation for each object's own id rather than equating unrelated ids.
  const sample=S.range(new T.Vector2(.1,.25),new T.Vector2(.9,.75));
  const second=S.range(.2,.95);
  material.fragmentNode=S.vec4(sample,second,1);
  material.needsUpdate=true;
  const expected=(i,salt,channel,min,max)=>{
    const seed=(Math.imul(mesh.id,0x9e3779b9)^salt)+4*i+channel;
    const state=(Math.imul(seed,747796405)+2891336453)>>>0;
    const p=Math.imul(state^(state>>>((state>>>28)+4)),277803737);
    return Math.round(255*(min+(max-min)*(((p>>>22)^p)>>>0)/4294967296));
  };
  const target=[0,1].flatMap(i=>[
    expected(i,0,0,.1,.9),expected(i,0,1,.25,.75),expected(i,0x85ebca6b,0,.2,.95)]);
  const measured=read();
  values.range=measured.map((value,i)=>Math.abs(value-target[i]));
  mesh.count=1;
  values.stable=read().slice(0,3).map((value,i)=>Math.abs(value-measured[i]));
  mesh.dispose();
  return done();
}

export async function batch(T,backend,grab) {
  const S=T.TSL, {material,scene,plane,read,done}=await setup(T,backend,grab);
  const b=new T.BatchedMesh(4,24,36,material);
  const a=b.addGeometry(plane), c=b.addGeometry(plane);
  const left=b.addInstance(a),right=b.addInstance(a);
  b.setMatrixAt(left,new T.Matrix4().makeTranslation(-.5,0,0));
  b.setMatrixAt(right,new T.Matrix4().makeTranslation(.5,0,0));
  b.setColorAt(left,new T.Vector4(.1,.2,.3,.25));
  b.setColorAt(right,new T.Vector4(.6,.7,.8,.75));
  scene.add(b);
  b.setCustomSort(items=>items.sort((a,b)=>b.index-a.index));
  material.fragmentNode=S.vec4(S.float(S.batchIndirectIndex),S.float(S.drawIndex),S.batchColor.a,1);
  read("reversed");
  b.setGeometryIdAt(right,c);
  read("split");
  b.setVisibleAt(right,false);
  read("hidden");
  b.setVisibleAt(right,true);
  b.setColorAt(left,new T.Vector4(1,.25,0,.5));
  b.setCustomSort(items=>items.sort((a,b)=>a.index-b.index));
  read("reordered");
  material.fragmentNode=S.vec4(S.batchColor.rgb,1);
  material.needsUpdate=true;
  read("colors");
  b.dispose();
  return done();
}
