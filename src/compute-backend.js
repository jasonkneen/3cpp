import { compileCompute } from "./compute.js";
import { storageFormat } from "./storage-format.js";
import { sampling } from "./webgl.js";

function dispatch(kernel, size, limits) {
  const [x,y,z] = kernel.workgroupSize, threads = x*y*z;
  const max = limits.maxComputeWorkgroupsPerDimension;
  if (x > limits.maxComputeWorkgroupSizeX || y > limits.maxComputeWorkgroupSizeY ||
      z > limits.maxComputeWorkgroupSizeZ || threads > limits.maxComputeInvocationsPerWorkgroup)
    throw RangeError("Compute workgroup size exceeds device limits");
  let groups, count;
  if (typeof size === "number") {
    count = size;
    const n = Math.ceil(count / threads);
    groups = [Math.min(max, n), Math.ceil(n / max), 1];
  } else if (Array.isArray(size)) {
    groups = [size[0], size[1] ?? 1, size[2] ?? 1];
    count = groups[0] * groups[1] * groups[2] * threads;
  } else throw TypeError("A compute node needs a count or dispatch dimensions");
  if (!Number.isSafeInteger(count) || count < 0 || count > 0xffffffff ||
      groups.some(n => !Number.isSafeInteger(n) || n < 0 || n > max))
    throw RangeError("Invalid compute dispatch size");
  return { groups, count };
}

// A vec3[] in std430 has a spare fourth word. Keep that padding out of
// BufferAttribute.array, and out of the public readback byte ranges.
function packed(a) {
  const src = a.array;
  if (a.itemSize !== 3 || a.isStructBuffer) return src;
  const data = new src.constructor(a.count * 4);
  for (let i = 0; i < a.count; ++i)
    data.set(src.subarray(i*3,i*3+3),i*4);
  return data;
}

