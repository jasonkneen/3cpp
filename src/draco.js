import { BufferAttribute, BufferGeometry, Color, SRGBColorSpace } from "./core.js";
import { ColorManagement, LinearSRGBColorSpace } from "./constants.js";
import { FileLoader, Loader } from "./loaders.js";
import { native, wasm } from "./native.js";
import { createDracoDecoder } from "./draco-runtime.js";
import { DracoPool, hasWorkerSource } from "./draco-pool.js";

const named={POSITION:0,NORMAL:1,COLOR:2,TEX_COORD:3,GENERIC:4};
const formats={Int8Array:5120,Uint8Array:5121,Int16Array:5122,Uint16Array:5123,
  Int32Array:5124,Uint32Array:5125,Float32Array:5126};
const maxima={5120:127,5121:255,5122:32767,5123:65535};
const sizes={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};

function nativeDecoder() {
  if (!wasm._dracoReadAttribute)
    throw Error("Draco decoder out of date. Rebuild the native 3cpp host");
  return createDracoDecoder(null,{
    get memory() { return wasm.HEAPU8; },
    malloc:n=>native.allocate(n),free:p=>wasm._free(p),
    dracoOpen:(p,n)=>wasm._dracoOpen(p,n),
    dracoFaceCount:()=>wasm._dracoFaceCount(),
    dracoAttributeSize:id=>wasm._dracoAttributeSize(id),
    dracoNamedAttribute:type=>wasm._dracoNamedAttribute(type),
    dracoReadAttribute:(id,size,type,p)=>wasm._dracoReadAttribute(id,size,type,p),
    dracoIndices:p=>wasm._dracoIndices(p),
    dracoClose:()=>wasm._dracoClose(),
  });
}

// The native app already links the decoder. In the browser only the engine's
// own standalone module implements this ABI. A legacy decoder path must not
// import a second JS runtime, change the model URL or require a CDN.
export const DRACO_GLTF_CONFIG={js:"",wasm:"./draco_decoder_gltf.wasm"};

async function webModule() {
  const response=await fetch(new URL("./draco_decoder_gltf.wasm",import.meta.url));
  if (!response.ok) throw Error("Draco decoder HTTP "+response.status);
  return WebAssembly.compile(await response.arrayBuffer());
}

function request(key,id,type,isNamed=false) {
  if (!Number.isInteger(id) || id<0 || id>0xffffffff || !Number.isInteger(type) ||
      type<5120 || type>5126)
    throw Error("Invalid Draco attribute "+key);
  return {key,id,type,named:isNamed};
}

