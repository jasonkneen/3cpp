// The parts of a browser that 3cpp and its scenes use, for the Mac app.
globalThis.window = globalThis;
globalThis.innerWidth = 960;
globalThis.innerHeight = 640;
globalThis.devicePixelRatio = 1;
// The Mac app's window never scrolls, so these are always 0; some
// controls (TrackballControls' handleResize) read them unconditionally.
globalThis.pageXOffset = 0;
globalThis.pageYOffset = 0;
globalThis.navigator = { userAgent: "3cpp/Metal" };
globalThis.performance = { now: () => Date.now() - started };
const started = Date.now();
const text = (value) =>
  value instanceof Error
    ? value + "\n" + value.stack
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
const say = (...all) => print(all.map(text).join(" "));
globalThis.console = { log: say, info: say, debug: say, warn: say, error: say };

globalThis.EventTarget = class EventTarget {
  #listeners = [];
  addEventListener(type, fn, options) {
    const { once, signal } = Object(options);
    if (
      signal?.aborted ||
      this.#listeners.some((l) => l.type === type && l.fn === fn)
    )
      return;
    this.#listeners.push({ type, fn, once });
    signal?.addEventListener("abort", () => this.removeEventListener(type, fn));
  }
  removeEventListener(type, fn) {
    this.#listeners = this.#listeners.filter(
      (l) => l.type !== type || l.fn !== fn,
    );
  }
  dispatchEvent(event) {
    event.target ??= this;
    event.currentTarget = this;
    this["on" + event.type]?.(event);
    for (const { type, fn, once } of this.#listeners) {
      if (type !== event.type) continue;
      if (once) this.removeEventListener(type, fn);
      if (fn.handleEvent) fn.handleEvent(event);
      else fn.call(this, event);
    }
    return !event.defaultPrevented;
  }
};
globalThis.Event = class Event {
  defaultPrevented = false;
  constructor(type, fields) {
    Object.assign(this, { type }, fields);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
};
globalThis.AbortController = class AbortController {
  signal = Object.assign(new EventTarget(), { aborted: false });
  abort() {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.dispatchEvent(new Event("abort"));
  }
};
const page = new EventTarget();
for (const name of ["addEventListener", "removeEventListener", "dispatchEvent"])
  globalThis[name] = page[name].bind(page);

// A canvas fills the window until it is given a size of its own.
let shown;
class Canvas extends EventTarget {
  width = 960;
  height = 640;
  style = {};
  captured = null;
  getContext() {
    return null;
  }
  get clientWidth() {
    return parseFloat(this.style.width) || innerWidth;
  }
  get clientHeight() {
    return parseFloat(this.style.height) || innerHeight;
  }
  getBoundingClientRect() {
    const { clientWidth: width, clientHeight: height } = this;
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
    };
  }
  setPointerCapture(id) {
    this.captured = id;
  }
  releasePointerCapture(id) {
    if (!this.hasPointerCapture(id)) return;
    this.captured = null;
    this.dispatchEvent(new Event("lostpointercapture", { pointerId: id }));
  }
  hasPointerCapture(id) {
    return this.captured === id;
  }
  // OrbitControls and kin add/remove keydown and pointer listeners on
  // element.ownerDocument, same as a real canvas.
  get ownerDocument() {
    return document;
  }
  remove() {}
}
globalThis.document = Object.assign(new EventTarget(), {
  baseURI: __folder,
  hidden: false,
  visibilityState: "visible",
  // Same reasoning as pageXOffset/pageYOffset above.
  documentElement: { clientLeft: 0, clientTop: 0 },
  createElement(name) {
    if (name !== "canvas") throw Error("The Mac app has no <" + name + ">");
    const canvas = new Canvas();
    shown ??= canvas;
    return canvas;
  },
  body: Object.assign(new EventTarget(), {
    style: {},
    append: (canvas) => void (shown = canvas),
    prepend: (canvas) => void (shown = canvas),
    appendChild: (canvas) => (shown = canvas),
  }),
});

const callbacks = new Map(),
  timers = new Map();
let serial = 0;
globalThis.requestAnimationFrame = (f) => {
  callbacks.set(++serial, f);
  return serial;
};
globalThis.cancelAnimationFrame = (id) => callbacks.delete(id);
const later = (fn, wait, args, every) => {
  timers.set(++serial, { fn, args, at: Date.now() + (+wait || 0), every });
  return serial;
};
globalThis.setTimeout = (fn, wait, ...args) => later(fn, wait, args);
globalThis.setInterval = (fn, wait, ...args) =>
  later(fn, wait, args, +wait || 0);
