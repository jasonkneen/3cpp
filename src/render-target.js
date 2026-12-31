import { CubeReflectionMapping } from "./constants.js";
// Texture and target descriptors are also used by the standalone TSL entry.
// Their GPU allocations belong to the renderer that first binds them.
import { MathUtils, Matrix3, Vector2 } from "./math.js";
import { ImageUtils } from "./image-utils.js";
import { Events } from "./geometry.js";
import { Vector4 } from "./spatial.js";
import { DepthFormat, DepthStencilFormat, UnsignedIntType } from "./constants.js";

export const RGBAFormat = 1023,
  UnsignedByteType = 1009,
  NearestFilter = 1003,
  NearestMipmapNearestFilter = 1004,
  NearestMipmapLinearFilter = 1005,
  LinearFilter = 1006,
  LinearMipmapNearestFilter = 1007,
  LinearMipmapLinearFilter = 1008,
  UVMapping = 300,
  ClampToEdgeWrapping = 1001;
let nextTextureId = 0;

function wrapUv(value,mode) {
  if (value>=0 && value<=1) return value;
  if (mode===ClampToEdgeWrapping) return value<0 ? 0 : 1;
  if (mode===1000) return value-Math.floor(value);
  if (mode===1002) return Math.floor(value)&1 ? Math.ceil(value)-value : value-Math.floor(value);
  return value;
}