export class DRACOLoader extends Loader {
  constructor(manager) {
    super(manager);
    this.decoderPaths={...DRACO_GLTF_CONFIG};
    this.decoderConfig={};
    this.workerLimit=4;
    this.defaultAttributeIDs={position:"POSITION",normal:"NORMAL",color:"COLOR",uv:"TEX_COORD"};
    this.defaultAttributeTypes={position:"Float32Array",normal:"Float32Array",
      color:"Float32Array",uv:"Float32Array"};
  }
  setDecoderPath(path) {
    this.decoderPath=path;
    return this;
  }
  setDecoderConfig(config) {
    this.decoderConfig=config;
    return this;
  }
  setWorkerLimit(limit) {
    if (!Number.isInteger(limit) || limit<1) throw RangeError("Invalid Draco worker limit");
    this.workerLimit=limit;
    this.pool?.setLimit(limit);
    return this;
  }
  preload() {
    if (!wasm._dracoOpen && !this.pending) {
      const pending=this.pending=webModule();
      // A failed request should not poison every later asset in the scene.
      pending.catch(()=>{ if (this.pending===pending) this.pending=null; });
    }
    return this;
  }
  dispose() {
    this.pool?.dispose();
    this.pool=this.pending=this.decoder=null;
    return this;
  }
  load(url,onLoad,onProgress,onError) {
    const loader=new FileLoader(this.manager).setPath(this.path)
      .setPriority(this.priority).setCache(this.cache)
      .setRequestHeader(this.requestHeader).setWithCredentials(this.withCredentials)
      .setResponseType("arraybuffer");
    return loader.load(url,buffer=>this.parse(buffer,onLoad,onError),onProgress,onError);
  }
  parse(buffer,onLoad,onError) {
    return this.decodeDracoFile(buffer,onLoad,null,null,SRGBColorSpace,onError);
  }
  decodeDracoFile(buffer,callback,attributeIDs,attributeTypes,
                  vertexColorSpace=LinearSRGBColorSpace,onError) {
    const job=this.decodeGeometry(buffer,{attributeIDs,attributeTypes,
      useUniqueIDs:!!attributeIDs,vertexColorSpace}).then(geometry=>{
      callback?.(geometry);
      return geometry;
    });
    return onError ? job.catch(onError) : job;
  }
  async _decode(data,fields) {
    const bytes=ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer,data.byteOffset,data.byteLength) : new Uint8Array(data);
    if (wasm._dracoOpen) {
      this.decoder ??= nativeDecoder();
      return this.decoder(bytes,fields);
    }
    if (!this.pool && !this.decoder) {
      const pending=this.preload().pending;
      const module=await pending;
      if (pending!==this.pending) throw Error("Draco loader disposed");
      if (hasWorkerSource && typeof Worker==="function") this.pool ??= new DracoPool(module,this.workerLimit);
      else this.decoder ??= createDracoDecoder(module);
    }
    return this.pool ? this.pool.decode(bytes,fields) : this.decoder(bytes,fields);
  }
  async decodeGeometry(buffer,config={}) {
    const ids=config.attributeIDs ?? this.defaultAttributeIDs;
    const types=config.attributeTypes ?? this.defaultAttributeTypes;
    const fields=Object.entries(ids).map(([key,id])=>{
      const format=types[key] ?? "Float32Array";
      const isNamed=config.useUniqueIDs===false || (config.useUniqueIDs==null && typeof id==="string");
      return request(key,isNamed ? named[id] : id,
        formats[typeof format==="string" ? format : format.name],isNamed);
    });
    const {attributes,index}=await this._decode(buffer,fields);
    const g=new BufferGeometry();
    if (index) g.setIndex(new BufferAttribute(index,1));
    for (const {key,array,itemSize} of attributes) {
      const attr=new BufferAttribute(array,itemSize,key==="color" && !(array instanceof Float32Array));
      // Standalone model colors are sRGB. glTF colors are already linear.
      if (key==="color" && itemSize>=3 && config.vertexColorSpace===SRGBColorSpace) {
        const color=new Color();
        for (let i=0;i<attr.count;i++) {
          color.setRGB(attr.getX(i),attr.getY(i),attr.getZ(i));
          ColorManagement.colorSpaceToWorking(color,SRGBColorSpace);
          attr.setXYZ(i,color.r,color.g,color.b);
        }
      }
      g.setAttribute(key,attr);
    }
    return g;
  }
  async decodePrimitive(data,extension,primitive,accessors) {
    const fields=Object.entries(extension.attributes).map(([key,id])=>{
      const spec=accessors[primitive.attributes[key]];
      if (!sizes[spec?.type]) throw Error("Invalid Draco attribute "+key);
      return request(key,id,spec.normalized ? 5126 : spec.componentType);
    });
    const {attributes,index}=await this._decode(data,fields);
    if (!index && (primitive.mode ?? 4)!==0)
      throw Error("Expected a Draco mesh for compressed triangles");
    const decoded=Object.create(null);
    for (const {key,array,itemSize} of attributes) {
      const spec=accessors[primitive.attributes[key]];
      if (spec.normalized) {
        const max=maxima[spec.componentType];
        if (!max) throw Error("Invalid normalized Draco component");
        for (let i=0;i<array.length;i++) array[i]=Math.max(-1,array[i]/max);
      }
      decoded[key]=new BufferAttribute(array,itemSize);
    }
    if (index) decoded.index=new BufferAttribute(index,1);
    return decoded;
  }
}
