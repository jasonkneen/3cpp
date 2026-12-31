export const measure=T=>attributes(T,false);
export const gl=T=>attributes(T,true);

async function attributes(T,forceWebGL) {
  const r=new T.WebGPURenderer({forceWebGL});
  await r.init();
  const b=r.backend, out={};
  try {
    const vertex=new T.Float32BufferAttribute([1,2,3,4,5,6],3);
    b.createAttribute(vertex);
    const initial=b.get(vertex);
    b.createAttribute(vertex);
    out.handle=[+(initial===b.get(vertex)),+!!(initial.buffer ?? initial.bufferGPU)];
    const read=b.getArrayBufferAsync(vertex,null,4,12);
    vertex.array.fill(55);
    vertex.addUpdateRange(2,2);
    vertex.needsUpdate=true;
    b.updateAttribute(vertex);
    out.snapshot=[...new Float32Array(await read)];
    out.vertex=[...new Float32Array(await b.getArrayBufferAsync(vertex)),vertex.updateRanges.length];
    const rb=new T.ReadbackBuffer(16);
    const mapped=await b.getArrayBufferAsync(vertex,rb,8,16);
    out.readback=[+(rb===mapped),...new Float32Array(rb.buffer)];
    rb.release();
    out.readback.push(+(rb.buffer===null));
    rb.dispose();
    const index=new T.Uint16BufferAttribute([0,1,2,1,2,3],1);
    b.createIndexAttribute(index);
    index.array.set([9,8,7,6]);
    index.addUpdateRange(2,2);
    index.needsUpdate=true;
    b.updateAttribute(index);
    out.index=[...new Uint16Array(await b.getArrayBufferAsync(index))];
    const inter=new T.InterleavedBuffer(new Float32Array([1,2,3,4,5,6,7,8]),4);
    const x=new T.InterleavedBufferAttribute(inter,3,0);
    const y=new T.InterleavedBufferAttribute(inter,1,3);
    b.createAttribute(x);
    b.createAttribute(y);
    inter.array[3]=73;
    inter.addUpdateRange(3,1);
    y.needsUpdate=true;
    b.updateAttribute(y);
    out.inter=[+(b.getBufferAttribute(y)===inter),...new Float32Array(await b.getArrayBufferAsync(x))];
    const storage=new T.StorageBufferAttribute(new Uint32Array([31,32,33,34]),1);
    b.createStorageAttribute(storage);
    storage.array[1]=81;
    storage.needsUpdate=true;
    b.updateAttribute(storage);
    out.storage=[...new Uint32Array(await b.getArrayBufferAsync(storage))];
    const uniform={isUniformBuffer:true,visibility:3,buffer:new Float32Array([1,2,3,4]),byteLength:16,
      name:"color",updateRanges:[],clearUpdateRanges() { this.updateRanges.length=0; }};
    b.createUniformBuffer(uniform);
    b.updateBinding(uniform);
    const info=b.get(uniform);
    out.uniform=[+!!(info.buffer ?? info.bufferGPU)];
    b.destroyUniformBuffer(uniform);
    for (const a of [vertex,index,x,storage]) b.destroyAttribute(a);
    out.destroyed=[vertex,index,inter,storage,uniform].map(a=>+b.has(a));
    return out;
  } finally { r.dispose(); }
}

export const extra=T=>edits(T,false);
export const extraGL=T=>edits(T,true);
async function edits(T,forceWebGL) {
  const r=new T.WebGPURenderer({forceWebGL});
  await r.init();
  const b=r.backend, out={};
  try {
    const a=new T.Uint16BufferAttribute([11,12,13,14],1);
    b.createIndexAttribute(a);
    a.array.fill(44);
    a.addUpdateRange(1,1);
    a.addUpdateRange(2,1);
    a.needsUpdate=true;
    b.updateAttribute(a);
    out.narrow=[...new Uint16Array(await b.getArrayBufferAsync(a))];
    a.dispose();
    out.release=[+b.has(a)];
    const uniform={isUniformBuffer:true,visibility:3,buffer:new Float32Array([1,2,3,4]),byteLength:16,
      name:"color",updateRanges:[],clearUpdateRanges() { this.updateRanges.length=0; }};
    b.createUniformBuffer(uniform);
    b.updateBinding(uniform);
    uniform.buffer.fill(77);
    uniform.updateRanges.push({start:1,count:2});
    b.updateBinding(uniform);
    out.uniform=[...new Float32Array(await b.getArrayBufferAsync(uniform)),uniform.updateRanges.length];
    b.destroyUniformBuffer(uniform);
    if (forceWebGL) {
      out.status=[b.gl.getError()];
    } else {
      const a=new T.IndirectStorageBufferAttribute(new Uint32Array([33,1,1]),1);
      b.createIndirectStorageAttribute(a);
      out.indirect=[...new Uint32Array(await b.getArrayBufferAsync(a))];
      b.destroyAttribute(a);
      const colors=new T.Uint8BufferAttribute([10,20,30,40,50,60],3,true);
      b.createAttribute(colors);
      colors.array.fill(9);
      colors.addUpdateRange(2,2);
      b.updateAttribute(colors);
      out.padded=[...new Uint8Array(await b.getArrayBufferAsync(colors)),colors.array.length];
      b.destroyAttribute(colors);
    }
    return out;
  } finally { r.dispose(); }
}