// A texture view owns its sampler and transform, while clones share pixels.
export class Source {
  isSource = true;
  id = nextTextureId++;
  uuid = MathUtils.generateUUID();
  version = 0;
  dataReady = true;
  constructor(data = null) {
    this.data = data;
  }
  set needsUpdate(value) {
    if (value) this.version++;
  }
  toJSON(meta) {
    const serialize = value => {
      const image = value?.isDataTexture ? value.image : value;
      if (!image) return "";
      if (ArrayBuffer.isView(image.data)) return {
        type:image.data.constructor.name,data:Array.from(image.data),
        width:image.width,height:image.height,...(image.depth ? {depth:image.depth} : {}),
      };
      return ImageUtils.getDataURL(image);
    };
    const images = meta && typeof meta === "object" ? (meta.images ??= Object.create(null)) : null;
    if (images && Object.hasOwn(images,this.uuid)) return images[this.uuid];
    const result = {uuid:this.uuid,url:Array.isArray(this.data) ? this.data.map(serialize) : serialize(this.data)};
    if (images) images[this.uuid] = result;
    return result;
  }
  getSize(target) {
    const image = this.data?.[0] ?? this.data;
    const w = image?.videoWidth ?? image?.width ?? 0;
    const h = image?.videoHeight ?? image?.height ?? 0;
    return target.isVector3 ? target.set(w, h, image?.depth ?? 0) : target.set(w, h);
  }
}
export { Source as TextureSource };
export class Texture extends Events {
  id = nextTextureId++;
  get uuid() {
    return (this._uuid ??= MathUtils.generateUUID());
  }
  set uuid(v) {
    this._uuid = v;
  }
  source = new Source();
  get image() {
    return this.source.data;
  }
  set image(image) {
    this.source.data = image;
  }
  matrix = new Matrix3();
  channel = 0;
  unpackAlignment = 4;
  premultiplyAlpha = false;
  internalFormat = null;
  mipmapsAutoUpdate = true;
  isPMREMTexture = false;
  pmremVersion = 0;
  set needsPMREMUpdate(value) {
    if (value) this.pmremVersion++;
  }
  onUpdate = null;
  updateRanges = [];
  addUpdateRange(start,count) { this.updateRanges.push({start,count}); }
  clearUpdateRanges() { this.updateRanges.length = 0; }
  setValues(values) {
    for (const [key,value] of Object.entries(values ?? {})) {
      const previous = this[key];
      if (value===undefined || previous===undefined || typeof previous==="function") continue;
      if ((previous?.isVector2 && value?.isVector2) ||
          (previous?.isVector3 && value?.isVector3) ||
          (previous?.isMatrix3 && value?.isMatrix3)) previous.copy(value);
      else this[key] = value;
    }
  }
  transformUv(uv) {
    if (this.mapping!==UVMapping) return uv;
    uv.applyMatrix3(this.matrix);
    uv.x = wrapUv(uv.x,this.wrapS);
    uv.y = wrapUv(uv.y,this.wrapT);
    if (this.flipY) uv.y = 1-uv.y;
    return uv;
  }
  mapping = UVMapping;
  rotation = 0;
  matrixAutoUpdate = true;
  updateMatrix() {
    const { x: u, y: v } = this.center,
      { x: s, y: t } = this.repeat,
      c = Math.cos(this.rotation),
      r = Math.sin(this.rotation);
    this.matrix.elements = [
      s * c,
      -t * r,
      0,
      s * r,
      t * c,
      0,
      u + this.offset.x - s * (c * u + r * v),
      v + this.offset.y + t * (r * u - c * v),
      1,
    ];
  }
  clone() {
    return new this.constructor().copy(this);
  }
  copy(source) {
    const { id, _uuid, version, ...fields } = source;
    Object.assign(this, fields);
    for (const key of ["repeat", "center", "offset", "matrix"])
      this[key] = source[key].clone();
    this.userData = { ...source.userData };
    this.mipmaps = source.mipmaps.slice();
    this.updateRanges = [];
    this.needsUpdate = true;
    return this;
  }
  toJSON(meta) {
    const textures = meta && typeof meta === "object" ? (meta.textures ??= Object.create(null)) : null;
    if (textures && Object.hasOwn(textures,this.uuid)) return textures[this.uuid];
    const result = {metadata:{type:"Texture",version:4.6,generator:"3cpp"},
      uuid:this.uuid,name:this.name,image:this.source.toJSON(meta).uuid,mapping:this.mapping,
      channel:this.channel,repeat:this.repeat.toArray(),offset:this.offset.toArray(),
      center:this.center.toArray(),rotation:this.rotation,wrap:[this.wrapS,this.wrapT],
      format:this.format,internalFormat:this.internalFormat,type:this.type,colorSpace:this.colorSpace,
      minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,
      generateMipmaps:this.generateMipmaps,premultiplyAlpha:this.premultiplyAlpha,
      unpackAlignment:this.unpackAlignment};
    if (this.isDataArrayTexture) result.isDataArrayTexture = true;
    if (this.isData3DTexture) result.isData3DTexture = true;
    if (Object.keys(this.userData).length) result.userData = this.userData;
    if (textures) textures[this.uuid] = result;
    return result;
  }
  repeat = new Vector2(1, 1);
  offset = new Vector2();
  center = new Vector2();
  userData = {};
  name = "";
  colorSpace = "";
  anisotropy = 1;
  mipmaps = [];
  generateMipmaps = true;
  isTexture = true;
  minFilter = LinearMipmapLinearFilter;
  magFilter = LinearFilter;
  wrapS = ClampToEdgeWrapping;
  wrapT = ClampToEdgeWrapping;
  version = 0;
  format = RGBAFormat;
  type = UnsignedByteType;
  flipY = true;
  constructor(
    image,
    mapping,
    wrapS,
    wrapT,
    magFilter,
    minFilter,
    format,
    type,
    anisotropy,
    colorSpace,
  ) {
    super();
    this.image = image;
    this._take({
      mapping,
      wrapS,
      wrapT,
      magFilter,
      minFilter,
      format,
      type,
      anisotropy,
      colorSpace,
    });
  }
  // Sets the options a constructor was given and leaves the rest at their
  // defaults. A subclass with its own default filters has to call this again,
  // because its fields are set after this class's constructor has run.
  _take(options) {
    for (const name in options)
      if (options[name] !== undefined) this[name] = options[name];
  }
  set needsUpdate(v) {
    if (!v) return;
    this.version++;
    // Baked material clones share the image but have separate transforms.
    // Invalidate their GPU uploads when the loader replaces a placeholder.
    this.source.version = (this.source.version ?? 0) + 1;
  }
}
export class DataTexture extends Texture {
  unpackAlignment = 1;
  minFilter = NearestFilter;
  magFilter = NearestFilter;
  generateMipmaps = false;
  flipY = false;
  isDataTexture = true;
  constructor(
    data,
    width,
    height,
    format,
    type,
    mapping,
    wrapS,
    wrapT,
    magFilter,
    minFilter,
    anisotropy,
    colorSpace,
  ) {
    super({ data, width, height });
    this._take({
      format,
      type,
      mapping,
      wrapS,
      wrapT,
      magFilter,
      minFilter,
      anisotropy,
      colorSpace,
    });
  }
}
// Six distinct images, one per cube face, in three's +X,-X,+Y,-Y,+Z,-Z
// order - not the atlas WebGLCubeRenderTarget captures into (resources.js).
export class CubeTexture extends Texture {
  isCubeTexture = true;
  flipY = false;
  constructor(images = [], mapping = CubeReflectionMapping, ...options) {
    super(images,mapping,...options);
  }
  get images() {
    return this.image;
  }
  set images(v) {
    this.image = v;
  }
}

// Backing storage is allocated when the renderer first copies into it.
export class FramebufferTexture extends Texture {
  isFramebufferTexture = true;
  magFilter = NearestFilter;
  minFilter = NearestFilter;
  generateMipmaps = false;
  constructor(width, height) {
    super({ width, height });
    this.needsUpdate = true;
  }
}

