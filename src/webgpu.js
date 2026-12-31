// Starts the C++ engine's WebGPU build, cpp/webgpu.cpp, on a canvas. WebGPU can
// only be opened asynchronously, so the backend is empty until init().
import createEngine from "../dist/webgpu.mjs";
import { reach } from "./native.js";
import { drive } from "./webgl.js";
import { computeBackend } from "./compute-backend.js";

let loading;
const reads = new Map();
// The engine, with the translator it calls for its shaders: naga, which turns
// GLSL into WGSL and has memory of its own.
async function load() {
  const [wasm, naga] = await Promise.all([
    createEngine(),
    WebAssembly.instantiateStreaming(
      fetch(new URL("naga.wasm", import.meta.url)),
    ).then(({ instance }) => instance.exports),
  ]);
  wasm.shaderText = (bytes, stage) => {
    const length=bytes.byteLength;
    const from = naga.reserve(length);
    new Uint8Array(naga.memory.buffer, from, length).set(bytes);
    const ok = naga.translate(from, length, stage);
    naga.release(from, length);
    const text = new TextDecoder().decode(
      new Uint8Array(naga.memory.buffer, naga.output(), naga.output_length()),
    );
    if (!ok) throw Error("3cpp shader translation failed\n" + text);
    // GLSL allows derivatives inside branches; WGSL only warns once told to.
    return "diagnostic(off,derivative_uniformity);\n" + text;
  };
  wasm.translate = (source,length,stage) => wasm.stringToNewUTF8(
    wasm.shaderText(wasm.HEAPU8.subarray(source,source+length),stage),
  );
  wasm.haveRead = (ticket, pixels, size) => {
    reads.get(ticket)(wasm.HEAPU8.slice(pixels, pixels + size));
    reads.delete(ticket);
  };
  return reach(wasm);
}

export const nativeGPU=false;
export async function connectGPU(canvas,opts) {
  const adapter=opts.device ? null : (opts.adapter ?? await globalThis.navigator?.gpu?.requestAdapter({
    powerPreference:opts.powerPreference,
  }));
  if (!adapter && !opts.device) throw Error("3cpp needs a WebGPU adapter");
  const engine=await (loading ??= load().catch(error=>{loading=null;throw error;})),{wasm}=engine;
  const device=opts.device ?? await adapter.requestDevice({
    requiredFeatures:[...new Set([
      ...["float32-filterable","subgroups","clip-distances","texture-compression-bc",
          "texture-compression-etc2","texture-compression-astc","rg11b10ufloat-renderable",
          "timestamp-query","shader-f16","dual-source-blending","bgra8unorm-storage"]
        .filter(name=>adapter.features.has(name)),
      ...(opts.requiredFeatures ?? []),
    ])],
    requiredLimits:{
      maxVertexBuffers:adapter.limits.maxVertexBuffers,
      maxStorageBuffersPerShaderStage:adapter.limits.maxStorageBuffersPerShaderStage,
      maxStorageBufferBindingSize:adapter.limits.maxStorageBufferBindingSize,
      maxSampledTexturesPerShaderStage:adapter.limits.maxSampledTexturesPerShaderStage,
      maxSamplersPerShaderStage:adapter.limits.maxSamplersPerShaderStage,
      ...opts.requiredLimits,
    },
  });
  const backend={name:"WebAssembly / WebGPU",device,adapter};
  const onError=event=>console.error("3cpp WebGPU: "+event.error.message);
  device.addEventListener("uncapturederror",onError);
  const original=canvas;
  const format=navigator.gpu.getPreferredCanvasFormat();
  function configure(element) {
    const context=element===original && opts.context ? opts.context : element.getContext("webgpu");
    if (!context) throw Error("Canvas has no available WebGPU context");
    context.configure({
      device,format,
      alphaMode: opts.alpha ? "premultiplied" : "opaque",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
    });
    return wasm.WebGPU.importJsSurface(context);
  }
  const canvases=new Map([[canvas,0]]);
  let serial=1;
  const id = wasm._create(
    wasm.WebGPU.importJsDevice(device),
    configure(canvas),
    format === "bgra8unorm",
    !!opts.antialias,
    !!opts.alpha,
    !!opts.stencil,
  );
  const { name, activate, useCanvas, ...engineCalls } = drive(
    engine,
    {
      id,
      alpha: !!opts.alpha,
      device,
      adopt: (texture) => wasm.WebGPU.importJsTexture(texture),
      storageId: (a) => backend.storageId(a),
    },
    canvas,
  );
  Object.assign(backend, engineCalls, computeBackend(device, engine, activate), {
    activate,
    startTimestamp(kind,index) { activate(); wasm._startTimestamp(kind,index); },
    stopTimestamp(kind) { activate(); wasm._stopTimestamp(kind); },
    readTimestamps(kind,count) {
      activate();
      const ticket=reads.size ? Math.max(...reads.keys())+1 : 1;
      return new Promise((resolve,reject)=>{
        reads.set(ticket,bytes=>bytes.length===count*8 ?
          resolve(new Float64Array(bytes.buffer)) : reject(Error("Cannot map GPU timestamps")));
        if (!wasm._readTimestamps(kind,count,ticket)) {
          reads.delete(ticket);
          reject(Error("Cannot resolve active timestamp queries"));
        }
      });
    },
    programWGSL(vertex,fragment) {
      const vs=wasm.stringToNewUTF8(vertex),fs=wasm.stringToNewUTF8(fragment);
      try {
        wasm._buildWGSL(vs,fs);
        return wasm.shaderTexts;
      } finally {
        wasm.shaderTexts=null;
        wasm._free(vs);
        wasm._free(fs);
      }
    },
    computeWGSL(source) { return wasm.shaderText(new TextEncoder().encode(source),2); },
    beginBundle(group,part) {
      activate();
      wasm._beginBundle(group.id,part,group.version);
    },
    finishBundle() {
      activate();
      wasm._finishBundle();
    },
    selectCanvas(element) {
      if (canvas===element) return;
      activate();
      let key=canvases.get(element);
      const surface=key==null ? configure(element) : 0;
      key ??= serial++;
      if (!wasm._selectCanvas(key,surface)) throw Error("Failed to switch presentation surfaces");
      canvases.set(element,key);
      canvas=element;
      useCanvas(element);
    },
    removeCanvas(element) {
      if (canvas===element || !canvases.has(element)) return;
      activate();
      wasm._removeCanvas(canvases.get(element));
      canvases.delete(element);
    },
    dispose() {
      device.removeEventListener("uncapturederror",onError);
      canvases.clear();
      backend.disposeCompute();
      engineCalls.dispose();
    },
    maxTextureSize: device.limits.maxTextureDimension2D,
    // Rows come bottom first. Kinds are RGBA8, RGBA16F, RGBA32F and R8.
    read(x, y, width, height, kind=0) {
      activate();
      const ticket = reads.size ? Math.max(...reads.keys()) + 1 : 1;
      return new Promise((resolve, reject) => {
        reads.set(ticket, (bytes) =>
          bytes.length
            ? resolve(kind===2 ? new Float32Array(bytes.buffer) : kind===1 ? new Uint16Array(bytes.buffer) : bytes)
            : reject(Error("The GPU was lost while reading pixels")),
        );
        if (!wasm._readPixels(x, y, width, height, kind, ticket)) {
          reads.delete(ticket);
          reject(Error("Cannot read those pixels"));
        }
      });
    },
  });
  return backend;
}
