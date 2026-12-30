import { Texture, LinearFilter, RGBAFormat, UnsignedByteType } from "./render-target.js";
import { FileLoader, Loader } from "./loaders.js";
import { TextureUtils } from "./utils.js";
import { SRGBColorSpace } from "./core.js";
import * as C from "./constants.js";

export class CompressedTexture extends Texture {
  isCompressedTexture = true;
  constructor(mipmaps = [], width, height, format, type, mapping, wrapS, wrapT,
              magFilter, minFilter, anisotropy, colorSpace) {
    super({width,height},mapping,wrapS,wrapT,magFilter,minFilter,format,type,anisotropy,colorSpace);
    this.mipmaps = mipmaps;
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
export class CompressedCubeTexture extends CompressedTexture {
  isCompressedCubeTexture = true;
  isCubeTexture = true;
  constructor(images = [], format, type) {
    super([],images[0]?.width,images[0]?.height,format,type,C.CubeReflectionMapping);
    this.image = images;
  }
  get images() { return this.image; }
  set images(value) { this.image = value; }
}
export class CompressedArrayTexture extends CompressedTexture {
  isCompressedArrayTexture = true;
  layerUpdates = new Set();
  constructor(mipmaps,width,height,depth,format,type) {
    super(mipmaps,width,height,format,type);
    this.image.depth = depth;
    this.wrapR = this.wrapS;
  }
  copy(source) {
    super.copy(source);
    this.layerUpdates = new Set(source.layerUpdates);
    return this;
  }
  addLayerUpdate(layer) {
    if (!Number.isInteger(layer) || layer < 0 || layer >= this.image.depth)
      throw RangeError("Invalid compressed layer " + layer);
    this.layerUpdates.add(layer);
  }
  clearLayerUpdates() { this.layerUpdates.clear(); }
}

function dimensions(width,height,levels) {
  if (![width,height,levels].every(n=>Number.isInteger(n) && n > 0) ||
      width > 32768 || height > 32768 || levels > 1 + Math.floor(Math.log2(Math.max(width,height))))
    throw RangeError("Invalid texture dimensions or mip count");
}

// A block upload always contains one whole mip of one layer. Its pitch is
// measured in blocks on the GPU, even for a final level smaller than a block.
export function submitBlocks(wasm,copy,id,t,how,srgb,previous) {
  const cube = !!t.isCubeTexture;
  const faces = cube ? t.image : [t];
  const {width,height,depth = 1} = cube ? t.image[0] : t.image;
  const levels = faces[0].mipmaps.length;
  dimensions(width,height,levels);
  if (cube && (faces.length !== 6 || width !== height)) throw Error("Expected six square faces");
  if (!Number.isInteger(depth) || depth < 1 || depth > 2048) throw RangeError("Invalid texture layers");
  const format = t.format;
  if (format === RGBAFormat && t.type !== UnsignedByteType)
    throw TypeError("Uncompressed block uploads require RGBA8");
  const layout = [width,height,depth,levels,format,cube,srgb,how].join("/");
  const partial = t.layerUpdates?.size && previous?.layout === layout;
  const uploads = [];
  for (const [face,item] of faces.entries()) {
    if (item.mipmaps.length !== levels) throw Error("Inconsistent cubemap mip count");
    for (const [level,mip] of item.mipmaps.entries()) {
      const w = Math.max(1,width >> level), h = Math.max(1,height >> level);
      const stride = TextureUtils.getByteLength(w,h,format,t.type);
      if (mip.width !== w || mip.height !== h || !ArrayBuffer.isView(mip.data) ||
          mip.data.byteLength !== stride * depth)
        throw RangeError("Invalid block data at mip " + level);
      for (let layer = 0; layer < depth; ++layer) {
        if (partial && !t.layerUpdates.has(layer)) continue;
        const bytes = new Uint8Array(mip.data.buffer,mip.data.byteOffset+layer*stride,stride);
        uploads.push({level,slice:cube ? face : layer,w,h,bytes});
      }
    }
  }
  const stored = partial ? previous.stored :
    wasm._blockTexture(id,width,height,depth,levels,format,how,cube,srgb);
  if (!stored) throw Error("This GPU cannot sample compressed texture format " + format);
  for (const {level,slice,w,h,bytes} of uploads) {
    const p = copy(bytes);
    try {
      if (!wasm._blockLevel(id,level,slice,w,h,format,stored,p,bytes.length))
        throw Error("Invalid compressed texture level " + level);
    } finally { wasm._free(p); }
  }
  t.clearLayerUpdates?.();
  return {layout,stored};
}

export class CompressedTextureLoader extends Loader {
  load(url,onLoad,onProgress,onError) {
    const separate = Array.isArray(url);
    const out = separate ? new CompressedCubeTexture() : new CompressedTexture();
    const file = new FileLoader(this.manager).setPath(this.path).setResponseType("arraybuffer")
      .setWithCredentials(this.withCredentials).setRequestHeader(this.requestHeader)
      .setCache(this.cache).setPriority(this.priority);
    const load = async () => {
      const urls = separate ? url : [url];
      if (separate && urls.length !== 6) throw Error("Expected six cubemap URLs");
      const results = await Promise.all(urls.map(async u=>this.parse(await file.loadAsync(u,onProgress),true)));
      const first = results[0];
      const {width,height,format,isCubemap,mipmaps} = first;
      const levels = first.mipmapCount ?? mipmaps.length / (isCubemap ? 6 : 1);
      dimensions(width,height,levels);
      out.format = format;
      if (first.type != null) out.type = first.type;
      if (first.colorSpace) out.colorSpace = first.colorSpace;
      if (levels === 1) out.minFilter = LinearFilter;
      if (separate || isCubemap) {
        if (width !== height || results.some(r=>r.width !== width || r.height !== height ||
            r.format !== format || r.mipmaps.length !== levels*(separate ? 1 : 6)))
          throw Error("Inconsistent compressed cubemap");
        out.isCubeTexture = out.isCompressedCubeTexture = true;
        out.mapping = C.CubeReflectionMapping;
        out.image = Array.from({length:6},(_,i)=>({width,height,format,
          mipmaps:separate ? results[i].mipmaps : mipmaps.slice(i*levels,(i+1)*levels)}));
      } else {
        out.image = {width,height};
        out.mipmaps = mipmaps;
      }
      out.needsUpdate = true;
      return out;
    };
    load().then(onLoad,e => {
      if (onError) onError(e);
      else console.error(e);
    });
    return out;
  }
}

// DDS stores all levels of each face together. A DX10 header uses DXGI
// formats and a separate cube flag. Legacy FourCC files use the caps mask.
const legacy = {
  DXT1:C.RGBA_S3TC_DXT1_Format, DXT3:C.RGBA_S3TC_DXT3_Format, DXT5:C.RGBA_S3TC_DXT5_Format,
  ATI1:C.RED_RGTC1_Format, BC4U:C.RED_RGTC1_Format, BC4S:C.SIGNED_RED_RGTC1_Format,
  ATI2:C.RED_GREEN_RGTC2_Format, BC5U:C.RED_GREEN_RGTC2_Format, BC5S:C.SIGNED_RED_GREEN_RGTC2_Format,
  ETC1:C.RGB_ETC1_Format,
};
const dxgi = {
  28:RGBAFormat,29:RGBAFormat,71:legacy.DXT1,72:legacy.DXT1,74:legacy.DXT3,75:legacy.DXT3,
  77:legacy.DXT5,78:legacy.DXT5,80:legacy.BC4U,81:legacy.BC4S,83:legacy.BC5U,84:legacy.BC5S,
  95:C.RGB_BPTC_UNSIGNED_Format,96:C.RGB_BPTC_SIGNED_Format,98:C.RGBA_BPTC_Format,99:C.RGBA_BPTC_Format,
};
export class DDSLoader extends CompressedTextureLoader {
  parse(buffer,loadMipmaps = true) {
    const view = new DataView(buffer);
    const word = offset => view.getUint32(offset,true);
    if (buffer.byteLength < 128 || word(0) !== 0x20534444 || word(4) !== 124 || word(76) !== 32)
      throw Error("Invalid DDS header");
    const width = word(16), height = word(12);
    const count = word(8) & 0x20000 ? Math.max(1,word(28)) : 1;
    dimensions(width,height,count);
    const code = String.fromCharCode(...new Uint8Array(buffer,84,4));
    const ext = code === "DX10";
    if (ext && (buffer.byteLength < 148 || word(132) !== 3 || word(140) !== 1))
      throw Error("Only 2D DDS images and single cubemaps are supported");
    const isCubemap = ext ? !!(word(136)&4) : !!(word(112)&512);
    if (!ext && isCubemap && (word(112)&0xfc00) !== 0xfc00) throw Error("Incomplete DDS cubemap");
    const raw = !ext && (word(80)&64) && word(88) === 32;
    const format = raw ? RGBAFormat : ext ? dxgi[word(128)] : legacy[code];
    if (!format) throw Error("Unsupported DDS format " + (ext ? word(128) : code));
    const result = {width,height,format,isCubemap,mipmapCount:loadMipmaps ? count : 1,mipmaps:[]};
    if (ext && [29,72,75,78,99].includes(word(128))) result.colorSpace = SRGBColorSpace;
    let offset = ext ? 148 : 128;
    for (let face=0; face<(isCubemap ? 6 : 1); ++face) {
      for (let level=0; level<count; ++level) {
        const w = Math.max(1,width>>level), h = Math.max(1,height>>level);
        const size = TextureUtils.getByteLength(w,h,format,UnsignedByteType);
        if (offset+size > buffer.byteLength) throw RangeError("Truncated DDS at mip " + level);
        let data = new Uint8Array(buffer,offset,size);
        if (raw) {
          const dst = new Uint8Array(size);
          const lanes = [92,96,100,104].map(i=>[255,65280,16711680,4278190080].indexOf(word(i)));
          if (lanes.slice(0,3).includes(-1)) throw Error("Unsupported DDS color masks");
          for (let i=0; i<size; i+=4)
            for (let j=0; j<4; j++) dst[i+j] = lanes[j]<0 ? 255 : data[i+lanes[j]];
          data = dst;
        }
        if (loadMipmaps || level === 0) result.mipmaps.push({data,width:w,height:h});
        offset += size;
      }
    }
    return result;
  }
}

const magic = [0xab,0x4b,0x54,0x58,0x20,0x31,0x31,0xbb,0x0d,0x0a,0x1a,0x0a];
export class KTXLoader extends CompressedTextureLoader {
  parse(buffer,loadMipmaps = true) {
    if (buffer.byteLength < 64 || magic.some((b,i)=>new Uint8Array(buffer)[i] !== b))
      throw Error("Invalid KTX header");
    const view = new DataView(buffer), little = view.getUint32(12,true) === 0x04030201;
    const word = offset=>view.getUint32(offset,little);
    if (word(12)!==0x04030201 || word(16) || word(24) || word(44) || word(48))
      throw Error("Expected a compressed 2D KTX image");
    const width = word(36), height = word(40), faces = word(52), count = Math.max(1,word(56));
    dimensions(width,height,count);
    if (faces !== 1 && faces !== 6) throw Error("Invalid KTX face count");
    let format = word(28), colorSpace = "";
    if (format >= 0x8c4c && format <= 0x8c4f) { format -= 0x85c; colorSpace = SRGBColorSpace; }
    if (format >= 37840 && format <= 37853) { format -= 32; colorSpace = SRGBColorSpace; }
    if ([36493,37493,37497].includes(format)) { format--; colorSpace = SRGBColorSpace; }
    const planes = Array.from({length:faces},()=>[]);
    let offset = 64 + word(60);
    for (let level=0; level<count; ++level) {
      const size = word(offset); offset += 4;
      const w = Math.max(1,width>>level), h = Math.max(1,height>>level);
      if (size !== TextureUtils.getByteLength(w,h,format,UnsignedByteType))
        throw Error("Unexpected KTX image size");
      for (const plane of planes) {
        if (offset+size > buffer.byteLength) throw RangeError("Truncated KTX image");
        if (!level || loadMipmaps) plane.push({data:new Uint8Array(buffer,offset,size),width:w,height:h});
        offset += Math.ceil(size/4)*4;
      }
    }
    return {width,height,format,colorSpace,isCubemap:faces===6,mipmapCount:planes[0].length,mipmaps:planes.flat()};
  }
}
