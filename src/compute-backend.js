import { bufferRanges } from "./buffer-ranges.js";
import { storageReadbacks } from "./readback.js";
import { compileCompute } from "./compute.js";
import { storageFormat } from "./storage-format.js";
import { Mips, sampling } from "./webgl.js";

function dispatch(kernel, size, limits) {
  const [x,y,z] = kernel.workgroupSize, threads = x*y*z;
  const max = limits.maxComputeWorkgroupsPerDimension;
  if (x > limits.maxComputeWorkgroupSizeX || y > limits.maxComputeWorkgroupSizeY ||
      z > limits.maxComputeWorkgroupSizeZ || threads > limits.maxComputeInvocationsPerWorkgroup)
    throw RangeError("Compute workgroup size exceeds device limits");
  let groups, count;
  if (size?.isIndirectStorageBufferAttribute) {
    if (!(size.array instanceof Uint32Array) || size.array.length<3)
      throw RangeError("Indirect dispatch needs three unsigned 32-bit workgroup counts");
    // The hardware consumes the dispatch buffer after earlier kernels
    // finish. All launched lanes are active, as with explicit dimensions.
    return {groups:[0,0,0],count:0xffffffff,indirect:size};
  }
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
function storageOffset(word,pad) { return pad ? word+Math.floor(word/3) : word; }
function packed(a,start,end,pad) {
  const src=a.array;
  if (!pad) return src.subarray(start,end);
  // Subranges can start and finish in the middle of a vec3. Do not
  // overwrite a neighbouring component that was last written on the GPU.
  const base=storageOffset(start,true);
  const size=end===src.length ? a.count*4 : storageOffset(end-1,true)+1;
  const data=new src.constructor(size-base);
  for (let i=start;i<end;) {
    const next=Math.min(end,i+3-i%3);
    data.set(src.subarray(i,next),storageOffset(i,true)-base);
    i=next;
  }
  return data;
}

export function computeBackend(device, engine, activate) {
  const {wasm, run} = engine;
  const kernels = new Map(), buffers = new Map(), pendingMips=new WeakSet();
  let serial = 1;
  const limits = device?.limits ?? {
    // The native pipeline also checks the compiled kernel's actual limit.
    maxComputeWorkgroupSizeX:1024, maxComputeWorkgroupSizeY:1024, maxComputeWorkgroupSizeZ:64,
    maxComputeInvocationsPerWorkgroup:1024, maxComputeWorkgroupsPerDimension:65535,
  };

  const readbacks=storageReadbacks(device,engine,()=>serial++,limits);

  function storage(a,force=false) {
    let saved=buffers.get(a);
    if (!force && saved && a.version===saved.version) return saved;
    if (![Float32Array,Int32Array,Uint32Array].includes(a.array?.constructor) ||
        !Number.isInteger(a.count) || a.count<=0 || a.array.length!==a.count*a.itemSize)
      throw TypeError("Expected a nonempty 32-bit storage attribute");
    const pad=a.itemSize===3 && !a.isStructBuffer;
    const bytes=pad ? a.count*16 : a.array.byteLength;
    const ranges=a.updateRanges?.length ? bufferRanges(a.updateRanges,a.array.length) : null;
    if (saved && (saved.buffer.size!==bytes || saved.pad!==pad)) {
      saved.release();
      saved=null;
    }
    if (!saved) {
      const id=serial++,data=packed(a,0,a.array.length,pad);
      let buffer;
      if (device) {
        const U=GPUBufferUsage;
        buffer=device.createBuffer({
          size:bytes,
          usage:U.STORAGE | U.VERTEX | U.INDEX | U.COPY_SRC | U.COPY_DST |
            (a.isIndirectStorageBufferAttribute ? U.INDIRECT : 0),
        });
        wasm._attachStorage(id,wasm.WebGPU.importJsBuffer(buffer));
        device.queue.writeBuffer(buffer,0,data);
      } else {
        buffer={size:bytes};
        run("attachStorage",[id,data,bytes]);
      }
      const release=()=>{
        activate();
        a.removeEventListener("dispose",release);
        wasm._detachStorage(id);
        buffer.destroy?.();
        buffers.delete(a);
      };
      buffers.set(a,saved={id,buffer,pad,release});
      a.addEventListener("dispose",release);
    } else {
      if (device) wasm._finish();
      for (const [start,end] of ranges ?? [[0,a.array.length]]) {
        const data=packed(a,start,end,pad),offset=storageOffset(start,pad)*4;
        if (device) device.queue.writeBuffer(saved.buffer,offset,data);
        else if (!run("writeStorage",[saved.id,offset,data,data.byteLength]))
          throw Error("Failed to update Metal storage buffer");
      }
    }
    if (ranges) a.clearUpdateRanges();
    saved.version=a.version;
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
    compileMetalKernel(source) {
      activate();
      const id=serial++,text=Uint8Array.from(source,c=>c.charCodeAt(0));
      run("makeKernel",[id,text,text.length,0]);
      return id;
    },
    freeMetalKernel(id) { activate();wasm._freeKernel(id); },
    runMetalKernel(id,resources,work,indirect) {
      activate();
      if (!run("dispatchKernel",[id,new Uint32Array(4),16,new Uint32Array(resources),
        resources.length/3,...work,indirect])) throw Error("Failed to bind Metal kernel");
    },
    storageId(attribute) { return storage(attribute).id; },
    storageResource(attribute,force) { activate();return storage(attribute,force); },
    releaseStorage(attribute) { buffers.get(attribute)?.release(); },
    storageTexture(id, texture) {
      const {width, height, depth} = texture.image;
      pendingMips.delete(texture);
      const how=sampling(texture) | (texture.generateMipmaps ? Mips : 0);
      if (!wasm._storageImage(id, width, height, depth ?? 0, storageFormat(texture), how))
        throw RangeError("Invalid storage texture dimensions");
    },
    sampleStorage(id,texture) {
      if (pendingMips.delete(texture) && texture.generateMipmaps && texture.mipmapsAutoUpdate) {
        activate();
        wasm._cubeMipmaps(id);
      }
    },
    compileCompute(renderer,list) {
      for (const node of Array.isArray(list) ? list : [list]) {
        if (!node?.isComputeNode) throw TypeError("Expected a ComputeNode");
        pipeline(node,renderer);
      }
    },
    compute(renderer, list, size) {
      for (const node of Array.isArray(list) ? list : [list]) {
        if (!node?.isComputeNode) throw TypeError("Expected a ComputeNode");
        const {groups, count, indirect} = dispatch(node, size ?? node.dispatchSize ?? node.count, limits);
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
          bindings[3*i+2] = kind === 0 ? storage(node.value).id : renderer._map(node.value,kind>=3);
        }
        if (!run("dispatchKernel", [id, uniforms.bytes, uniforms.bytes.byteLength, bindings,
          resources.length, ...groups, indirect ? storage(indirect).id : 0]))
          throw Error("Failed to bind WebGPU compute resources");
        for (const {kind,node} of resources) {
          if (kind===3 && node.access!=="readOnly" && node.value.generateMipmaps && node.value.mipmapsAutoUpdate)
            pendingMips.add(node.value);
        }
        renderer.info.compute.calls++;
        frame.after(updates);
      }
    },
    readBuffer(source,target,offset,length,memory) {
      activate();
      return readbacks.read(source,false,target,offset,length,memory);
    },
    async getArrayBufferAsync(attribute, target = null, offset = 0, count = -1, memory) {
      activate();
      const padded = attribute.itemSize === 3 && !attribute.isStructBuffer;
      const length = count === -1 ? attribute.array.byteLength - offset : count;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
          offset < 0 || length < 0 || offset % 4 || length % 4 ||
          length + offset > attribute.array.byteLength)
        throw RangeError("Expected a four-byte-aligned range in the storage buffer");
      return readbacks.read(storage(attribute),padded,target,offset,length,memory);
    },
    waitForGPU() {
      activate();
      return device ? device.queue.onSubmittedWorkDone() : wasm._waitStorage();
    },
    disposeCompute() {
      activate();
      readbacks.dispose();
      for (const k of kernels.values()) k.release();
      for (const b of buffers.values()) b.release();
    },
  };
}
