import { BufferAttribute } from "./core.js";
import { native, wasm } from "./native.js";

// Google's decoder (cpp/draco.hpp): native apps link it straight into their
// own engine module, so dracoOpen etc. are just more calls on `wasm`
// (wasm.name is set for every native build, unset only in the real
// browser). The browser instead gets its own separate, standalone module
// (cpp/draco-web.cpp, built by tools/wasm.sh), fetched only once a file
// actually uses Draco -- linking it into the page's own engine module would
// cost every page, since that module starts synchronously inside its script.
function nativeBackend() {
  return {
    malloc: (n) => native.allocate(n),
    free: (p) => wasm._free(p),
    buffer: () => wasm.HEAPU8.buffer,
    open: (p, n) => wasm._dracoOpen(p, n),
    faceCount: () => wasm._dracoFaceCount(),
    attribute: (id, size, p) => wasm._dracoAttribute(id, size, p),
    indices: (p) => wasm._dracoIndices(p),
    close: () => wasm._dracoClose(),
  };
}
async function webBackend() {
  // Real-world pages call setDecoderPath() with a CDN copy of three's own
  // decoder (or three's DRACO_GLTF_CONFIG, an object naming its .js/.wasm
  // URLs) - neither applies here, since the decoder is already built and
  // shipped as part of this engine's own dist/, so the path is ignored.
  const url = new URL("./draco_decoder_gltf.wasm", import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw Error("Draco decoder HTTP " + response.status);
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
    // Recent standalone Emscripten builds notify the host after a grow.
    // buffer() below always reads the current memory instead of caching it.
    { env: { emscripten_notify_memory_growth() {} } },
  );
  const e = instance.exports;
  e._initialize();
  return {
    malloc: e.malloc,
    free: e.free,
    buffer: () => e.memory.buffer,
    open: e.dracoOpen,
    faceCount: e.dracoFaceCount,
    attribute: e.dracoAttribute,
    indices: e.dracoIndices,
    close: e.dracoClose,
  };
}

function allocate(d, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 0x7fffffff)
    throw RangeError("Invalid Draco buffer length " + bytes);
  const ptr = d.malloc(bytes);
  if (!ptr) throw RangeError("Out of memory decoding Draco mesh");
  return ptr;
}

// Real projects pass this to setDecoderPath(DRACO_GLTF_CONFIG). It's a
// placeholder here - the decoder is already bundled, so any path given is
// ignored either way - kept only so that import doesn't fail.
export const DRACO_GLTF_CONFIG = { js: "", wasm: "" };

export class DRACOLoader {
  setDecoderPath(path) {
    this.path = path; // kept for API compatibility; never read
    return this;
  }
  async backend() {
    // Native apps link Draco straight into their own engine module, so it
    // shows up right on `wasm`; a real browser (and this test harness's
    // Node build of the same WebGL engine) never has it there and needs
    // the separate module fetched instead.
    if (wasm._dracoOpen) return nativeBackend();
    if (!this.pending) {
      const pending = webBackend();
      this.pending = pending;
      // A failed request should not poison every later asset in the scene.
      pending.catch(() => { if (this.pending === pending) this.pending = null; });
    }
    return this.pending;
  }
  dispose() {
    this.pending = null;
    return this;
  }
  async decodePrimitive(data, extension, primitive, accessors) {
    const d = await this.backend(),
      bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data),
      inPtr = allocate(d, bytes.byteLength);
    let count;
    try {
      new Uint8Array(d.buffer(), inPtr, bytes.byteLength).set(bytes);
      count = d.open(inPtr, bytes.byteLength);
    } finally {
      d.free(inPtr);
    }
    if (!count) throw Error("Failed to decode Draco mesh");
    try {
      // Edgebreaker can split vertices at seams, weld duplicates and
      // remove unreferenced points or degenerate faces. Accessors describe
      // the source in some exports. Size every decoded stream from Draco.
      const decoded = Object.create(null);
      for (const [key, id] of Object.entries(extension.attributes)) {
        const spec = accessors[primitive.attributes[key]];
        const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[spec?.type];
        if (!Number.isInteger(id) || id < 0 || id > 0xffffffff || !Number.isInteger(size))
          throw Error("Invalid Draco attribute " + key);
        const out = new Float32Array(count * size),
          outPtr = allocate(d, out.byteLength);
        try {
          if (!d.attribute(id, size, outPtr))
            throw Error("Invalid Draco attribute " + key);
          out.set(new Float32Array(d.buffer(), outPtr, out.length));
        } finally {
          d.free(outPtr);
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
      const indexCount = 3 * d.faceCount();
      const index = new Uint32Array(indexCount),
        indexPtr = allocate(d, index.byteLength);
      try {
        if (!d.indices(indexPtr)) throw Error("Invalid Draco mesh");
        index.set(new Uint32Array(d.buffer(), indexPtr, index.length));
      } finally {
        d.free(indexPtr);
      }
      decoded.index = new BufferAttribute(index, 1);
      return decoded;
    } finally {
      d.close();
    }
  }
}
