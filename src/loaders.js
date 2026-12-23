// The Loader family: a shared base class, a LoadingManager with its full
// behaviour (handlers, start/progress/error, an abortable URL resolver), a
// Cache the network loaders below share, and the loaders built on top of
// them. This is what existing Three.js projects import to fetch assets;
// GLTFLoader builds on Loader and FileLoader too.
import { Texture } from "./core.js";
import { AnimationClip } from "./animation.js";

export const Cache = {
  enabled: false,
  files: {},
  add(key, file) {
    if (!this.enabled || isBlobURL(key)) return;
    this.files[key] = file;
  },
  get(key) {
    if (!this.enabled || isBlobURL(key)) return undefined;
    return this.files[key];
  },
  remove(key) {
    delete this.files[key];
  },
  clear() {
    this.files = {};
  },
};
function isBlobURL(key) {
  try {
    return new URL(key.slice(key.indexOf(":") + 1)).protocol === "blob:";
  } catch {
    return false;
  }
}

export class Loader {
  constructor(manager = DefaultLoadingManager) {
    this.manager = manager;
    this.crossOrigin = "anonymous";
    this.withCredentials = false;
    this.path = "";
    this.resourcePath = "";
    this.requestHeader = {};
    this.priority = "auto";
    this.cache = "default";
  }
  static DEFAULT_MATERIAL_NAME = "__DEFAULT";
  load() {}
  loadAsync(url, onProgress) {
    return new Promise((resolve, reject) =>
      this.load(url, resolve, onProgress, reject),
    );
  }
  parse() {}
  setCrossOrigin(crossOrigin) {
    this.crossOrigin = crossOrigin;
    return this;
  }
  setWithCredentials(value) {
    this.withCredentials = value;
    return this;
  }
  setPath(path) {
    this.path = path;
    return this;
  }
  setResourcePath(resourcePath) {
    this.resourcePath = resourcePath;
    return this;
  }
  setRequestHeader(requestHeader) {
    this.requestHeader = requestHeader;
    return this;
  }
  setPriority(value) {
    this.priority = value;
    return this;
  }
  setCache(value) {
    this.cache = value;
    return this;
  }
  abort() {
    return this;
  }
}

export class LoadingManager {
  constructor(onLoad, onProgress, onError) {
    this.onLoad = onLoad;
    this.onProgress = onProgress;
    this.onError = onError;
    this.loading = false;
    this.itemsLoaded = 0;
    this.itemsTotal = 0;
    this.handlers = [];
  }
  itemStart(url) {
    this.itemsTotal++;
    if (!this.loading) this.onStart?.(url, this.itemsLoaded, this.itemsTotal);
    this.loading = true;
  }
  itemEnd(url) {
    this.itemsLoaded++;
    this.onProgress?.(url, this.itemsLoaded, this.itemsTotal);
    if (this.itemsLoaded === this.itemsTotal) {
      this.loading = false;
      this.onLoad?.();
    }
  }
  itemError(url) {
    this.onError?.(url);
  }
  setURLModifier(transform) {
    this.modifier = transform;
    return this;
  }
  resolveURL(url) {
    url = url.normalize("NFC");
    return this.modifier?.(url) ?? url;
  }
  addHandler(regex, loader) {
    this.handlers.push(regex, loader);
    return this;
  }
  removeHandler(regex) {
    const i = this.handlers.indexOf(regex);
    if (i !== -1) this.handlers.splice(i, 2);
    return this;
  }
  getHandler(file) {
    for (let i = 0; i < this.handlers.length; i += 2) {
      const regex = this.handlers[i];
      if (regex.global) regex.lastIndex = 0;
      if (regex.test(file)) return this.handlers[i + 1];
    }
    return null;
  }
  get abortController() {
    return (this._abortController ??= new AbortController());
  }
  abort() {
    this.abortController.abort();
    this._abortController = null;
    return this;
  }
}
export const DefaultLoadingManager = new LoadingManager();

// Coalesces concurrent requests for the same URL, as the stock loader does.
const pendingFiles = new Map();
export class FileLoader extends Loader {
  mimeType = "";
  responseType = "";
  #controller = new AbortController();
  load(url = "", onLoad, onProgress, onError) {
    url = this.manager.resolveURL(this.path + url);
    const cached = Cache.get("file:" + url);
    if (cached !== undefined) {
      this.manager.itemStart(url);
      setTimeout(() => {
        onLoad?.(cached);
        this.manager.itemEnd(url);
      }, 0);
      return;
    }
    const waiting = pendingFiles.get(url);
    if (waiting) {
      waiting.push({ onLoad, onProgress, onError });
      return;
    }
    const callbacks = [{ onLoad, onProgress, onError }];
    pendingFiles.set(url, callbacks);
    let handedOver = false;
    this.manager.itemStart(url);
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function"
        ? AbortSignal.any([
            this.#controller.signal,
            this.manager.abortController.signal,
          ])
        : this.#controller.signal;
    fetch(url, {
      headers: this.requestHeader,
      credentials: this.withCredentials ? "include" : "same-origin",
      priority: this.priority,
      cache: this.cache,
      signal,
    })
      .then((response) => {
        if (response.status !== 200 && response.status !== 0)
          throw Error(
            `FileLoader: fetch for "${url}" responded with ${response.status}`,
          );
        if (!response.body?.getReader) return response;
        const total = +(response.headers.get("Content-Length") ?? 0);
        const reader = response.body.getReader();
        let loaded = 0;
        return new Response(
          new ReadableStream({
            start(controller) {
              const pump = () =>
                reader.read().then(({ done, value }) => {
                  if (done) return controller.close();
                  loaded += value.byteLength;
                  for (const c of callbacks)
                    c.onProgress?.({
                      lengthComputable: !!total,
                      loaded,
                      total,
                    });
                  controller.enqueue(value);
                  pump();
                }, (e) => controller.error(e));
              pump();
            },
          }),
        );
      })
      .then((response) => {
        switch (this.responseType) {
          case "arraybuffer":
            return response.arrayBuffer();
          case "blob":
            return response.blob();
          case "json":
            return response.json();
          default:
            return this.mimeType
              ? response.arrayBuffer().then((b) => new TextDecoder().decode(b))
              : response.text();
        }
      })
      .then((data) => {
        Cache.add("file:" + url, data);
        pendingFiles.delete(url);
        handedOver = true;
        for (const c of callbacks) c.onLoad?.(data);
      })
      .catch((e) => {
        // The file arrived, so this came from an onLoad. Passing it to onError
        // would hide it from anyone who gave none.
        if (handedOver) {
          this.manager.itemError(url);
          throw e;
        }
        pendingFiles.delete(url);
        for (const c of callbacks) c.onError?.(e);
        this.manager.itemError(url);
      })
      .finally(() => this.manager.itemEnd(url));
  }
  setResponseType(value) {
    this.responseType = value;
    return this;
  }
  setMimeType(value) {
    this.mimeType = value;
    return this;
  }
  abort() {
    this.#controller.abort();
    this.#controller = new AbortController();
    return this;
  }
}

