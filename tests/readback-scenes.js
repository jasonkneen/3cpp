export async function measure(T,backend) {
  const r=new T[backend]();
  await r.init();
  const S=T.TSL;
  const data=S.attributeArray(8,"uint"),i=S.instanceIndex;
  const fill=S.Fn(()=>{ data.element(i).assign(i.mul(5).add(3)); })().compute(8,[8]);
  r.compute(fill);
  const result={};
  const target=new T.ReadbackBuffer(64);
  target.name="probe";
  let releases=0,disposed=0;
  target.addEventListener("release",()=>releases++);
  target.addEventListener("dispose",()=>disposed++);
  const words=()=>Array.from(new Uint32Array(target.buffer));
  const counts=()=>[r.info.memory.readbackBuffers,r.info.memory.readbackBuffersSize];
  result.initial=counts();
  const value=await r.getArrayBufferAsync(data.value,target);
  result.full=words();
  result.mapped=[+(value===target),+target._mapped,...counts()];
  let rejected=0;
  try { await r.getArrayBufferAsync(data.value,target); } catch { rejected++; }
  try { await r.getArrayBufferAsync(data.value,null,2,8); } catch { rejected++; }
  result.rejected=[rejected];
  target.release();
  result.released=[+(target.buffer===null),+target._mapped,releases,...counts()];
  await r.getArrayBufferAsync(data.value,target,4,12);
  result.range=words();
  target.release();
  const plain=new Uint32Array([0,0,0,0,123]);
  const dest=await r.getArrayBufferAsync(data.value,plain.buffer,16,16);
  result.plain=[+(dest===plain.buffer),...plain];
  await r.getArrayBufferAsync(data.value,target,20);
  result.tail=words();
  target.dispose();
  result.disposed=[+(target.buffer===null),+target._mapped,disposed,...counts()];
  for (const res of [fill,data.value,r]) res.dispose?.();
  return result;
}

export async function compact(T,backend) {
  const r=new T[backend]();
  await r.init();
  const S=T.TSL,i=S.instanceIndex;
  const values=S.attributeArray(4097,"uvec3");
  const fill=S.Fn(()=>{
    const j=i.mul(3);
    values.element(i).assign(S.uvec3(j,j.add(1),j.add(2)));
  })().compute(4097,[64]);
  r.compute(fill);
  const attribute=values.value;
  const target=new T.ReadbackBuffer(32);
  const result={};
  const read=(offset,count,dest=target)=>r.getArrayBufferAsync(attribute,dest,offset*4,count*4);
  let errors=0;
  try { await read(0,9); } catch { errors++; }
  try { await read(12290,2); } catch { errors++; }
  result.errors=[errors,+target._mapped];
  await read(2,8);
  result.split=Array.from(new Uint32Array(target.buffer));
  target.release();
  const [last,first,middle]=await Promise.all([read(12283,8),read(0,3,null),read(678,2500,null)]);
  result.concurrent=[...new Uint32Array(last.buffer),...new Uint32Array(first),
    +new Uint32Array(middle).every((v,index)=>v===678+index)];
  target.release();
  await read(0,0);
  result.empty=[target.buffer.byteLength,+target._mapped];
  target.release();
  await read(1,1);
  result.reused=Array.from(new Uint32Array(target.buffer));
  fill.dispose();
  attribute.dispose();
  r.dispose();
  result.cleanup=[+target._mapped,+(target.buffer===null),r.info.memory.readbackBuffers];
  target.dispose();
  return result;
}

export async function updateRanges(T,backend) {
  const S=T.TSL,r=new T[backend]();
  await r.init();
  const records=S.attributeArray(5,"vec3");
  const words=S.attributeArray(5,"uint");
  const a=records.value,b=words.value;
  const k=S.Fn(()=>{
    const i=S.instanceIndex;
    records.element(i).assign(S.vec3(1,2,3).add(S.float(i).mul(3)));
    words.element(i).assign(i.add(S.uint(100)));
  })().compute(5);
  r.compute(k);
  // The CPU mirror contains zeros everywhere except the changed words.
  a.array.set([42,43],2);
  a.array.set([98,99],11);
  a.addUpdateRange(12,1);
  a.addUpdateRange(2,2);
  a.addUpdateRange(11,2);
  a.needsUpdate=true;
  b.array.set([202,203],2);
  b.addUpdateRange(2,2);
  b.needsUpdate=true;
  const vectors=Array.from(new Float32Array(await r.getArrayBufferAsync(a)));
  const scalars=Array.from(new Uint32Array(await r.getArrayBufferAsync(b)));
  const cleared=[a.updateRanges.length,b.updateRanges.length];
  r.compute(k);
  a.array[0]=66;
  a.addUpdateRange(0,1);
  a.addUpdateRange(14,2);
  a.needsUpdate=true;
  let rejected=0;
  try { await r.getArrayBufferAsync(a); }
  catch (err) { if (err instanceof RangeError) rejected++;else throw err; }
  a.clearUpdateRanges();
  a.array[14]=77;
  a.addUpdateRange(14,1);
  const retry=Array.from(new Float32Array(await r.getArrayBufferAsync(a)));
  k.dispose();a.dispose();b.dispose();r.dispose();
  return {vectors,scalars,cleared,rejected:[rejected],retry};
}
