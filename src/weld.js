import { BufferAttribute } from "./geometry.js";
export function mergeWith(wasm, g, tolerance) {
  const attrs = Object.entries(g.attributes);
  const n = g.attributes.position.count;
  const stride = attrs.reduce((total, [, a]) => total + a.itemSize, 0);
  const count = g.index?.count ?? n;
  const multiplier = 10 ** Math.log10(1 / tolerance);
  const bias = tolerance * 0.5 * multiplier;
  const bytes = 4 * (stride * n + count + n);
  if (!Number.isSafeInteger(bytes) || bytes > 0x7fffffff)
    throw RangeError("Invalid weld buffer");
  const ptr = wasm._malloc(bytes);
  try {
    const keys = new Int32Array(wasm.HEAPU8.buffer, ptr, n * stride);
    const indexPtr = ptr + keys.byteLength;
    const sourcePtr = indexPtr + 4 * count;
    const indices = new Uint32Array(wasm.HEAPU8.buffer, indexPtr, count);
    for (let j = 0; j < count; j++) indices[j] = g.index ? g.index.getX(j) : j;
    const getters = ["getX", "getY", "getZ", "getW"];
    const get = (a, i, c) =>
      a.getComponent ? a.getComponent(i, c) : a[getters[c]](i);
    let offset = 0;
    for (const [, a] of attrs) {
      if (a.count !== n) throw RangeError("Inconsistent attribute count");
      for (let i = 0; i < n; i++)
        for (let k = 0; k < a.itemSize; k++)
          keys[i * stride + offset + k] = get(a, i, k) * multiplier + bias;
      offset += a.itemSize;
    }
    const total = wasm._weld(ptr, stride, n, indexPtr, count, sourcePtr);
    if (total < 0) throw RangeError("Invalid weld index");
    const sources = new Uint32Array(wasm.HEAPU8.buffer, sourcePtr, total);
    const result = g.clone();
    for (const [name, a] of attrs) {
      const values = new (a.array ?? a.data.array).constructor(
        total * a.itemSize,
      );
      for (let i = 0; i < total; i++)
        for (let k = 0; k < a.itemSize; k++)
          values[i * a.itemSize + k] = get(a, sources[i], k);
      result.setAttribute(
        name,
        new BufferAttribute(values, a.itemSize, a.normalized),
      );
    }
    const Index = total > 65535 ? Uint32Array : Uint16Array;
    return result.setIndex(
      new BufferAttribute(
        new Index(new Uint32Array(wasm.HEAPU8.buffer, indexPtr, count)),
        1,
      ),
    );
  } finally {
    wasm._free(ptr);
  }
}
