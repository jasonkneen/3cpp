// The engine as the Mac app runs it, built in. It has the shape of the browser's
// module, so everything that calls the engine works with either.
export const wasm = globalThis.__metal;
wasm.name ??= "Metal";
// Text comes back from the app as text already.
wasm.UTF8ToString ??= (text) => text;
export const open = (canvas, opts) => ({
  id: wasm._create(
    !!opts.antialias,
    !!opts.alpha,
    !!opts.preserveDrawingBuffer,
    !!opts.stencil,
  ),
  alpha: !!opts.alpha,
});
