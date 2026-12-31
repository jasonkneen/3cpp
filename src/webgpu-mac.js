// On macOS, both public renderer classes drive the native Metal device.
// Linux and Windows use this build condition too, with GLES-only bindings.
import { open } from "#engine";
import { drive } from "./webgl.js";
import { native } from "./native.js";
import { computeBackend } from "./compute-backend.js";

export const nativeGPU=true;
export function connectGPU(canvas, opts) {
  const context = open(canvas,opts);
  if (!native.wasm._makeKernel) return drive(native,context,canvas);
  const backend = drive(native,{
    ...context, storageId:a => backend.storageId(a),
  },canvas);
  const {dispose} = backend;
  return Object.assign(backend,computeBackend(null,native,backend.activate),{
    isMetalBackend:true,
    dispose() {
      backend.disposeCompute();
      dispose();
    },
  });
}
