// Kept independent of the scene graph so decoding can run on a worker.
// The driver is either a compiled standalone module or the native bindings.
export function createDracoDecoder(module, native) {
  let d=native;
  if (!d) {
    const instance=new WebAssembly.Instance(module,{
      env:{emscripten_notify_memory_growth() {}},
      // The legacy point decoder attempts to print a diagnostic on invalid
      // input. There are no file descriptors in this host. Report WASI EBADF.
      wasi_snapshot_preview1:{fd_write(){return 8;},fd_seek(){return 8;},fd_close(){return 8;}},
    });
    d=instance.exports;
    d._initialize();
    if (!d.dracoReadAttribute)
      throw Error("Draco decoder out of date. Rebuild and deploy draco_decoder_gltf.wasm with 3cpp.js");
  }
  const heap=()=>d.memory.buffer;
  const arrays=[Int8Array,Uint8Array,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array];
  function allocate(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes<=0 || bytes>0x7fffffff)
      throw RangeError("Invalid Draco buffer length "+bytes);
    const ptr=d.malloc(bytes);
    if (!ptr) throw RangeError("Out of memory decoding Draco geometry");
    return ptr;
  }
  function read(Type,length,fill,label) {
    const ptr=allocate(length*Type.BYTES_PER_ELEMENT);
    try {
      if (!fill(ptr)) throw Error("Invalid Draco "+label);
      // A grow can replace the WASM heap during either allocation or decode.
      return new Type(heap(),ptr,length).slice();
    } finally {
      d.free(ptr);
    }
  }
  return function decode(bytes,fields) {
    let count;
    const ptr=allocate(bytes.byteLength);
    try {
      new Uint8Array(heap(),ptr,bytes.byteLength).set(bytes);
      count=d.dracoOpen(ptr,bytes.byteLength);
    } finally {
      d.free(ptr);
    }
    if (!count) throw Error("Failed to decode Draco mesh or point cloud");
    try {
      const attributes=[];
      // Edgebreaker can split seams, weld duplicates, or drop degenerate
      // faces. Size every stream from the decode, never the source counts.
      for (const field of fields) {
        const id=field.named ? d.dracoNamedAttribute(field.id) : field.id;
        if (field.named && id===-1) continue;
        const itemSize=d.dracoAttributeSize(id);
        const Type=arrays[field.type-5120];
        if (!Type || !itemSize || itemSize>127)
          throw Error("Invalid Draco attribute "+field.key);
        const data=read(Type,count*itemSize,
          p=>d.dracoReadAttribute(id,itemSize,field.type,p),"attribute "+field.key);
        attributes.push({key:field.key,array:data,itemSize});
      }
      const indices=3*d.dracoFaceCount();
      const index=indices ? read(Uint32Array,indices,p=>d.dracoIndices(p),"mesh indices") : null;
      return {attributes,index};
    } finally {
      d.dracoClose();
    }
  };
}
