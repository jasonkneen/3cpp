import { IntType } from "./constants.js";
import { BufferAttribute } from "./geometry.js";
import { bufferRanges } from "./buffer-ranges.js";

const align4=n=>Math.ceil(n/4)*4;
const bytes=a=>ArrayBuffer.isView(a) ? new Uint8Array(a.buffer,a.byteOffset,a.byteLength) : new Uint8Array(a);
const glType=new Map([
  [Float32Array,0x1406],[Int32Array,0x1404],[Uint32Array,0x1405],
  [Int16Array,0x1402],[Uint16Array,0x1403],[Int8Array,0x1400],[Uint8Array,0x1401],[Uint8ClampedArray,0x1401],
]);

// Preserve the caller's typed array. Only the GPU representation needs
// widening when a vertex stride cannot be represented by the device.
export function gpuLayout(attribute,kind) {
  const a=attribute.isInterleavedBufferAttribute ? attribute.data : attribute;
  const {array}=a;
  let Type=array.constructor;
  if (!attribute.isInterleavedBufferAttribute && !attribute.normalized && !attribute.isFloat16BufferAttribute) {
    if (Type===Int16Array || Type===Int8Array) Type=Int32Array;
    if (Type===Uint16Array || Type===Uint8Array || Type===Uint8ClampedArray)
      Type=kind==="index" ? Uint16Array : Uint32Array;
  }
  const width=a.stride ?? a.itemSize;
  const stride=kind==="index" || width===1 ? 1 : align4(width*Type.BYTES_PER_ELEMENT)/Type.BYTES_PER_ELEMENT;
  const size=align4(a.count*stride*Type.BYTES_PER_ELEMENT);
  return {Type,width,stride,size};
}
function encode(layout,array) {
  const {Type,width,stride,size}=layout;
  if (Type===array.constructor && width===stride && size===array.byteLength) return bytes(array);
  const gpu=new Type(size/Type.BYTES_PER_ELEMENT);
  if (width===stride) gpu.set(array);
  else for (let i=0;i<array.length;i++) gpu[Math.floor(i/width)*stride+i%width]=array[i];
  return bytes(gpu);
}

function withBuffer(gl,target,binding,buffer,fn) {
  const prior=gl.getParameter(binding);
  try {
    gl.bindBuffer(target,buffer);
    return fn();
  } finally { gl.bindBuffer(target,prior); }
}

// Snapshot into staging before awaiting the fence. Later writes to the
// attribute must not change a read that was already requested.
async function glRead(gl,buffer,offset,length,index) {
  // Index buffers have a separate binding class in WebGL. Chrome rejects
  // staging copies for these, so take this snapshot at the point of call.
  if (index) {
    const result=new Uint8Array(length);
    withBuffer(gl,gl.COPY_READ_BUFFER,gl.COPY_READ_BUFFER_BINDING,buffer,
      ()=>gl.getBufferSubData(gl.COPY_READ_BUFFER,offset,result));
    return result;
  }
  const staging=gl.createBuffer();
  let fence;
  try {
    withBuffer(gl,gl.COPY_READ_BUFFER,gl.COPY_READ_BUFFER_BINDING,buffer,()=>{
      withBuffer(gl,gl.COPY_WRITE_BUFFER,gl.COPY_WRITE_BUFFER_BINDING,staging,()=>{
        gl.bufferData(gl.COPY_WRITE_BUFFER,length,gl.STREAM_READ);
        gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,offset,0,length);
      });
    });
    fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    gl.flush();
    while (true) {
      const status=gl.clientWaitSync(fence,0,0);
      if (status===gl.WAIT_FAILED) throw Error("WebGL buffer read failed");
      if (status!==gl.TIMEOUT_EXPIRED) break;
      await new Promise(done=>setTimeout(done,0));
    }
    const data=new Uint8Array(length);
    withBuffer(gl,gl.COPY_READ_BUFFER,gl.COPY_READ_BUFFER_BINDING,staging,()=>{
      gl.getBufferSubData(gl.COPY_READ_BUFFER,0,data);
    });
    return data;
  } finally {
    if (fence) gl.deleteSync(fence);
    gl.deleteBuffer(staging);
  }
}
function destination(target,length) {
  if (!target) return new ArrayBuffer(length);
  if (target instanceof ArrayBuffer && target.byteLength>=length) return target;
  if (!target.isReadbackBuffer || target.maxByteLength<length) throw RangeError("Insufficient readback capacity");
  if (target._mapped) throw Error("Release the readback buffer before reusing it");
  target._mapped=true;
  const release=()=>{
    target._mapped=false;
    target.buffer=null;
    target.removeEventListener("release",release);
    target.removeEventListener("dispose",release);
  };
  target.addEventListener("release",release);
  target.addEventListener("dispose",release);
  return target.buffer=new ArrayBuffer(length);
}

