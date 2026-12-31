import { BackendBuffers } from "./backend-buffers.js";
import { DataTexture, CubeTexture, NearestFilter, NearestMipmapNearestFilter, NearestMipmapLinearFilter,
  LinearMipmapLinearFilter } from "./render-target.js";
import { RepeatWrapping, MirroredRepeatWrapping, SRGBColorSpace } from "./core.js";
import { RedFormat, RGFormat, RGBFormat, FloatType, HalfFloatType, DepthStencilFormat, NeverCompare } from "./constants.js";

const components=t=>t.format===RedFormat ? 1 : t.format===RGFormat ? 2 : t.format===RGBFormat ? 3 : 4;
const precision=t=>t.type===FloatType ? 2 : t.type===HalfFloatType ? 1 : 0;
const arrays=[Uint8Array,Uint16Array,Float32Array];
const layered=t=>t.isArrayTexture || t.isDataArrayTexture || t.isCompressedArrayTexture;
const address=value=>value===RepeatWrapping ? "repeat" : value===MirroredRepeatWrapping ? "mirror-repeat" : "clamp-to-edge";
const compare=["never","less","equal","less-equal","greater","not-equal","greater-equal","always"];
const nearest=f=>f===NearestFilter || f===NearestMipmapNearestFilter || f===NearestMipmapLinearFilter;

function samplerOptions(t,comparison) {
  const depth=t.isDepthTexture && !comparison;
  const magFilter=depth || nearest(t.magFilter) ? "nearest" : "linear";
  const minFilter=depth || nearest(t.minFilter) ? "nearest" : "linear";
  const mipmapFilter=!depth && (t.minFilter===NearestMipmapLinearFilter ||
    t.minFilter===LinearMipmapLinearFilter) ? "linear" : "nearest";
  const options={addressModeU:address(t.wrapS),addressModeV:address(t.wrapT),addressModeW:address(t.wrapR),
    minFilter,magFilter,mipmapFilter};
  if (comparison) options.compare=compare[t.compareFunction-NeverCompare];
  if (minFilter==="linear" && magFilter==="linear" && mipmapFilter==="linear")
    options.maxAnisotropy=Math.min(16,Math.max(1,t.anisotropy || 1));
  return options;
}

function glInfo(gl,t) {
  const glTextureType=t.isCubeTexture ? gl.TEXTURE_CUBE_MAP : layered(t) ? gl.TEXTURE_2D_ARRAY :
    t.isData3DTexture ? gl.TEXTURE_3D : gl.TEXTURE_2D;
  if (t.isDepthTexture) {
    const stencil=t.format===DepthStencilFormat;
    return {glTextureType,glFormat:stencil ? gl.DEPTH_STENCIL : gl.DEPTH_COMPONENT,
      glType:stencil ? gl.UNSIGNED_INT_24_8 : t.type===FloatType ? gl.FLOAT : gl.UNSIGNED_INT,
      glInternalFormat:stencil ? gl.DEPTH24_STENCIL8 : t.type===FloatType ? gl.DEPTH_COMPONENT32F : gl.DEPTH_COMPONENT24};
  }
  const channels=components(t), kind=precision(t);
  const glType=[gl.UNSIGNED_BYTE,gl.HALF_FLOAT,gl.FLOAT][kind];
  const prefix=["","R","RG","RGB","RGBA"][channels];
  const glInternalFormat=!kind && channels===4 && t.colorSpace===SRGBColorSpace ? gl.SRGB8_ALPHA8 :
    gl[prefix+["8","16F","32F"][kind]];
  return {glTextureType,glFormat:channels===1 ? gl.RED : gl[prefix],glType,glInternalFormat};
}

async function readGL(gl,t,texture,x,y,w,h,face) {
  const prev=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const pack=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
  const fb=gl.createFramebuffer(),buffer=gl.createBuffer();
  const kind=precision(t), Type=arrays[kind],data=new Type(w*h*4);
  let sync;
  try {
    try {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb);
      if (t.isData3DTexture || layered(t))
        gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,texture,0,face);
      else gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,
        t.isCubeTexture ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+face : gl.TEXTURE_2D,texture,0);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
        throw Error("Texture is not readable as a color attachment");
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER,data.byteLength,gl.STREAM_READ);
      gl.readPixels(x,y,w,h,gl.RGBA,[gl.UNSIGNED_BYTE,gl.HALF_FLOAT,gl.FLOAT][kind],0);
      sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      gl.flush();
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,prev);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);
      gl.deleteFramebuffer(fb);
    }
    let status;
    while ((status=gl.clientWaitSync(sync,0,0))===gl.TIMEOUT_EXPIRED)
      await new Promise(done=>setTimeout(done,1));
    if (status===gl.WAIT_FAILED) throw Error("WebGL texture read failed");
    const prior=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,data);
    } finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER,prior); }
    const n=components(t);
    if (n===4) return data;
    const result=new Type(w*h*n);
    for (let i=0;i<result.length;i++) result[i]=data[Math.floor(i/n)*4+i%n];
    return result;
  } finally {
    if (sync) gl.deleteSync(sync);
    gl.deleteBuffer(buffer);
  }
}

