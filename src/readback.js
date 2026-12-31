import { Events } from "./geometry.js";

export class ReadbackBuffer extends Events {
  constructor(maxByteLength) {
    super();
    this.name="";
    this.buffer=null;
    this.maxByteLength=maxByteLength;
    this.isReadbackBuffer=true;
    this._mapped=false;
  }
  release() { this.dispatchEvent({type:"release"}); }
}

// Storage vec3s have a fourth, padding word. Move only requested words to a
// contiguous buffer before readback. Index in words to preserve arbitrary
// integer and floating point bit patterns, including partial first/last rows.
const gatherSource=`#version 450
layout(local_size_x=128) in;
layout(std140,set=0,binding=0) uniform Range { uvec4 span; };
layout(std430,set=0,binding=1) readonly buffer Source { uint inputWords[]; };
layout(std430,set=0,binding=2) buffer Destination { uint outputWords[]; };
void main(){
  uint i=gl_GlobalInvocationID.x+gl_GlobalInvocationID.y*span.z;
  if(i>=span.y) return;
  uint j=i+span.x;
  outputWords[i]=inputWords[j+j/3u];
}`;

export function storageReadbacks(device,{wasm,run},nextId,limits) {
  const leases=new Map();
  let kernel,scratch;
  function releaseScratch() {
    if (!scratch) return;
    wasm._detachStorage(scratch.id);
    scratch.buffer?.destroy();
    scratch=null;
  }
  // Dispatch and enqueue the copy before awaiting mapping. Concurrent
  // requests can then share scratch without overwriting a pending copy.
  function compact(source,offset,length) {
    if (!kernel) {
      const code=Uint8Array.from(gatherSource,c=>c.charCodeAt(0));
      const key=nextId();
      run("makeKernel",[key,code,code.length,16]);
      kernel=key;
    }
    if (!scratch || scratch.size<length) {
      releaseScratch();
      const id=nextId();
      let buffer;
      if (device) {
        buffer=device.createBuffer({label:"vec3 readback",size:length,
          usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
        wasm._attachStorage(id,wasm.WebGPU.importJsBuffer(buffer));
      } else {
        run("attachStorage",[id,0,length]);
      }
      scratch={id,buffer,size:length};
    }
    const groups=Math.ceil(length/512),x=Math.min(groups,limits.maxComputeWorkgroupsPerDimension);
    const range=new Uint32Array([offset/4,length/4,x*128,0]);
    const resources=new Uint32Array([1,0,source.id,2,0,scratch.id]);
    if (!run("dispatchKernel",[kernel,range,16,resources,2,x,Math.ceil(groups/x),1,0]))
      throw Error("Failed to compact storage buffer");
    return scratch;
  }
  const staging=(size,label)=>device && size ? device.createBuffer({
    label,size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ,
  }) : null;
  function acquire(target,memory) {
    if (target._mapped) throw Error("ReadbackBuffer must be released before being used again");
    let lease=leases.get(target);
    if (!lease) {
      const capacity=target.maxByteLength;
      lease={read:staging(capacity,target.name),capacity,active:null};
      const release=()=>{
        if (!lease.active) return;
        lease.active=null;
        target.buffer=null;
        target._mapped=false;
        lease.read?.unmap();
      };
      const dispose=()=>{
        release();
        lease.read?.destroy();
        target.removeEventListener("release",release);
        target.removeEventListener("dispose",dispose);
        leases.delete(target);
        if (memory) {
          memory.readbackBuffers--;
          memory.readbackBuffersSize-=capacity;
        }
      };
      target.addEventListener("release",release);
      target.addEventListener("dispose",dispose);
      if (memory) {
        memory.readbackBuffers++;
        memory.readbackBuffersSize+=capacity;
      }
      Object.assign(lease,{release,dispose});
      leases.set(target,lease);
    }
    target._mapped=true;
    lease.active={};
    return lease;
  }
  return {
    async read(source,packed,target,offset,length,memory) {
      const reusable=target?.isReadbackBuffer;
      const capacity=reusable ? (leases.get(target)?.capacity ?? target.maxByteLength) :
        target==null ? length : target instanceof ArrayBuffer ? target.byteLength : -1;
      if (!Number.isSafeInteger(capacity) || capacity<length || reusable && capacity%4)
        throw RangeError("Expected a readback destination with sufficient aligned capacity");
      const lease=reusable ? acquire(target,memory) : null;
      const token=lease?.active;
      let read;
      try {
        let bytes;
        if (!length) bytes=new ArrayBuffer(0);
        else {
          if (packed) {
            source=compact(source,offset,length);
            offset=0;
          }
          if (device) {
            read=lease?.read ?? staging(length,"Storage readback");
            const encoder=device.createCommandEncoder();
            encoder.copyBufferToBuffer(source.buffer,offset,read,0,length);
            device.queue.submit([encoder.finish()]);
            await read.mapAsync(GPUMapMode.READ,0,length);
            if (lease && lease.active!==token) throw Error("Readback released while mapping");
            const mapped=read.getMappedRange(0,length);
            if (lease) bytes=mapped;
            else if (target) new Uint8Array(target).set(new Uint8Array(mapped));
            else bytes=mapped.slice(0);
          } else {
            bytes=lease?.host?.byteLength===length ? lease.host : (lease ? null : target) ?? new ArrayBuffer(length);
            if (lease) lease.host=bytes;
            if (!run("readStorage",[source.id,offset,length,new Uint8Array(bytes,0,length)],1))
              throw Error("Failed to read Metal storage buffer");
          }
        }
        if (lease) target.buffer=bytes;
        return target ?? bytes;
      } catch (error) {
        if (lease && lease.active===token) lease.release();
        throw error;
      } finally {
        if (!lease) read?.destroy();
      }
    },
    dispose() {
      for (const lease of leases.values()) lease.dispose();
      releaseScratch();
      if (kernel) wasm._freeKernel(kernel);
      kernel=null;
    },
  };
}
