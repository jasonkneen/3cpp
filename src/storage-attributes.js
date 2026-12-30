import { BufferAttribute, InstancedBufferAttribute } from "./geometry.js";

function values(count, size, Type) {
  if (count === undefined) return;
  if (!Number.isSafeInteger(size) || size < 1)
    throw RangeError("A storage element must have a positive itemSize");
  const array = ArrayBuffer.isView(count) ? count : new Type(count * size);
  if (array.length % size)
    throw RangeError("Storage data must contain whole elements");
  return array;
}

export class StorageBufferAttribute extends BufferAttribute {
  isStorageBufferAttribute = true;
  constructor(count, itemSize, Type = Float32Array) {
    super(values(count, itemSize, Type), itemSize);
  }
}
export class StorageInstancedBufferAttribute extends InstancedBufferAttribute {
  isStorageInstancedBufferAttribute = true;
  constructor(count, itemSize, Type = Float32Array) {
    super(values(count, itemSize, Type), itemSize);
  }
}
export class IndirectStorageBufferAttribute extends StorageBufferAttribute {
  isIndirectStorageBufferAttribute = true;
  constructor(count, itemSize = 1) {
    super(count, itemSize, Uint32Array);
  }
}
