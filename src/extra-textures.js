// RenderTarget3D (core/RenderTarget3D.js) and CubeDepthTexture
// (textures/CubeDepthTexture.js) and VideoFrameTexture
// (textures/VideoFrameTexture.js) from three 0.188, built on this repo's
// existing WebGLRenderTarget/DepthTexture/VideoTexture/Data3DTexture
// classes rather than on three's own RenderTarget/Texture base, since
// those already carry everything these three need (a textures array,
// setSize with a depth argument, and settable mapping/wrapS/wrapT/
// filter/anisotropy/format defaults).
import { DataArrayTexture, Data3DTexture, DepthTexture, WebGLRenderTarget } from "./resources.js";
import { VideoTexture } from "./textures.js";
import { ClampToEdgeWrapping, NearestFilter } from "./core.js";
import { CubeReflectionMapping, UnsignedIntType, DepthFormat } from "./constants.js";

class LayeredTarget extends WebGLRenderTarget {
  constructor(TextureClass, width = 1, height = 1, depth = 1, options = {}) {
    if (!Number.isInteger(depth) || depth < 1) throw RangeError("Invalid render target depth");
    super(width, height, options);
    this.depth = depth;
    // WebGLRenderTarget's own constructor already applied width/height/
    // type/format/colorSpace/generateMipmaps from options to this.texture;
    // carry those same settings onto the 3D texture replacing it.
    this.textures = this.textures.map((old) =>
      Object.assign(new TextureClass(null, width, height, depth), {
        isRenderTargetTexture: true,
        renderTarget: this,
        wrapS: old.wrapS,
        wrapT: old.wrapT,
        wrapR: options.wrapR ?? old.wrapS,
        anisotropy: old.anisotropy,
        internalFormat: old.internalFormat,
        type: old.type,
        format: old.format,
        minFilter: old.minFilter,
        magFilter: old.magFilter,
        colorSpace: old.colorSpace,
        generateMipmaps: old.generateMipmaps,
      }),
    );
    this.texture = this.textures[0];
  }
}

export class RenderTarget3D extends LayeredTarget {
  isRenderTarget3D = true;
  constructor(...args) { super(Data3DTexture, ...args); }
}

export class WebGLArrayRenderTarget extends LayeredTarget {
  isWebGLArrayRenderTarget = true;
  constructor(...args) { super(DataArrayTexture, ...args); }
}

export class WebGL3DRenderTarget extends RenderTarget3D {
  isWebGL3DRenderTarget = true;
}

export class CubeDepthTexture extends DepthTexture {
  isCubeDepthTexture = true;
  isCubeTexture = true;
  constructor(
    size,
    type = UnsignedIntType,
    mapping = CubeReflectionMapping,
    wrapS = ClampToEdgeWrapping,
    wrapT = ClampToEdgeWrapping,
    magFilter = NearestFilter,
    minFilter = NearestFilter,
    anisotropy = 1,
    format = DepthFormat,
  ) {
    super(size, size, type);
    this.mapping = mapping;
    this.wrapS = wrapS;
    this.wrapT = wrapT;
    this.magFilter = magFilter;
    this.minFilter = minFilter;
    this.anisotropy = anisotropy;
    this.format = format;
    const image = { width: size, height: size, depth: 1 };
    this.image = [image, image, image, image, image, image];
  }
  get images() {
    return this.image;
  }
  set images(value) {
    this.image = value;
  }
}

export class VideoFrameTexture extends VideoTexture {
  isVideoFrameTexture = true;
  constructor(mapping, wrapS, wrapT, magFilter, minFilter, format, type, anisotropy) {
    super({});
    if (mapping !== undefined) this.mapping = mapping;
    if (wrapS !== undefined) this.wrapS = wrapS;
    if (wrapT !== undefined) this.wrapT = wrapT;
    if (magFilter !== undefined) this.magFilter = magFilter;
    if (minFilter !== undefined) this.minFilter = minFilter;
    if (format !== undefined) this.format = format;
    if (type !== undefined) this.type = type;
    if (anisotropy !== undefined) this.anisotropy = anisotropy;
  }
  // Updated only through setFrame(), not every frame like VideoTexture.
  update() {}
  clone() {
    return new this.constructor().copy(this);
  }
  setFrame(frame) {
    this.image = frame;
    this.needsUpdate = true;
  }
}
