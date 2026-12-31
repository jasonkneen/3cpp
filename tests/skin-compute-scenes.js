export async function measure(T,backend) {
  const S=T.TSL,r=new T[backend]();
  await r.init();
  const scene=new T.Scene(),g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute([0,1,0,1,0,0,1,1,.25],3));
  g.setAttribute("skinIndex",new T.Uint16BufferAttribute([0,1,0,0,1,0,0,0,0,1,0,0],4));
  g.setAttribute("skinWeight",new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,.25,.75,0,0],4));
  const mesh=new T.SkinnedMesh(g,new T.MeshBasicNodeMaterial());
  const root=new T.Bone(),joint=new T.Bone();
  root.add(joint);
  mesh.add(root);
  scene.add(mesh);
  joint.position.x=.5;
  scene.updateMatrixWorld(true);
  const rig=new T.Skeleton([root,joint]);
  mesh.bind(rig);
  const out=S.attributeArray(4,"vec4"),out2=S.attributeArray(3,"vec4");
  const i=S.instanceIndex;
  const first=S.Fn(()=>{
    const p=S.computeSkinning(mesh);
    out.element(i).assign(S.vec4(p,1));
  })().compute(3,[8]);
  const second=S.Fn(()=>{
    const p=S.vec3(0).toVar();
    const q=S.computeSkinning(mesh,p);
    out2.element(i).assign(S.vec4(q.add(p).mul(.5),1));
  })().compute(3,[8]);
  async function run(kernel=first,data=out) {
    scene.updateMatrixWorld(true);
    r.inspector?.nodeFrame.update();
    r.compute(kernel);
    return Array.from(new Float32Array(await r.getArrayBufferAsync(data.value)),v=>Math.round(v*16)||0);
  }
  const result={bind:await run()};
  root.position.y=.25;
  joint.position.x=1;
  result.translated=await run();
  joint.rotation.z=Math.PI/2;
  result.rotated=await run();
  result.assigned=await run(second,out2);
  result.host=[+out.value.array.every(x=>x===0)];
  for (const v of [first,second,out.value,out2.value,g,mesh.material,rig,r]) v.dispose?.();
  return result;
}
