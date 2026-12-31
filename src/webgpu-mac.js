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
  let closed=false;
  return Object.assign(backend,computeBackend(null,native,backend.activate),{
    isMetalBackend:true,
    startTimestamp(kind,index) { backend.activate(); native.wasm._startTimestamp(kind,index); },
    stopTimestamp(kind) { backend.activate(); native.wasm._stopTimestamp(kind); },
    async readTimestamps(kind,count) {
      const result=new Float64Array(count);
      while (!closed) {
        backend.activate();
        if (native.run("readTimestamps",[kind,count,result],1)) return result;
        await new Promise(done=>setTimeout(done,1));
      }
      return null;
    },
    dispose() {
      closed=true;
      backend.disposeCompute();
      dispose();
    },
  });
}
