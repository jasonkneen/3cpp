// Texture and target descriptors are also used by the standalone TSL entry.
// Their GPU allocations belong to the renderer that first binds them.
import { MathUtils, Matrix3, Vector2 } from "./math.js";
import { ImageUtils } from "./image-utils.js";
import { Events } from "./geometry.js";
import { Vector4 } from "./spatial.js";
import { DepthFormat, DepthStencilFormat, UnsignedIntType } from "./constants.js";

export const RGBAFormat = 1023,
  UnsignedByteType = 1009,
  LinearFilter = 1006,
  LinearMipmapLinearFilter = 1008,
  UVMapping = 300,
  ClampToEdgeWrapping = 1001;
let nextTextureId = 0;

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
export class DepthTexture extends Texture {
  isDepthTexture = true;
  constructor(width, height, type = UnsignedIntType, mapping, wrapS, wrapT,
              magFilter = 1003, minFilter = 1003, anisotropy, format = DepthFormat, depth = 1) {
    if (format !== DepthFormat && format !== DepthStencilFormat)
      throw new TypeError("DepthTexture requires DepthFormat or DepthStencilFormat");
    super({ width, height, depth }, mapping, wrapS, wrapT, magFilter, minFilter,
      format, type, anisotropy);
    this.compareFunction = null;
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
export class WebGLRenderTarget extends Events {
  isRenderTarget = true;
  isWebGLRenderTarget = true;
  constructor(width = 1, height = 1, options = {}) {
    super();
    this.width = width;
    this.height = height;
    this.depth = 1;
    this.texture = Object.assign(new Texture({ width, height }), {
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
      extra.source = new this.texture.source.constructor({ width, height });
      this.textures.push(extra);
    }
    for (const texture of this.textures) texture.renderTarget = this;
    this.depthTexture = options.depthTexture ?? null;
    if (this.depthTexture) {
      this.depthTexture.isRenderTargetTexture = true;
      this.depthTexture.renderTarget = this;
    }
    this.depthBuffer = options.depthBuffer ?? true;
    this.stencilBuffer = options.stencilBuffer ?? false;
    this.samples = options.samples ?? 0;
  }
  clone() {
    const options = {
      ...this.texture,
      count: this.textures.length,
      depthBuffer: this.depthBuffer,
      stencilBuffer: this.stencilBuffer,
      samples: this.samples,
      depthTexture: this.depthTexture?.clone(),
    };
    if (options.depthTexture) options.depthTexture.source = new Source({ width:this.width, height:this.height });
    const t = this.isRenderTarget3D || this.isWebGLArrayRenderTarget
      ? new this.constructor(this.width, this.height, this.depth, options)
      : this.isWebGLCubeRenderTarget ? new this.constructor(this.width,options)
      : new this.constructor(this.width, this.height, options);
    for (let i=0; i<this.textures.length; ++i) t.textures[i].name = this.textures[i].name;
    for (let i=1; i<this.textures.length; i++) {
      const { type, format, colorSpace, minFilter, magFilter } = this.textures[i];
      Object.assign(t.textures[i], { type, format, colorSpace, minFilter, magFilter });
    }
    t.viewport.copy(this.viewport);
    t.scissor.copy(this.scissor);
    t.scissorTest = this.scissorTest;
    return t;
  }
  setSize(width, height, depth = 1) {
    if (this.width === width && this.height === height && this.depth === depth)
      return;
    this.viewport.set(0, 0, width, height);
    this.scissor.copy(this.viewport);
    Object.assign(this, { width, height, depth });
    for (const t of [...this.textures, this.depthTexture])
      if (t) Object.assign(t.image, { width, height, depth });
    this.dispose();
  }
}
