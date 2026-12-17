import { drawFloats } from "./materials.js";
import createEngine from "../dist/engine.mjs";
import { makeRenderer } from "./renderer.js";
export * from "./core.js";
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
  const uniform = wasm._malloc(drawFloats * 4);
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
    compile(id, vs, fs) {
      const a = wasm.stringToNewUTF8(vs),
        b = wasm.stringToNewUTF8(fs);
      try {
        if (!wasm._compileProgram(id, a, b))
          throw Error("3cpp shader compilation failed");
      } finally {
        wasm._free(a);
        wasm._free(b);
      }
    },
    draw(program, i, t, d, state, mode, first, n) {
      wasm.HEAPU8.set(new Uint8Array(d.buffer), uniform);
      wasm._draw(program, i, t, uniform, state, mode, first, n);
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
export * from "./constants.js";
export * from "./spatial.js";
export * from "./animation.js";
export * from "./objects.js";
export * from "./resources.js";
export { OrbitControls } from "./orbit.js";
export { GLTFLoader } from "./gltf.js";