export class ImageLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    if (typeof Image === "undefined")
      throw Error("Native image loading unavailable");
    url = this.manager.resolveURL(this.path + url);
    const cached = Cache.get("image:" + url);
    if (cached) {
      this.manager.itemStart(url);
      setTimeout(() => {
        onLoad?.(cached);
        this.manager.itemEnd(url);
      }, 0);
      return cached;
    }
    const img = new Image();
    img.onload = () => {
      Cache.add("image:" + url, img);
      onLoad?.(img);
      this.manager.itemEnd(url);
    };
    img.onerror = (e) => {
      onError?.(e);
      this.manager.itemError(url);
      this.manager.itemEnd(url);
    };
    if (this.crossOrigin !== undefined) img.crossOrigin = this.crossOrigin;
    this.manager.itemStart(url);
    img.src = url;
    return img;
  }
}

export class ImageBitmapLoader extends Loader {
  isImageBitmapLoader = true;
  options = { premultiplyAlpha: "none" };
  #controller = new AbortController();
  setOptions(options) {
    this.options = options;
    return this;
  }
  load(url = "", onLoad, onProgress, onError) {
    url = this.manager.resolveURL(this.path + url);
    const cached = Cache.get("image-bitmap:" + url);
    if (cached !== undefined) {
      this.manager.itemStart(url);
      Promise.resolve(cached).then(
        (bitmap) => {
          onLoad?.(bitmap);
          this.manager.itemEnd(url);
        },
        (e) => {
          onError?.(e);
          this.manager.itemError(url);
          this.manager.itemEnd(url);
        },
      );
      return;
    }
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function"
        ? AbortSignal.any([
            this.#controller.signal,
            this.manager.abortController.signal,
          ])
        : this.#controller.signal;
    const promise = fetch(url, {
      credentials:
        this.withCredentials || this.crossOrigin !== "anonymous"
          ? "include"
          : "same-origin",
      headers: this.requestHeader,
      priority: this.priority,
      cache: this.cache,
      signal,
    })
      .then((r) => r.blob())
      .then((blob) =>
        createImageBitmap(blob, {
          ...this.options,
          colorSpaceConversion: "none",
        }),
      )
      .then((bitmap) => {
        Cache.add("image-bitmap:" + url, bitmap);
        onLoad?.(bitmap);
        this.manager.itemEnd(url);
        return bitmap;
      })
      .catch((e) => {
        Cache.remove("image-bitmap:" + url);
        onError?.(e);
        this.manager.itemError(url);
        this.manager.itemEnd(url);
        throw e;
      });
    Cache.add("image-bitmap:" + url, promise);
    // The rejection above is already delivered to onError; this only stops
    // Node from reporting it as unhandled for the copy held in the Cache.
    promise.catch(() => {});
    this.manager.itemStart(url);
  }
  abort() {
    this.#controller.abort();
    this.#controller = new AbortController();
    return this;
  }
}

export class TextureLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    const texture = new Texture(),
      loader = new ImageLoader(this.manager);
    loader.setPriority(this.priority);
    loader.setCache(this.cache);
    loader.setCrossOrigin(this.crossOrigin);
    loader.setPath(this.path);
    loader.load(
      url,
      (image) => {
        texture.image = image;
        texture.needsUpdate = true;
        onLoad?.(texture);
      },
      onProgress,
      onError,
    );
    return texture;
  }
}

export class AnimationLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    const loader = new FileLoader(this.manager);
    loader.setPath(this.path);
    loader.setRequestHeader(this.requestHeader);
    loader.setWithCredentials(this.withCredentials);
    loader.load(
      url,
      (text) => {
        try {
          onLoad(this.parse(JSON.parse(text)));
        } catch (e) {
          if (onError) onError(e);
          else throw e;
          this.manager.itemError(url);
        }
      },
      onProgress,
      onError,
    );
  }
  parse(json) {
    return json.map((clip) => AnimationClip.parse(clip));
  }
}