async function readGPU(device,t,gpu,x,y,w,h,face) {
  const Type=arrays[precision(t)],n=components(t);
  const row=w*(n===3 ? 4 : n)*Type.BYTES_PER_ELEMENT;
  const pitch=Math.ceil(row/256)*256;
  const staging=device.createBuffer({size:pitch*h,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  try {
    const encoder=device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture:gpu,origin:[x,y,face]},
      {buffer:staging,bytesPerRow:pitch},[w,h,1]);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const mapped=new Uint8Array(staging.getMappedRange()),out=new Uint8Array(row*h);
    for (let i=0;i<h;i++) out.set(mapped.subarray(i*pitch,i*pitch+row),i*row);
    return new Type(out.buffer);
  } finally { staging.destroy(); }
}

function dimensions(texture,options) {
  const image=options.image ?? texture.image;
  const base=texture.isCubeTexture ? image?.[0]?.image ?? image?.[0] : image;
  const width=options.width ?? (base?.videoWidth || base?.displayWidth || base?.naturalWidth || base?.width || 1);
  const height=options.height ?? (base?.videoHeight || base?.displayHeight || base?.naturalHeight || base?.height || 1);
  const depth=texture.isCubeTexture ? 6 : options.depth ?? base?.depth ?? 1;
  if (![width,height,depth].every(n=>Number.isSafeInteger(n) && n>0))
    throw RangeError("Invalid texture dimensions");
  return {width,height,depth};
}

