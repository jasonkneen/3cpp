// Texture kinds and loaders beyond the ones core.js/gltf.js already need:
// cube maps, video, a readback target, and the base class binary HDR/EXR
// loaders (RGBELoader, EXRLoader - addon paths, not here) build on.
import {
  Texture,
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  SRGBColorSpace,
} from "./core.js";
import { Loader, FileLoader, ImageLoader } from "./loaders.js";
import { CubeReflectionMapping } from "./constants.js";

// Three.js's own extractUrlBase/resolveURL, unchanged: gltf.js already
// matches resolveURL's behaviour inline (see its comment), so this is only
// the public class other loaders and ported projects import by name.
export class LoaderUtils {
  static extractUrlBase(url) {
    const index = url.lastIndexOf("/");
    return index === -1 ? "./" : url.slice(0, index + 1);
  }
  static resolveURL(url, path) {
    if (typeof url !== "string" || url === "") return "";
    if (/^https?:\/\//i.test(path) && /^\//.test(url))
      path = path.replace(/(^https?:\/\/[^/]+).*/i, "$1");
    if (/^(https?:)?\/\//i.test(url)) return url;
    if (/^data:.*,.*$/i.test(url)) return url;
    if (/^blob:.*$/i.test(url)) return url;
    return path + url;
  }
}

// Abstract base for binary texture formats (RGBE, EXR, TGA): derived
// loaders implement parse(buffer) and this applies the result the same way
// for all of them.
export class DataTextureLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    const texture = new Texture();
    texture.image = { data: null, width: 0, height: 0 };
    const loader = new FileLoader(this.manager)
      .setResponseType("arraybuffer")
      .setRequestHeader(this.requestHeader)
      .setPath(this.path)
      .setWithCredentials(this.withCredentials);
    loader.load(
      url,
      (buffer) => {
        let texData;
        try {
          texData = this.parse(buffer);
        } catch (e) {
          if (onError) onError(e);
          else console.error(e);
          return;
        }
        this._applyTexData(texture, texData);
        onLoad?.(texture, texData);
      },
      onProgress,
      onError,
    );
    return texture;
  }
  createDataTexture(buffer) {
    const texture = new Texture();
    texture.image = { data: null, width: 0, height: 0 };
    this._applyTexData(texture, this.parse(buffer));
    return texture;
  }
  _applyTexData(texture, d) {
    if (d.image !== undefined) texture.image = d.image;
    else if (d.data !== undefined)
      Object.assign(texture.image, {
        data: d.data,
        width: d.width,
        height: d.height,
      });
    texture.wrapS = d.wrapS ?? ClampToEdgeWrapping;
    texture.wrapT = d.wrapT ?? ClampToEdgeWrapping;
    texture.magFilter = d.magFilter ?? LinearFilter;
    texture.minFilter = d.minFilter ?? LinearFilter;
    if (d.colorSpace !== undefined) texture.colorSpace = d.colorSpace;
    if (d.flipY !== undefined) texture.flipY = d.flipY;
    if (d.format !== undefined) texture.format = d.format;
    if (d.type !== undefined) texture.type = d.type;
    if (d.mipmaps !== undefined) {
      texture.mipmaps = d.mipmaps;
      texture.minFilter = LinearMipmapLinearFilter;
    }
    if (d.mipmapCount === 1) texture.minFilter = LinearFilter;
    if (d.generateMipmaps !== undefined)
      texture.generateMipmaps = d.generateMipmaps;
    texture.needsUpdate = true;
  }
}

// Six distinct images, one per cube face, in three's +X,-X,+Y,-Y,+Z,-Z
// order - not the atlas WebGLCubeRenderTarget captures into (resources.js).
export class CubeTexture extends Texture {
  isCubeTexture = true;
  flipY = false;
  mapping = CubeReflectionMapping;
  constructor(images = []) {
    super(images);
  }
  get images() {
    return this.image;
  }
  set images(v) {
    this.image = v;
  }
}
export class CubeTextureLoader extends Loader {
  load(urls, onLoad, onProgress, onError) {
    const texture = new CubeTexture();
    texture.colorSpace = SRGBColorSpace;
    const loader = new ImageLoader(this.manager).setPath(this.path);
    let loaded = 0;
    urls.forEach((url, i) =>
      loader.load(
        url,
        (image) => {
          texture.images[i] = image;
          if (++loaded === 6) {
            texture.needsUpdate = true;
            onLoad?.(texture);
          }
        },
        onProgress,
        onError,
      ),
    );
    return texture;
  }
  loadAsync(urls, onProgress) {
    return new Promise((resolve, reject) =>
      this.load(urls, resolve, onProgress, reject),
    );
  }
}

// A live video element re-uploaded as a new frame arrives. Everything else
// (the actual GPU upload) is renderer.js's ordinary pixels()/texture() path
// - an HTMLVideoElement is as valid a canvas.drawImage() source as an
// HTMLImageElement, so needsUpdate alone is enough to pick up a new frame.
export class VideoTexture extends Texture {
  isVideoTexture = true;
  generateMipmaps = false;
  minFilter = LinearFilter;
  magFilter = LinearFilter;
  #frameCallback = 0;
  constructor(video) {
    super(video);
    const tick = () => {
      this.needsUpdate = true;
      this.#frameCallback = video.requestVideoFrameCallback?.(tick) ?? 0;
    };
    if ("requestVideoFrameCallback" in video) tick();
  }
  clone() {
    return new this.constructor(this.image).copy(this);
  }
  // Only needed where requestVideoFrameCallback is unavailable: the renderer
  // doesn't call this today, so such a browser needs an explicit per-frame
  // update() call of its own - matches three's own fallback, undocumented
  // elsewhere, so note it here rather than silently dropping the feature.
  update() {
    const video = this.image;
    if (
      !("requestVideoFrameCallback" in video) &&
      video.readyState >= video.HAVE_CURRENT_DATA
    )
      this.needsUpdate = true;
  }
  dispose() {
    this.image.cancelVideoFrameCallback?.(this.#frameCallback);
    super.dispose();
  }
}

// Filled by WebGLRenderer.copyFramebufferToTexture() (renderer.js) from
// whatever is currently bound, not from any image of its own.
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