let serial=0;
const isStorage=a=>a.isStorageBufferAttribute || a.isStorageInstancedBufferAttribute;
const getArray=(key,kind)=>kind==="uniform" ? key.buffer : key.array;

function createGL(gl,key,attribute,array,kind) {
  const uniform=kind==="uniform", index=kind==="index";
  const type=attribute.isFloat16BufferAttribute || array.constructor.name==="Float16Array"
    ? gl.HALF_FLOAT : glType.get(array.constructor);
  if (type===undefined && !uniform) throw TypeError("Unsupported WebGL attribute format");
  const bufferType=uniform ? gl.UNIFORM_BUFFER : index ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
  const binding=uniform ? gl.UNIFORM_BUFFER_BINDING : index ? gl.ELEMENT_ARRAY_BUFFER_BINDING : gl.ARRAY_BUFFER_BINDING;
  const bufferGPU=gl.createBuffer();
  withBuffer(gl,bufferType,binding,bufferGPU,()=>{
    gl.bufferData(bufferType,array,uniform ? gl.DYNAMIC_DRAW : key.usage ?? gl.STATIC_DRAW);
  });
  return {bufferGPU,bufferType,type,byteLength:array.byteLength,bytesPerElement:array.BYTES_PER_ELEMENT,
    isInteger:type===gl.INT || type===gl.UNSIGNED_INT || attribute.gpuType===IntType,pbo:attribute.pbo};
}

function createGPU(backend,key,attribute,array,kind) {
  const uniform=kind==="uniform", index=kind==="index";
  const layout=uniform ? {Type:Uint8Array,width:1,stride:1,size:align4(key.byteLength)} : gpuLayout(attribute,kind);
  const data=encode(layout,uniform ? bytes(array) : array);
  const byteLength=data.byteLength;
  if (!backend.device) {
    const copy=new BufferAttribute(new Uint32Array(data.slice().buffer),1);
    return {...backend.storageResource(copy),copy,byteLength,layout};
  }
  const U=GPUBufferUsage, usage=uniform ? U.UNIFORM : index ? U.INDEX : U.VERTEX;
  const buffer=backend.device.createBuffer({label:key.name,size:byteLength,usage:usage|U.COPY_DST|U.COPY_SRC});
  backend.device.queue.writeBuffer(buffer,0,data);
  // For sub-word edits we must keep both halves of the aligned write, even
  // if the caller changed bytes outside its nominated update ranges.
  const shadow=!uniform && layout.Type.BYTES_PER_ELEMENT<4 ? data.slice() : null;
  return {buffer,layout,byteLength,shadow};
}

function updateGPU(backend,record,array,ranges) {
  const {kind,layout,buffer,shadow,copy}=record;
  const {width,stride,Type}=layout;
  const unit=kind==="uniform" ? array.BYTES_PER_ELEMENT : Type.BYTES_PER_ELEMENT;
  const position=i=>(Math.floor(i/width)*stride+i%width)*unit;
  const data=encode(layout,kind==="uniform" ? bytes(array) : array);
  const mirror=copy ? bytes(copy.array) : shadow;
  for (const [first,last] of ranges) {
    const begin=position(first),end=position(last-1)+unit;
    if (mirror) mirror.set(data.subarray(begin,end),begin);
    const start=begin-begin%4,size=align4(end)-start;
    if (copy) copy.addUpdateRange(start/4,size/4);
    else backend.device.queue.writeBuffer(buffer,start,mirror ?? data,start,size);
  }
  if (copy && ranges.length) backend.storageResource(copy,true);
}

