// The C++ engine and typed views of its memory, which move when it grows.
import createEngine from "../dist/engine.mjs";
export const wasm = await createEngine();
let views = {};
export function heap() {
  const { buffer } = wasm.HEAPU8;
  if (views.buffer !== buffer)
    views = {
      buffer,
      u32: new Uint32Array(buffer),
      f32: new Float32Array(buffer),
      f64: new Float64Array(buffer),
    };
  return views;
}
// Copies an array into the engine. The caller frees it.
export function copy(a) {
  const p = wasm._malloc(a.byteLength);
  wasm.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p);
  return p;
}
// A buffer that is kept between calls and grows as needed.
export function scratch() {
  let at = 0,
    size = 0;
  return {
    reserve(bytes) {
      if (bytes > size) {
        wasm._free(at);
        size = Math.max(256, bytes * 2);
        at = wasm._malloc(size);
      }
      return at;
    },
    put(a, length = a.length) {
      const p = this.reserve(length * a.BYTES_PER_ELEMENT);
      wasm.HEAPU8.set(
        new Uint8Array(a.buffer, a.byteOffset, length * a.BYTES_PER_ELEMENT),
        p,
      );
      return p;
    },
    free() {
      wasm._free(at);
      at = size = 0;
    },
  };
}
const items = scratch(),
  order = scratch(),
  view = scratch(),
  world = scratch();
// Scene work that WebGL and WebGPU both hand to the engine. Metal has the
// same functions, built from the same source.
export const scene = {
  arrange(depth, list, count, eye, out) {
    const p = order.reserve(count * 16);
    wasm._arrangeItems(
      depth,
      items.put(list, count * 24),
      count,
      view.put(eye),
      p,
    );
    const { f64 } = heap();
    out.set(f64.subarray(p >> 3, (p >> 3) + count * 2));
  },
  replace(depth, item, matrix) {
    const p = world.reserve(128);
    heap().f64.set(matrix, p >> 3);
    wasm._replaceItem(depth, item, p);
  },
  placeCopy(depth, item, matrix) {
    const p = world.reserve(128);
    heap().f64.set(matrix, p >> 3);
    wasm._placeItemCopy(depth, item, p);
  },
  sort(keys, count) {
    const p = order.put(keys, count * 4);
    wasm._sortQueue(p, count);
    keys.set(heap().f64.subarray(p >> 3, (p >> 3) + count * 4));
  },
};
