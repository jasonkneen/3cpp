// Calls into a build of the C++ engine, and typed views of its memory, which move
// when it grows.
import { wasm } from "#engine";
import { engine } from "./engine.js";
export { wasm };
export function reach(wasm) {
  let views = {};
  function heap() {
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
  function allocate(bytes) {
    const p = wasm._malloc(bytes);
    if (!p) throw new RangeError("3cpp is out of memory");
    return p;
  }
  // Copies an array into the engine. The caller frees it.
  function copy(a) {
    const p = allocate(a.byteLength);
    wasm.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p);
    return p;
  }
  // Calls the engine with arrays copied in. The last `outs` of them are results,
  // copied back out instead.
  function run(name, args, outs = 0) {
    const first = args.length - outs,
      held = [],
      results = [];
    try {
      const given = args.map((a, i) => {
        if (!ArrayBuffer.isView(a)) return a ?? 0;
        const p = i < first ? copy(a) : allocate(a.byteLength);
        held.push(p);
        if (i >= first) results.push([a, p]);
        return p;
      });
      const result = wasm["_" + name](...given);
      for (const [a, p] of results)
        new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(
          wasm.HEAPU8.subarray(p, p + a.byteLength),
        );
      return result;
    } finally {
      for (const p of held) wasm._free(p);
    }
  }
  // A buffer that is kept between calls and grows as needed.
  function scratch() {
    let at = 0,
      size = 0;
    return {
      reserve(bytes) {
        if (bytes > size) {
          this.free();
          at = allocate(Math.max(256, bytes * 2));
          size = Math.max(256, bytes * 2);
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
  // Scene work that every backend hands to the engine.
  const scene = {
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
  return { wasm, heap, allocate, copy, run, scratch, scene };
}
export const native = reach(wasm);
const calls = {
  batchOrder: ["orderInstances", 1],
  bounds: ["measure", 1],
  skinBounds: ["measureSkin", 1],
  normals: ["findNormals", 1],
  transform: ["movePoints", 2],
  palette: ["findPalette", 1],
  pack: ["packPlanes", 2],
  reach: ["rayReach"],
  strike: ["rayStrike"],
  struck: ["rayStruck", 1],
  keepClip: ["clipKeep"],
  sampleClip: ["clipSample", 1],
  dropClip: ["clipDrop"],
  makeShape: ["shapeMake", 1],
  edges: ["shapeEdges"],
  takeShape: ["shapeTake", 5],
};
for (const [key, [name, outs]] of Object.entries(calls))
  engine[key] = (...args) => native.run(name, args, outs);
