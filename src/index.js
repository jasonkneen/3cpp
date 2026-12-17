import createEngine from "../dist/engine.mjs";
import { makeRenderer } from "./renderer.js";
export * from "three-core/src/Three.Core.js";
const wasm = await createEngine();
function web(canvas, opts) {
  const key = "!3cpp",
    ptr = wasm.stringToNewUTF8(key);
  wasm.specialHTMLTargets[key] = canvas;
  const id = wasm._create(
    ptr,
    !!opts.antialias,
    !!opts.alpha,
    !!opts.preserveDrawingBuffer,
  );
  delete wasm.specialHTMLTargets[key];
  wasm._free(ptr);
  if (!id) throw Error("3cpp needs a WebGL 2 context");
  const uniform = wasm._malloc(304);
  function copy(a) {
    const p = wasm._malloc(a.byteLength);
    wasm.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p);
    return p;
  }
  return {
    name: "WebAssembly / WebGL 2",
    begin(w, h, r, g, b, a) {
      wasm._activate(id);
      wasm._begin(w, h, r, g, b, a);
    },
    upload(i, v, ix) {
      const va = copy(v),
        ib = copy(ix);
      wasm._upload(i, va, v.length / 11, ib, ix.length);
      wasm._free(va);
      wasm._free(ib);
    },
    texture(i, w, h, data, srgb) {
      const p = copy(data);
      wasm._texture(i, w, h, p, srgb);
      wasm._free(p);
    },
    draw(i, t, d, state, mode, first, n) {
      wasm.HEAPU8.set(new Uint8Array(d.buffer), uniform);
      wasm._draw(i, t, uniform, state, mode, first, n);
    },
    end() {},
    release(i, texture) {
      wasm._activate(id);
      wasm._release(i, texture);
    },
    dispose() {
      wasm._free(uniform);
      wasm._destroy(id);
    },
  };
}
export const WebGLRenderer = makeRenderer(web);
export { ShaderChunk } from "three-core/src/renderers/shaders/ShaderChunk.js";
