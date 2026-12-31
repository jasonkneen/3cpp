// Run the standalone TSL bundle against a separate renderer bundle in the
// browser. Native uses the very same graph in the embedded JavaScriptCore VM.
const entry="/3cpp-tsl-graph.js";
export async function measure(T,backend,grab) {
  const S=globalThis.__metal ? T.TSL : await import(entry);
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init();
  if (r.backend.isWebGPUBackend && !r.hasFeature("subgroups")) {
    r.dispose();
    return {unsupported:true};
  }
  const count=140, stride=9;
  const output=S.attributeArray((count+1)*stride,"uvec4");
  output.value.array.fill(0xdeadbeef);
  const kernel=S.Fn(()=>{
    const id=S.instanceIndex, lane=S.invocationSubgroupIndex;
    const put=(i,...v)=>output.element(id.mul(stride).add(i)).assign(S.uvec4(...v));
    const bit=lane.equal(0).select(S.uint(2),S.uint(1)), n=lane.add(1);
    put(0,S.workgroupId.x,S.subgroupIndex,lane,S.subgroupSize);
    put(1,S.subgroupAdd(n),S.subgroupMin(n),S.subgroupMax(n),S.subgroupMul(bit));
    put(2,S.subgroupInclusiveAdd(n),S.subgroupExclusiveAdd(n),
      S.subgroupInclusiveMul(bit),S.subgroupExclusiveMul(bit));
    put(3,S.subgroupAnd(n),S.subgroupOr(n),S.subgroupXor(n),S.uint(S.subgroupElect()));
    put(4,S.uint(S.subgroupAll(n.greaterThan(0))),S.uint(S.subgroupAny(lane.equal(1))),
      S.subgroupBroadcastFirst(n),S.subgroupBroadcast(n,2));
    put(5,S.subgroupShuffle(n,lane.bitXor(2)),S.subgroupShuffleXor(n,1),
      S.subgroupShuffleUp(n,1),S.subgroupShuffleDown(n,1));
    put(6,S.quadSwapX(n),S.quadSwapY(n),S.quadSwapDiagonal(n),S.quadBroadcast(n,1));
    put(7,S.subgroupBallot(lane.bitAnd(1).equal(0)));
    put(8,S.subgroupAdd(S.uvec2(n,1)),S.uint(S.subgroupMax(S.float(n))),S.uint(S.subgroupMin(S.int(n))));
  })().compute(count,[128]);
  r.compute(kernel);
  const data=new Uint32Array(await r.getArrayBufferAsync(output.value));
  const result={size:data[3],count,wrong:[],groups:0,guard:data[count*stride*4]};
  const groups=new Map();
  for (let i=0;i<count;i++) {
    const row=data.subarray(i*stride*4,(i+1)*stride*4), key=row[0]+"-"+row[1];
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  result.groups=groups.size;
  for (const [key,rows] of groups) {
    const mask=[0,0,0,0];
    let sum=0, and=0xffffffff, or=0, xor=0;
    rows.sort((a,b)=>a[2]-b[2]);
    for (const row of rows) {
      const l=row[2], v=l+1;
      sum+=v; and&=v; or|=v; xor^=v;
      if (!(l%2)) mask[l>>>5]|=1<<(l%32);
    }
    let running=0;
    for (let j=0;j<rows.length;j++) {
      const row=rows[j], lane=row[2], n=lane+1, quad=lane&~3;
      const expected=[
        row[0],row[1],j,result.size,
        sum,1,rows.length,2,running+n,running,2,j ? 2 : 1,
        and,or,xor,j ? 0 : 1,1,1,1,3,
        (lane^2)+1,(lane^1)+1,j ? n-1 : null,j<rows.length-1 ? n+1 : null,
        (lane^1)+1,(lane^2)+1,(lane^3)+1,quad+2,
        ...mask,sum,rows.length,rows.length,1,
      ];
      running+=n;
      for (let offset=0;offset<expected.length;offset++) {
        const v=expected[offset];
        if (v!=null && row[offset]!==v>>>0 && result.wrong.length<12)
          result.wrong.push([key,j,offset,row[offset],v]);
      }
    }
  }
  r.dispose();
  return result;
}

export async function pixels(T,backend,grab) {
  const S=T.TSL, r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init();
  if (r.backend.isWebGPUBackend && !r.hasFeature("subgroups")) {
    r.dispose();
    return {unsupported:true};
  }
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const m=new T.MeshBasicNodeMaterial();
  m.outputColorTransform=false;
  const lane=S.invocationSubgroupIndex;
  const x=S.screenCoordinate.x.floor();
  const delta=S.quadSwapX(x).sub(x).abs();
  const valid=S.subgroupMax(lane).lessThan(S.subgroupSize);
  const index=S.subgroupBroadcastFirst(lane).lessThanEqual(lane);
  m.fragmentNode=S.vec4(delta,S.float(valid),S.float(index),1);
  const quad=new T.QuadMesh(m);
  quad.render(r);
  const data=grab(r,32), result={};
  for (const [name,x,y] of [["left",4,16],["center",15,15],["right",25,5]]) {
    const i=4*(y*32+x);
    result[name]=data.slice(i,i+3);
  }
  quad.dispose();m.dispose();r.dispose();
  return result;
}
