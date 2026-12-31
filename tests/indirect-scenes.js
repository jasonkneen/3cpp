export async function measure(T) {
  const r=new T.WebGPURenderer();
  await r.init();
  const S=T.TSL,out={};
  // The CPU version intentionally always describes a dispatch of zero.
  const counts=new T.IndirectStorageBufferAttribute(3,1),n=S.uniform(3,"uint");
  const args=S.storage(counts,"uint",3);
  const data=new T.StorageBufferAttribute(14,1,Uint32Array);
  const values=S.storage(data,"uint",14);
  const configure=S.Fn(()=>{
    args.element(0).assign(n);
    args.element(1).assign(S.uint(2));
    args.element(2).assign(S.uint(1));
  })().compute(1,[1]);
  const body=S.Fn(()=>{
    const i=S.globalId.y.mul(S.numWorkgroups.x).mul(2).add(S.globalId.x);
    values.element(i).addAssign(i.add(S.uint(1)));
  })();
  const fill=S.compute(body,counts,[2,1,1]),dynamic=S.computeKernel(body,[2,1,1]);
  try {
    r.compute([configure,fill]);
    out.first=Array.from(new Uint32Array(await r.getArrayBufferAsync(data)));
    n.value=1;
    r.compute(configure);
    let rejected=0;
    for (const list of [[],[null],fill,[dynamic,fill]])
      try { r.compute(list,counts); } catch { rejected++; }
    out.rejected=[rejected];
    r.compute(dynamic,counts);
    out.second=Array.from(new Uint32Array(await r.getArrayBufferAsync(data)));
    n.value=0;
    r.compute([configure,fill]);
    out.zero=Array.from(new Uint32Array(await r.getArrayBufferAsync(data)));
    out.cpu=Array.from(counts.array);
    out.gpu=Array.from(new Uint32Array(await r.getArrayBufferAsync(counts)));
    return out;
  } finally {
    configure.dispose();fill.dispose();dynamic.dispose();counts.dispose();data.dispose();r.dispose();
  }
}

export async function validate(T) {
  const r=new T.WebGPURenderer();
  await r.init();
  const S=T.TSL,dest=S.attributeArray(12,"uint");
  const fill=S.Fn(()=>{dest.element(S.instanceIndex).assign(S.instanceIndex.add(1));})().computeKernel([2]);
  const counts=new T.IndirectStorageBufferAttribute(new Uint32Array([2,2,1]),1);
  const bad=new T.IndirectStorageBufferAttribute(2,1);
  let rejected=0;
  try {
    try { r.compute(fill,bad); } catch (e) { if (e instanceof RangeError) rejected++; }
    r.compute(fill,counts);
    const first=Array.from(new Uint32Array(await r.getArrayBufferAsync(dest.value)));
    return {first,rejected:[rejected]};
  } finally {
    fill.dispose();counts.dispose();bad.dispose();dest.value.dispose();r.dispose();
  }
}