export class BackendBuffers {
  _buffers=new Map();
  _createBuffer(attribute,kind) {
    const key=this.getBufferAttribute(attribute);
    if (this._buffers.has(key)) return;
    const array=getArray(key,kind);
    if (!ArrayBuffer.isView(array)) throw TypeError("Buffer requires a typed array");
    const shared=!!this.storageResource && (isStorage(key) || kind==="storage" || kind==="indirect");
    const info=shared ? this.storageResource(key) : this.gl ? createGL(this.gl,key,attribute,array,kind) :
      createGPU(this,key,attribute,array,kind);
    const record=Object.assign(this.get(key),info,{kind,shared,id:info.id ?? serial++,
      version:key.version,sourceLength:array.byteLength,sourceType:array.constructor});
    const destroy=()=>{
      key.removeEventListener?.("dispose",destroy);
      if (record.transformBuffer) this.gl.deleteBuffer(record.transformBuffer);
      if (record.bufferGPU) this.gl.deleteBuffer(record.bufferGPU);
      else if (shared || record.copy) this.releaseStorage(record.copy ?? key);
      else record.buffer.destroy();
      this._buffers.delete(key);
      this.delete(key);
    };
    this._buffers.set(key,record);
    record.destroy=destroy;
    key.addEventListener?.("dispose",destroy);
  }
  createAttribute(attribute) { this._createBuffer(attribute,"vertex"); }
  createIndexAttribute(attribute) { this._createBuffer(attribute,"index"); }
  createStorageAttribute(attribute) { this._createBuffer(attribute,"storage"); }
  createIndirectStorageAttribute(attribute) { this._createBuffer(attribute,"indirect"); }
  createUniformBuffer(binding) { this._createBuffer(binding,"uniform"); }
  updateAttribute(attribute) {
    const key=this.getBufferAttribute(attribute);
    const record=this._buffers.get(key);
    if (!record) return this.createAttribute(attribute);
    const array=getArray(key,record.kind);
    if (array.byteLength!==record.sourceLength || array.constructor!==record.sourceType) {
      const {kind}=record;
      record.destroy();
      this._createBuffer(attribute,kind);
      key.clearUpdateRanges?.();
      return;
    }
    if (record.shared) {
      Object.assign(record,this.storageResource(key,true));
    } else {
      const ranges=key.updateRanges?.length ? bufferRanges(key.updateRanges,array.length) : [[0,array.length]];
      const gl=this.gl;
      if (gl) {
        withBuffer(gl,gl.COPY_WRITE_BUFFER,gl.COPY_WRITE_BUFFER_BINDING,record.bufferGPU,()=>{
          for (const [start,end] of ranges)
            gl.bufferSubData(gl.COPY_WRITE_BUFFER,start*array.BYTES_PER_ELEMENT,array,start,end-start);
        });
      } else updateGPU(this,record,array,ranges);
      key.clearUpdateRanges?.();
    }
    record.version=key.version;
  }
  updateBinding(binding) {
    if (binding.isStorageBuffer) this.updateAttribute(binding.attribute);
    else if (binding.isUniformsGroup || binding.isUniformBuffer) {
      this.createUniformBuffer(binding);
      this.updateAttribute(binding);
    }
  }
  destroyAttribute(attribute) {
    const key=this.getBufferAttribute(attribute);
    const record=this._buffers.get(key);
    if (record) record.destroy();
    else this.releaseStorage?.(key);
  }
  destroyUniformBuffer(binding) { this.destroyAttribute(binding); }
  _disposeBuffers() { for (const record of this._buffers.values()) record.destroy(); }
  async getArrayBufferAsync(attribute,target=null,offset=0,count=-1,memory=this.renderer?.info.memory) {
    const key=this.getBufferAttribute(attribute);
    const record=this._buffers.get(key);
    if (this._readStorage && (!record || record.shared))
      return this._readStorage(key,target,offset,count,memory);
    if (!record) throw Error("Attribute has no GPU allocation");
    const length=count===-1 ? record.byteLength-offset : count;
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length<0 ||
        offset<0 || offset+length>record.byteLength || offset%4 || length%4)
      throw RangeError("Invalid buffer read range");
    if (!record.bufferGPU) return this.readBuffer(record,target,offset,length,memory);
    const result=destination(target,length);
    try {
      const data=length && await glRead(this.gl,record.bufferGPU,offset,length,record.kind==="index");
      if (target?.isReadbackBuffer && target.buffer!==result) throw Error("Readback released while mapping");
      if (data) new Uint8Array(result).set(data);
      return target ?? result;
    } catch (error) {
      if (target?.isReadbackBuffer && target.buffer===result) target.release();
      throw error;
    }
  }
}