export class DepthTexture extends Texture {
  isDepthTexture = true;
  constructor(width, height, type = UnsignedIntType, mapping, wrapS, wrapT,
              magFilter = NearestFilter, minFilter = NearestFilter, anisotropy, format = DepthFormat, depth = 1) {
    if (format !== DepthFormat && format !== DepthStencilFormat)
      throw new TypeError("DepthTexture requires DepthFormat or DepthStencilFormat");
    super({ width, height, depth }, mapping, wrapS, wrapT, magFilter, minFilter,
      format, type, anisotropy);
    this.compareFunction = null;
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
const targetDefaults = {
  depthBuffer:true,stencilBuffer:false,samples:0,
  resolveColorBuffer:true,resolveDepthBuffer:true,resolveStencilBuffer:true,
  storeMultisampledColorBuffer:true,storeMultisampledDepthBuffer:true,storeMultisampledStencilBuffer:true,
  multiview:false,useArrayDepthTexture:false,
};
export class WebGLRenderTarget extends Events {
  isRenderTarget = true;
  isWebGLRenderTarget = true;
  constructor(width = 1, height = 1, options = {}) {
    super();
    this.width = width;
    this.height = height;
    this.depth = options.depth ?? 1;
    this.texture = Object.assign(new Texture({ width, height, depth:this.depth }), {
      wrapS: options.wrapS ?? ClampToEdgeWrapping,
      wrapT: options.wrapT ?? ClampToEdgeWrapping,
      anisotropy: options.anisotropy ?? 1,
      internalFormat: options.internalFormat ?? null,
      isRenderTargetTexture: true,
      flipY: false,
      type: options.type ?? UnsignedByteType,
      format: options.format ?? RGBAFormat,
      minFilter: options.minFilter ?? LinearFilter,
      magFilter: options.magFilter ?? LinearFilter,
      colorSpace: options.colorSpace ?? "",
      generateMipmaps: options.generateMipmaps ?? false,
    });
    this.viewport = new Vector4(0, 0, width, height);
    this.scissor = this.viewport.clone();
    this.scissorTest = false;
    if (!Number.isInteger(options.count ?? 1) || options.count < 1 || options.count > 8)
      throw new RangeError("A render target supports 1 to 8 color attachments");
    this.textures = [this.texture];
    for (let i = 1; i < (options.count ?? 1); i++) {
      const extra = this.texture.clone();
      extra.source = new Source({ width, height, depth:this.depth });
      this.textures.push(extra);
    }
    for (const texture of this.textures) texture.renderTarget = this;
    this.depthTexture = options.depthTexture ?? null;
    if (this.depthTexture) {
      this.depthTexture.isRenderTargetTexture = true;
      this.depthTexture.renderTarget = this;
    }
    for (const [key,value] of Object.entries(targetDefaults)) this[key] = options[key] ?? value;
  }
  clone() {
    return new this.constructor().copy(this);
  }
  copy(source) {
    if (source===this) return this;
    // Release any attached framebuffers before replacing their texture list.
    this.dispose();
    for (const key of ["width","height","depth","scissorTest",...Object.keys(targetDefaults)])
      this[key] = source[key];
    this.viewport.copy(source.viewport);
    this.scissor.copy(source.scissor);
    const attachment = texture=>{
      const result = texture.clone(), image = texture.image;
      result.source = new Source(Array.isArray(image) ? image.map(face=>({...face})) : {...image});
      result.isRenderTargetTexture = true;
      result.renderTarget = this;
      return result;
    };
    this.textures = source.textures.map(attachment);
    this.texture = this.textures[0];
    const depth = source.depthTexture;
    this.depthTexture = depth?.renderTarget===source ? attachment(depth) : depth;
    return this;
  }
  setSize(width, height, depth = 1) {
    if (this.width === width && this.height === height && this.depth === depth)
      return;
    this.viewport.set(0, 0, width, height);
    this.scissor.copy(this.viewport);
    Object.assign(this, { width, height, depth });
    for (const t of [...this.textures, this.depthTexture])
      if (t && !Array.isArray(t.image)) Object.assign(t.image, { width, height, depth });
    this.dispose();
  }
}

export class WebGLCubeRenderTarget extends WebGLRenderTarget {
  isWebGLCubeRenderTarget = true;
  constructor(size = 1, options = {}) {
    super(size, size, options);
    Object.assign(this.texture, {
      isCubeTexture: true,
      mapping: CubeReflectionMapping,
      image: Array.from({ length: 6 }, () => ({ width: size, height: size })),
    });
  }
  clear(renderer, color = true, depth = true, stencil = true) {
    const old = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    try {
      for (let i = 0; i < 6; ++i) {
        renderer.setRenderTarget(this,i);
        renderer.clear(color,depth,stencil);
      }
    } finally {
      renderer.setRenderTarget(old,face,mip);
    }
  }
  fromEquirectangularTexture(renderer, texture) {
    const changed = this.texture.type !== texture.type;
    this.texture.type = texture.type;
    this.texture.colorSpace = texture.colorSpace;
    this.texture.minFilter = texture.minFilter;
    this.texture.magFilter = texture.magFilter;
    if (changed) this.dispose();
    renderer._captureCubeBackground(this,texture);
    return this;
  }
  setSize(size) {
    super.setSize(size, size);
    for (const face of this.texture.image)
      Object.assign(face, { width: size, height: size });
  }
}
export class CubeRenderTarget extends WebGLCubeRenderTarget {
  isCubeRenderTarget = true;
}
