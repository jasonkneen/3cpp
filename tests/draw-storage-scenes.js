export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const geometry=new T.PlaneGeometry(.8,.8);
  const colors=S.attributeArray(4,"vec3"),order=S.attributeArray(4,"uint");
  const offset=S.uniform(0,"uint");
  const write=S.Fn(()=>{
    const i=S.instanceIndex;
    colors.element(i).assign(S.vec3(S.float(i).mul(.2),.6,.2));
    order.element(i).assign(S.uint(3).sub(i).add(offset).bitAnd(3));
  })().compute(4);
  const pick=S.uniform(0,"uint");
  const id=order.element(pick);
  const m=new T.MeshBasicNodeMaterial({
    positionNode:S.positionLocal.add(S.vec3(colors.element(id).x.sub(.3),0,0)),
    fragmentNode:S.vec4(colors.element(id),1),
  });
  const mesh=new T.Mesh(geometry,m),scene=new T.Scene().add(mesh);
  function draw() {
    r.render(scene,camera);
    const pix=grab(r,32);
    return [7,16,24].flatMap(x=>pix.slice((16*32+x)*4,(16*32+x)*4+3));
  }
  r.compute(write);
  const first=draw();
  offset.value=1;
  r.compute(write);
  const second=draw();
  pick.value=2;
  const third=draw();
  const host=[+colors.value.array.every(x=>x===0),+order.value.array.every(x=>x===0)];
  const Record=S.struct({tint:"vec3",strength:"float"},"PaletteEntry");
  const palette=S.attributeArray(3,Record);
  const fill=S.Fn(()=>{
    const t=S.float(S.instanceIndex).mul(.2);
    const item=palette.element(S.instanceIndex);
    item.get("tint").assign(S.vec3(.4,.8,t));
    item.get("strength").assign(.5);
  })().compute(3);
  r.compute(fill);
  const chosen=palette.element(pick);
  m.positionNode=null;
  m.fragmentNode=S.vec4(chosen.get("tint").mul(chosen.get("strength")),1);
  m.needsUpdate=true;
  const fields=draw();
  const buffer=S.attributeArray(4,"vec4");
  buffer.value.array.set([.2,.6,.8,1],8);
  buffer.value.needsUpdate=true;
  m.fragmentNode=buffer.element(pick);
  m.needsUpdate=true;
  const before=draw();
  buffer.value.array.set([.8,.4,.2,1],8);
  buffer.value.needsUpdate=true;
  const after=draw();
  fill.dispose();
  write.dispose();
  geometry.dispose();
  m.dispose();
  r.dispose();
  return {first,second,third,host,fields,before,after};
}
