export async function measure(T,backend) {
  const r=new T[backend](),S=T.TSL;
  await r.init();
  const out=new T.StorageBufferAttribute(4,4),pixels=S.storage(out,"vec4",4);
  const tex=new T.StorageTexture(4,4);
  tex.mipmapsAutoUpdate=false;
  const read=async(length=4)=>Array.from(new Float32Array(await r.getArrayBufferAsync(out)).slice(0,4*length),
    n=>Math.round(n*255));
  const store=(level,color)=>{
    const side=4>>level;
    const image=S.storageTexture(tex).toWriteOnly().setMipLevel(level);
    return S.Fn(()=>{ S.textureStore(image,S.globalId.xy,color); })().compute([side,side],[1,1]);
  };
  await r.computeAsync([
    store(0,S.vec4(.2,.4,.6,1)),
    store(1,S.vec4(.6,.4,.2,1)),
    store(2,S.vec4(.8,.2,.4,1)),
  ]);
  const fetch=S.Fn(()=>{
    const uv=S.uvec2(0);
    pixels.element(0).assign(S.textureLoad(tex,uv,0));
    pixels.element(1).assign(S.textureLoad(tex,uv,1));
    pixels.element(2).assign(S.textureLoad(tex,uv,2));
  })().compute(1);
  await r.computeAsync(fetch);
  const chain=await read(3);
  const at=S.storageTexture(tex).setMipLevel(1).toReadOnly();
  await r.computeAsync(S.Fn(()=>{pixels.element(0).assign(at.load(S.uvec2(1)));})().compute(1));
  const storageRead=await read(1);
  await r.computeAsync(store(1,S.vec4(1,0,1,1)));
  await r.computeAsync(fetch);
  const update=await read(3);
  tex.dispose();
  const single=new T.StorageTexture(2,2);
  single.format=T.RedFormat;
  single.type=T.FloatType;
  single.generateMipmaps=false;
  const rw=S.storageTexture(single).toReadWrite();
  const init=S.Fn(()=>{S.textureStore(single,S.globalId.xy,S.vec4(.2,0,0,1));})().compute([2,2],[1,1]);
  const step=S.Fn(()=>{
    const pos=S.globalId.xy;
    const value=rw.load(pos).add(.2);
    rw.store(pos,S.vec4(value,0,0,1));
  })().compute([2,2],[1,1]);
  const retrieve=S.Fn(()=>{
    const scalar=S.storageTexture(single).toReadOnly().load(S.uvec2(1,1));
    pixels.element(0).assign(S.vec4(scalar,.2,.8,1));
  })().compute(1);
  await r.computeAsync([init,step,step,retrieve]);
  const inPlace=await read(1);
  out.dispose();
  single.dispose();
  r.dispose();
  return {chain,storageRead,update,inPlace};
}

export async function layers(T,backend,grab,batched=false) {
  const r=new T[backend](),S=T.TSL;
  await r.init();
  const out=new T.StorageBufferAttribute(4,4),pixels=S.storage(out,"vec4",4);
  const read=async(length=4)=>Array.from(new Float32Array(await r.getArrayBufferAsync(out)).slice(0,4*length),
    n=>Math.round(n*255));
  const tex=new T.StorageArrayTexture(4,4,2);
  tex.mipmapsAutoUpdate=false;
  const invalid=[];
  if (batched) {
    const readonly=S.storageTexture(tex).toReadOnly();
    const writeonly=S.storageTexture(tex).toWriteOnly();
    for (const [action,expected] of [
      [()=>readonly.store(S.uvec2(0),S.vec4(1)),/read-only/],
      [()=>pixels.element(0).assign(writeonly.load(S.uvec2(0))),/write-only/],
      [()=>S.storageTexture(tex).setMipLevel(3).store(S.uvec2(0),S.vec4(0)),/mip level/],
    ]) {
      const k=S.Fn(()=>{action();})().compute(1);
      try { await r.compileComputeAsync(k);invalid.push(0); }
      catch (e) { invalid.push(+expected.test(e.message)); }
    }
  }
  const write=S.storageTexture(tex).setMipLevel(1);
  await r.computeAsync(S.Fn(()=>{
    const id=S.globalId;
    write.depth(id.z).store(id.xy,S.vec4(S.float(id.z),.4,.6,1));
  })().compute([2,2,2],[1,1,1]));
  const check=S.storageTexture(tex).setMipLevel(1).toReadOnly();
  await r.computeAsync(S.Fn(()=>{
    pixels.element(S.instanceIndex).assign(check.depth(S.instanceIndex).load(S.uvec2(1)));
  })().compute(2));
  const slices=await read(2);
  const volume=new T.Storage3DTexture(4,4,4);
  volume.mipmapsAutoUpdate=false;
  const depth=S.storageTexture3D(volume).setMipLevel(1);
  await r.computeAsync(S.Fn(()=>{
    depth.store(S.globalId,S.vec4(S.vec3(S.globalId),1));
  })().compute([2,2,2],[1,1,1]));
  const verify=S.storageTexture3D(volume).toReadOnly().setMipLevel(1);
  await r.computeAsync(S.Fn(()=>{
    pixels.element(0).assign(verify.load(S.uvec3(1,0,0)));
    pixels.element(1).assign(verify.load(S.uvec3(0,1,1)));
  })().compute(1));
  const voxels=await read(2);
  tex.dispose();
  volume.dispose();
  const auto=new T.StorageTexture(4,4);
  auto.generateMipmaps=auto.mipmapsAutoUpdate=true;
  const red=S.uniform(.2);
  const fill=S.Fn(()=>{
    S.textureStore(auto,S.globalId.xy,S.vec4(red,.8,.4,1));
  })().compute([4,4],[1,1]);
  const last=S.Fn(()=>{pixels.element(0).assign(S.textureLoad(auto,S.uvec2(0),2));})().compute(1);
  async function sample() {
    if (batched) await r.computeAsync([fill,last]);
    else {
      await r.computeAsync(fill);
      await r.computeAsync(last);
    }
  }
  await sample();
  const first=await read(1);
  red.value=.6;
  await sample();
  const refreshed=await read(1);
  out.dispose();
  auto.dispose();
  r.dispose();
  return batched ? {first,refreshed,invalid} : {slices,voxels,first,refreshed};
}

// An automatic mip read in a batch must see earlier writes in the batch.
// r187 schedules mip generation before submitting that batch's base level.
export async function batch(T,backend) {
  return layers(T,backend,null,true);
}
