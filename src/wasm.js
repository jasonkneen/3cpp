// The engine as a browser runs it, compiled to WebAssembly.
import createEngine from "../dist/engine.mjs";
// Filled in by the time this returns. Its promise is of no use: waiting for it
// would delay every script that imports this one past the page's "load" event.
export const wasm = {};
createEngine(wasm);
export function open(canvas, opts) {
  const key = "!3cpp",
    ptr = wasm.stringToNewUTF8(key);
  wasm.specialHTMLTargets[key] = canvas;
  const id = wasm._create(
    ptr,
    !!opts.antialias,
    !!opts.alpha,
    !!opts.preserveDrawingBuffer,
    !!opts.stencil,
  );
  delete wasm.specialHTMLTargets[key];
  wasm._free(ptr);
  if (!id) throw Error("3cpp needs a WebGL 2 context");
  return {
    id,
    alpha: canvas.getContext("webgl2").getContextAttributes().alpha,
    adopt(texture) {
      const name = wasm.GL.getNewId(wasm.GL.textures);
      wasm.GL.textures[name] = texture;
      return name;
    },
  };
}
