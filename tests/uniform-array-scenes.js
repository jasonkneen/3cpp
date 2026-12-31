export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const scalars=S.uniformArray([.2,.8]);
  const vectors=S.uniformArray([new T.Vector2(.4,.6),new T.Vector2(.2,.4)]);
  const colors=S.uniformArray([new T.Color(.2,.6,.8),new T.Color(.4,.8,.2)]);
  const ints=S.uniformArray([-1,-3],"int"),uints=S.uniformArray([2,1],"uint");
  const small=S.uniformArray([new T.Matrix2().set(.2,.4,.6,.8),new T.Matrix2().set(.8,.6,.4,.2)]);
  const large=S.uniformArray([new T.Matrix3().set(.4,.2,0,.6,.4,0,.8,.6,1),
    new T.Matrix3().set(.8,.2,0,.6,.4,0,.4,.6,1)]);
  const idx=S.uniform(0,"int");
  const samples=[
    S.vec3(scalars.element(idx),vectors.element(idx)),
    colors.element(idx),
    S.vec3(S.float(ints.element(idx)).mul(-.2),S.float(uints.element(idx)).mul(.2),.6),
    S.vec3(small.element(idx).mul(S.vec2(1,0)),.2),
    large.element(idx).mul(S.vec3(1,0,0)),
  ];
  let node=samples.at(-1);
  for (let j=samples.length-2;j>=0;j--) node=S.uv().x.lessThan((j+1)/5).select(samples[j],node);
  const material=new T.MeshBasicNodeMaterial({fragmentNode:S.vec4(node,1)});
  const scene=new T.Scene().add(new T.Mesh(new T.PlaneGeometry(2,2),material));
  const result={};
  function draw(tag) {
    r.render(scene,camera);
    const data=grab(r,16);
    ["scalar","color","ints","small","large"].forEach((name,i)=>{
      const k=4*(16*8+1+i*3);
      result[name+tag]=data.slice(k,k+3);
    });
  }
  draw("");
  idx.value=1;
  draw("Next");
  scalars.array[1]=.6;
  vectors.array[1].x=.8;
  colors.array[1].setRGB(.8,.6,.2);
  ints.array[1]=-2;
  small.array[1].set(.6,.2,.4,.8);
  large.array[1].elements[2]=.8;
  draw("Edit");
  r.dispose();
  return result;
}

export async function kernel(T,backend) {
  const S=T.TSL,r=new T[backend]();
  await r.init();
  const input=S.uniformArray([3,17,0xffffffff,0x80000000],"uint");
  const weights=S.uniformArray([new T.Vector2(1,2),new T.Vector2(3,4)]);
  const out=new T.StorageBufferAttribute(4,1,Uint32Array),dst=S.storage(out,"uint",4);
  const k=S.Fn(()=>{
    const i=S.instanceIndex;
    dst.element(i).assign(input.element(i).add(S.uint(weights.element(i.mod(2)).y)));
  })().compute(4);
  async function run() {
    await r.computeAsync(k);
    return Array.from(new Uint32Array(await r.getArrayBufferAsync(out)));
  }
  const first=await run();
  input.array[1]=4;
  weights.array[0].y=7;
  const edit=await run();
  r.dispose();
  return {first,edit};
}