export class BackendTextures extends BackendBuffers {
  _samplers=new Map();
  _defaults=new Map();
  // Called by the renderer at allocation/replacement only. In particular,
  // get(texture) must describe the exact image that a material samples.
  _recordTexture(t,id,extent) {
    const info=this.get(t);
    Object.assign(info,extent ?? dimensions(t,{}),{id,initialized:true});
    if (this.gl) {
      Object.assign(info,glInfo(this.gl,t),{textureGPU:this.textureHandle(id)});
    } else if (this.device) {
      const gpu=this.gpuTextureHandle(id);
      if (!gpu) return;
      const {width,height,depthOrArrayLayers:depth,format,mipLevelCount,sampleCount,dimension,usage}=gpu;
      Object.assign(info,{texture:gpu,format,width,height,depth,textureDescriptorGPU:{
        size:{width,height,depthOrArrayLayers:depth},format,mipLevelCount,sampleCount,dimension,usage}});
    } else {
      const format=t.isDepthTexture ? "depth32float" : (components(t)===1 ? "r" : components(t)===2 ? "rg" : "rgba")+
        ["8unorm","16float","32float"][precision(t)];
      if (info.texture?.id!==id) info.texture={id,format};
      info.format=format;
    }
    return info;
  }
  createDefaultTexture(texture) {
    const key=[texture.isCubeTexture,texture.format,texture.type,texture.colorSpace].join("/");
    let fallback=this._defaults.get(key);
    if (!fallback) {
      const data=new arrays[precision(texture)](components(texture));
      if (texture.isCubeTexture) {
        fallback=new CubeTexture(Array.from({length:6},()=>({width:1,height:1,data})));
      } else fallback=new DataTexture(data,1,1);
      fallback.format=texture.format;
      fallback.type=texture.type;
      fallback.colorSpace=texture.colorSpace;
      fallback.minFilter=fallback.magFilter=NearestFilter;
      fallback.generateMipmaps=false;
      this.renderer._map(fallback,true);
      this._defaults.set(key,fallback);
    }
    Object.assign(this.get(texture),this.get(fallback),{isDefaultTexture:true});
  }
  createTexture(t,options={}) {
    this.activate();
    const info=this.get(t);
    if (info.initialized && !info.isDefaultTexture) return;
    delete info.isDefaultTexture;
    if (t.isExternalTexture) {
      if (this.gl) Object.assign(info,glInfo(this.gl,t),{textureGPU:t.sourceTexture});
      else Object.assign(info,{texture:t.sourceTexture,format:t.sourceTexture.format});
      Object.assign(info,dimensions(t,{image:t.sourceTexture}),{initialized:true,externalTexture:true});
      return;
    }
    if (t.isStorageTexture || t.isDepthTexture || t.isRenderTargetTexture || t.isFramebufferTexture ||
        t.isCompressedTexture || t.isCubeTexture || t.isVideoTexture) {
      const id=this.renderer._map(t,true);
      if (!id) this.createDefaultTexture(t);
      else if (!info.initialized) this._recordTexture(t,id);
      return;
    }
    this._dataImage(t,options,true);
  }
  _dataImage(t,options,blank) {
    // createTexture may be called before updateTexture for an already
    // uploaded clone. A blank allocation would hide its resident copy.
    const source=options.image ?? t.image;
    if (this.renderer._residentTexture(t,source)) return;
    if (blank && source?.data?.length && this.renderer._shareTexture(t,source,"data")) return;
    const extent=dimensions(t,options);
    const image=blank ? {...extent,data:null} : options.image ?? t.image;
    const upload=Object.create(t,{image:{value:image},mipmaps:{value:blank ? [] : t.mipmaps}});
    if (blank) {
      upload.updateRanges=[];
      upload.layerUpdates=new Set();
      if (options.levels>1) upload.generateMipmaps=true;
    }
    const version=t.source?.version ?? t.version;
    const {id}=this.renderer._resource(t,"data",blank ? -1 : version,(id,old)=>
      this.dataTexture(id,upload,old?.count,t.colorSpace===SRGBColorSpace), image, !blank);
    if (blank || image!==t.image) this._recordTexture(t,id,extent);
  }
  updateTexture(t,options={}) {
    if (t.isRenderTargetTexture || t.isExternalTexture) return;
    this.activate();
    if (t.isDataTexture || t.isDataArrayTexture || t.isData3DTexture || options.image?.data) {
      this._dataImage(t,options,false);
      return;
    }
    const entry=this.renderer.resources.get(t);
    for (const slot of entry?.slots.values() ?? []) slot.version=-1;
    this.renderer._map(t,true);
  }
  destroyTexture(texture) {
    const renderer=this.renderer;
    if (texture.renderTarget) renderer.targets.get(texture.renderTarget)?.free();
    else renderer.resources.get(texture)?.free();
    this.delete(texture);
  }
  generateMipmaps(texture) {
    if (texture.isDepthTexture) throw TypeError("Depth textures have no color mipmaps");
    const id=this.get(texture).id ?? this.renderer._map(texture,true);
    if (!id) throw Error("Texture is not initialized");
    this.cubeMipmaps(id);
    this._recordTexture(texture,id);
  }
  updateSampler(binding) {
    if (this.isWebGLBackend) return "";
    const t=binding.texture;
    const comparison=t.isDepthTexture && t.compareFunction!=null && binding.textureNode?.isSampleCompare?.() &&
      this.hasCompatibility("depthTextureCompare");
    const key=[t.minFilter,t.magFilter,t.wrapS,t.wrapT,t.wrapR || 0,t.anisotropy,+!!t.isDepthTexture,
      comparison ? t.compareFunction : 0].join("-");
    const record=this.get(binding);
    if (record.samplerKey===key) return key;
    this.destroySampler(binding);
    let entry=this._samplers.get(key);
    if (!entry) {
      const descriptor=samplerOptions(t,comparison);
      const sampler=this.device ? this.device.createSampler(descriptor) : descriptor;
      this._samplers.set(key,entry={sampler,count:0});
    }
    entry.count++;
    record.sampler=entry.sampler;
    record.samplerKey=key;
    return key;
  }
  destroySampler(binding) {
    if (!this.has(binding)) return;
    const record=this.get(binding);
    const entry=this._samplers.get(record.samplerKey);
    if (entry && --entry.count===0) this._samplers.delete(record.samplerKey);
    delete record.sampler;
    delete record.samplerKey;
  }
  async copyTextureToBuffer(t,x,y,w,h,face=0) {
    this.activate();
    if (t.isCompressedTexture || t.isDepthTexture) throw TypeError("Expected an uncompressed color texture");
    const info=this.get(t);
    if (!info.initialized) this.createTexture(t);
    const {width,height,depth}=info;
    if (![x,y,w,h,face].every(Number.isSafeInteger) || x<0 || y<0 || w<=0 || h<=0 ||
        x+w>width || y+h>height || face<0 || face>=depth) throw RangeError("Texture read out of range");
    if (t.renderTarget && !info.externalTexture) {
      const index=t.renderTarget.textures.indexOf(t);
      return this.renderer.readRenderTargetPixelsAsync(t.renderTarget,x,y,w,h,index,face,0);
    }
    if (this.gl) return readGL(this.gl,t,info.textureGPU,x,y,w,h,face);
    if (this.device) {
      this.end();
      return readGPU(this.device,t,info.texture,x,y,w,h,face);
    }
    const n=components(t);
    return this.readTexture(info.id,x,y,w,h,face,n===3 ? 4 : n,precision(t));
  }
}