export function computeBackend(device, engine, activate) {
  const {wasm, run} = engine;
  const kernels = new Map(), buffers = new Map();
  let serial = 1;
  const limits = device?.limits ?? {
    // The native pipeline also checks the compiled kernel's actual limit.
    maxComputeWorkgroupSizeX:1024, maxComputeWorkgroupSizeY:1024, maxComputeWorkgroupSizeZ:64,
    maxComputeInvocationsPerWorkgroup:1024, maxComputeWorkgroupsPerDimension:65535,
  };

  function storage(a) {
    let saved = buffers.get(a);
    if (saved && a.version === saved.version) return saved;
    if (![Float32Array,Int32Array,Uint32Array].includes(a.array?.constructor) ||
        !Number.isInteger(a.count) || a.count <= 0)
      throw TypeError("Expected a nonempty 32-bit storage attribute");
    const data = packed(a);
    if (saved && (!device || saved.buffer.size !== data.byteLength)) {
      saved.release();
      saved = null;
    }
    if (!saved) {
      const id = serial++;
      let buffer;
      if (device) {
        const U = GPUBufferUsage;
        buffer = device.createBuffer({
          size:data.byteLength,
          usage:U.STORAGE | U.VERTEX | U.COPY_SRC | U.COPY_DST |
            (a.isIndirectStorageBufferAttribute ? U.INDIRECT : 0),
        });
        wasm._attachStorage(id, wasm.WebGPU.importJsBuffer(buffer));
      } else {
        buffer = {size:data.byteLength};
        run("attachStorage", [id,data,data.byteLength]);
      }
      const release = () => {
        activate();
        a.removeEventListener("dispose", release);
        wasm._detachStorage(id);
        buffer.destroy?.();
        buffers.delete(a);
      };
      buffers.set(a, saved = {id, buffer, release});
      a.addEventListener("dispose", release);
    }
    device?.queue.writeBuffer(saved.buffer, 0, data);
    saved.version = a.version;
    return saved;
  }

  function pipeline(node, renderer) {
    let state = kernels.get(node);
    if (state && state.version === node.version) return state;
    state?.release();
    node.onInitFunction?.({renderer});
    activate();
    const {source, uniforms, resources, updates} = compileCompute(node, !!device, !device || device.features.has("subgroups"));
    const id = serial++, text = typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(source) : Uint8Array.from(source, c => c.charCodeAt(0));
    try {
      run("makeKernel", [id, text, text.length, uniforms.bytes.byteLength]);
    } catch (error) {
      throw Error(error.message + "\n" + source, {cause:error});
    }
    const release = () => {
      activate();
      node.removeEventListener("dispose", release);
      wasm._freeKernel(id);
      kernels.delete(node);
    };
    node.addEventListener("dispose", release);
    const bindings = new Uint32Array(Math.max(1, resources.length * 3));
    state = {id, version:node.version, release, uniforms, resources, bindings, updates};
    kernels.set(node, state);
    return state;
  }

  return {
    storageId(attribute) { return storage(attribute).id; },
    storageTexture(id, texture) {
      const {width, height, depth} = texture.image;
      if (!wasm._storageImage(id, width, height, depth ?? 0, storageFormat(texture), sampling(texture)))
        throw RangeError("Invalid storage texture dimensions");
    },
    compute(renderer, list, size) {
      for (const node of Array.isArray(list) ? list : [list]) {
        if (!node?.isComputeNode) throw TypeError("Expected a ComputeNode");
        const {groups, count} = dispatch(node, size ?? node.dispatchSize ?? node.count, limits);
        if (!count) continue;
        const {id, uniforms, resources, bindings, updates} = pipeline(node, renderer);
        const frame = renderer.nodeFrame;
        frame.compute = frame.object = node;
        frame.before(updates);
        uniforms.write(count);
        activate();
        for (const [i, {slot, node, kind}] of resources.entries()) {
          bindings[3*i] = slot;
          bindings[3*i+1] = kind;
          bindings[3*i+2] = kind === 0 ? storage(node.value).id : renderer._map(node.value);
        }
        if (!run("dispatchKernel", [id, uniforms.bytes, uniforms.bytes.byteLength, bindings,
          resources.length, ...groups]))
          throw Error("Failed to bind WebGPU compute resources");
        renderer.info.compute.calls++;
        frame.after(updates);
      }
    },
    async getArrayBufferAsync(attribute, target = null, offset = 0, count = -1) {
      activate();
      const {id,buffer} = storage(attribute);
      const padded = attribute.itemSize === 3 && !attribute.isStructBuffer;
      const length = count === -1 ? attribute.array.byteLength - offset : count;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
          offset < 0 || length < 0 || offset % 4 || length % 4 ||
          length + offset > attribute.array.byteLength)
        throw RangeError("Expected a four-byte-aligned range in the storage buffer");
      const out = target ?? new ArrayBuffer(length);
      if (!(out instanceof ArrayBuffer) || out.byteLength < length)
        throw RangeError("The readback destination must be an ArrayBuffer large enough for the range");
      if (!length) return out;
      const size = padded ? buffer.size : length;
      let read;
      try {
        let src;
        if (device) {
          read = device.createBuffer({ size, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
          const commands = device.createCommandEncoder();
          commands.copyBufferToBuffer(buffer, padded ? 0 : offset, read, 0, size);
          device.queue.submit([commands.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          src = new Uint32Array(read.getMappedRange());
        } else {
          src = new Uint32Array(size/4);
          if (!run("readStorage", [id,padded ? 0 : offset,size,src],1))
            throw Error("Failed to read Metal storage buffer");
        }
        const dst = new Uint32Array(out,0,length/4);
        if (padded) {
          for (let i = 0; i < dst.length; i++) {
            const j = i + offset/4;
            dst[i] = src[j + Math.floor(j/3)];
          }
        } else dst.set(src);
        return out;
      } finally {
        read?.destroy();
      }
    },
    waitForGPU() {
      activate();
      return device ? device.queue.onSubmittedWorkDone() : wasm._waitStorage();
    },
    disposeCompute() {
      for (const k of kernels.values()) k.release();
      for (const b of buffers.values()) b.release();
    },
  };
}