globalThis.clearTimeout = globalThis.clearInterval = (id) => timers.delete(id);
globalThis.__tick = (time) => {
  const now = Date.now();
  for (const [id, timer] of [...timers]) {
    if (timer.at > now || !timers.has(id)) continue;
    if (timer.every == null) timers.delete(id);
    else timer.at = now + timer.every;
    timer.fn(...timer.args);
  }
  for (const id of [...callbacks.keys()]) {
    const fn = callbacks.get(id);
    callbacks.delete(id);
    fn?.(time);
  }
};
// Input goes to the canvas, then up to the document and the window.
globalThis.__input = (type, fields) => {
  const event = new Event(type, fields),
    pointer = type.startsWith("pointer"),
    path =
      type.startsWith("key") || !shown
        ? [document, page]
        : [shown, document, page];
  if (pointer)
    Object.assign(event, {
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
    });
  for (const target of path) if (!event.stopped) target.dispatchEvent(event);
  if (type === "pointerup") shown?.releasePointerCapture(1);
  if (type === "pointerdown" && fields.button === 2)
    __input("contextmenu", fields);
};
globalThis.__resized = (width, height, ratio) => {
  const changed =
    width !== innerWidth ||
    height !== innerHeight ||
    ratio !== devicePixelRatio;
  Object.assign(globalThis, {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: ratio,
  });
  if (changed) page.dispatchEvent(new Event("resize"));
};

globalThis.URL = class URL {
  constructor(path, base) {
    this.href = __resolveURL(String(path), base ? String(base) : "");
    if (!this.href) throw new TypeError("Invalid URL");
  }
  toString() {
    return this.href;
  }
};
globalThis.TextDecoder = class TextDecoder {
  decode(bytes) {
    return bytes?.byteLength
      ? __text(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength)
      : "";
  }
};
globalThis.Blob = class Blob {
  constructor(parts = [], { type = "" } = {}) {
    const all = parts.map(
      (part) =>
        new Uint8Array(
          part.buffer ?? part,
          part.byteOffset ?? 0,
          part.byteLength,
        ),
    );
    this.type = type;
    this.size = all.reduce((n, part) => n + part.length, 0);
    this.bytes = new Uint8Array(this.size);
    let at = 0;
    for (const part of all) {
      this.bytes.set(part, at);
      at += part.length;
    }
  }
  async arrayBuffer() {
    return this.bytes.slice().buffer;
  }
};
// Files beside the app, data: addresses and the web. A missing file fails, as a
// broken connection does.
globalThis.fetch = (address) =>
  new Promise((ok, fail) => {
    const url = new URL(address, document.baseURI).href;
    __fetch(url, (status, body) => {
      if (!body) return fail(new TypeError("Cannot load " + url));
      const read = async () => body;
      ok({
        url,
        status,
        ok: status >= 200 && status < 300,
        arrayBuffer: read,
        text: async () => new TextDecoder().decode(body),
        json: async () => JSON.parse(new TextDecoder().decode(body)),
        blob: async () => new Blob([body]),
      });
    });
  });
function decode(bytes) {
  const image = __image(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!image) throw Error("Cannot read that picture");
  return { ...image, data: new Uint8Array(image.data) };
}
globalThis.createImageBitmap = async (blob) =>
  Object.assign(decode(blob.bytes), { close() {} });
globalThis.Image = class Image extends EventTarget {
  complete = true;
  width = 0;
  height = 0;
  #src = "";
  #loaded;
  // Settles once the picture given to src has been read.
  async decode() {
    if (!this.#loaded) throw Error("No picture to decode");
    await this.#loaded;
  }
  get src() {
    return this.#src;
  }
  set src(url) {
    this.#src = String(url);
    this.complete = false;
    this.#loaded = fetch(url)
      .then(async (response) => {
        if (!response.ok) throw Error("HTTP " + response.status);
        return decode(new Uint8Array(await response.arrayBuffer()));
      })
      .then((image) => void Object.assign(this, image));
    const done = (event) => () => {
      this.complete = true;
      // Outside the promise, so a mistake in a handler is reported.
      setTimeout(() => this.dispatchEvent(new Event(event)));
    };
    this.#loaded.then(done("load"), done("error"));
  }
};
