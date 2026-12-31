import { createDracoDecoder } from "./draco-runtime.js";

// One WebAssembly instance per worker, initialized from the same compiled
// module. Transfer the output arrays back without cloning geometry data.
let decode;
self.onmessage=event=>{
  const {module,bytes,fields}=event.data;
  try {
    decode ??= createDracoDecoder(module);
    const model=decode(bytes,fields);
    const buffers=model.attributes.map(a=>a.array.buffer);
    if (model.index) buffers.push(model.index.buffer);
    self.postMessage({model},buffers);
  } catch (error) {
    self.postMessage({error:String(error.message || error)});
  }
};
