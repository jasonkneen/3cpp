import { values } from "./engine.js";

// One GPU allocation per BufferAttribute per device. A shader location is
// just a binding in a mesh's current vertex layout, never the data owner.
export function attributeStreams(wasm, copy, activate) {
  const byAttribute = new WeakMap();
  const stats = { buffers:0, uploads:0, bytes:0 };
  let serial = 0;

  function drop(record) {
    if (!record.id) return;
    const a = record.ref.deref();
    if (a) {
      byAttribute.delete(a);
      (a.data ?? a).removeEventListener?.("dispose",record.dispose);
    }
    lost.unregister(record);
    for (const owners of record.owners) owners.delete(record);
    record.owners.clear();
    activate();
    wasm._dropAttribute(record.id);
    record.id = 0;
    stats.buffers--;
  }
  // Replacing an attribute on a live geometry need not dispose the old one.
  const lost = new FinalizationRegistry(drop);

  function register(a) {
    const record = {id:++serial, ref:new WeakRef(a), owners:new Set(), generation:0};
    record.dispose = () => drop(record);
    (a.data ?? a).addEventListener?.("dispose",record.dispose);
    byAttribute.set(a,record);
    lost.register(a,record,record);
    stats.buffers++;
    return record;
  }

  function bind(list, mesh, slot, a, single, divisor) {
    const bound = list[slot];
    const width = a.itemSize, count = a.count;
    if (single) {
      if (!bound?.single) {
        if (!wasm._attribute(mesh,slot,width,0,count,0,0))
          throw Error("Invalid constant attribute slot " + slot);
        list[slot] = {single:true};
      }
      return;
    }
    const record = byAttribute.get(a) ?? register(a);
    const owners = list.streams ??= new Set();
    if (!owners.has(record)) {
      owners.add(record);
      record.owners.add(owners);
    }
    const version = a.data?.version ?? a.version;
    const dirty = record.version !== version || record.width !== width ||
      record.count !== count || record.divisor !== divisor;
    if (!dirty && bound?.record === record && bound.generation === record.generation) return;

    let ptr = 0;
    if (dirty) {
      const floats = a.array instanceof Float32Array && !a.data && a.array.length === width*count
        ? a.array : values(a,width,Float32Array);
      ptr = copy(floats);
    }
    try {
      if (!wasm._attribute(mesh,slot,width,ptr,count,divisor,record.id))
        throw Error("Invalid shader attribute slot " + slot);
    } finally {
      if (ptr) wasm._free(ptr);
    }
    if (dirty) {
      Object.assign(record,{version,width,count,divisor});
      record.generation++;
      stats.uploads++;
      stats.bytes += count*width*4;
    }
    list[slot] = {record,generation:record.generation};
    if (dirty) a.onUploadCallback?.();
  }

  function release(list) {
    const owners = list?.streams;
    if (!owners) return;
    for (const record of owners) {
      record.owners.delete(owners);
      if (!record.owners.size) drop(record);
    }
    owners.clear();
  }
  return {bind,release,stats};
}
