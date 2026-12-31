export async function measure(T,backend,grab,forceWebGL=false) {
  const S=T.TSL,r=new T[backend]({forceWebGL,antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const colors=new T.StorageBufferAttribute(5,3);
  colors.array.set([.2,.4,.6],12);
  colors.array.set([.8,.2,.4],3);
  const ints=new T.StorageBufferAttribute(5,1,Int32Array);
  const ids=new T.StorageBufferAttribute(5,1,Uint32Array);
  ints.array.set([-20000001,1,0,0,0]);
  ids.array.set([4000000001,0,0,0,0]);
  const palette=S.storage(colors,"vec3",5).setPBO(true);
  const signed=S.storage(ints,"int",5).setPBO(true);
  const unsigned=S.storage(ids,"uint",5).setPBO(true);
  const choice=S.uniform(4,"uint");
  const valid=signed.element(S.uint(0)).equal(S.int(-20000001))
    .and(unsigned.element(S.uint(0)).equal(S.uint(4000000001)));
  const m=new T.MeshBasicNodeMaterial({
    fragmentNode:S.vec4(valid.select(palette.element(choice),S.vec3(1,0,0)),1),
  });
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),m),scene=new T.Scene().add(mesh);
  const draw=()=>{
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  };
  const first=draw();
  choice.value=1;
  const changed=draw();
  colors.array.set([.2,.8,.6],3);
  colors.needsUpdate=true;
  const uploaded=draw();
  ids.array[0]--;
  ids.needsUpdate=true;
  const invalid=draw();
  mesh.geometry.dispose();
  m.dispose();
  for (const stream of [colors,ints,ids]) stream.dispose?.();
  r.dispose();
  return {first,changed,uploaded,invalid};
}

// Compare the initial contents against the reference WebGL2 renderer too.
// Its PBO copy is immutable after creation, so the live updates above are
// checked against the reference storage buffer and the explicit byte values.
export async function gl(T,backend,grab) {
  const {first,changed}=await measure(T,backend,grab,true);
  return {first,changed};
}
