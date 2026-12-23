import { BufferAttribute } from "./core.js";
import { native, wasm } from "./native.js";

// Google's decoder, compiled from source straight into the engine (see
// cpp/draco.hpp): one mesh open between dracoOpen and dracoClose at a time.
export class DRACOLoader {
  setDecoderPath() {
    return this;
  }
  dispose() {
    return this;
  }
  async decodePrimitive(data, extension, primitive, accessors) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      inPtr = native.allocate(bytes.byteLength);
    wasm.HEAPU8.set(bytes, inPtr);
    let count;
    try {
      count = wasm._dracoOpen(inPtr, bytes.byteLength);
    } finally {
      wasm._free(inPtr);
    }
    if (!count) throw Error("Failed to decode Draco mesh");
    try {
      const decoded = {};
      for (const [key, id] of Object.entries(extension.attributes)) {
        const spec = accessors[primitive.attributes[key]];
        if (spec.count !== count) throw Error("Invalid Draco attribute " + key);
        const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[spec.type],
          out = new Float32Array(count * size),
          outPtr = native.allocate(out.byteLength);
        try {
          if (!wasm._dracoAttribute(id, size, outPtr))
            throw Error("Invalid Draco attribute " + key);
          out.set(new Float32Array(wasm.HEAPU8.buffer, outPtr, out.length));
        } finally {
          wasm._free(outPtr);
        }
        if (spec.normalized) {
          const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[
            spec.componentType
          ];
          if (!max) throw Error("Invalid normalized Draco component");
          for (let i = 0; i < out.length; i++)
            out[i] = Math.max(-1, out[i] / max);
        }
        decoded[key] = new BufferAttribute(out, size);
      }
      const indexCount = 3 * wasm._dracoFaceCount();
      if (
        primitive.indices != null &&
        indexCount !== accessors[primitive.indices].count
      )
        throw Error("Invalid Draco index count");
      const index = new Uint32Array(indexCount),
        indexPtr = native.allocate(index.byteLength);
      try {
        if (!wasm._dracoIndices(indexPtr))
          throw Error("Invalid Draco mesh");
        index.set(new Uint32Array(wasm.HEAPU8.buffer, indexPtr, index.length));
      } finally {
        wasm._free(indexPtr);
      }
      decoded.index = new BufferAttribute(index, 1);
      return decoded;
    } finally {
      wasm._dracoClose();
    }
  }
}
