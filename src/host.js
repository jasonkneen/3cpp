globalThis.window = globalThis;
globalThis.document = {
  createElement: () => ({ width: 960, height: 640, style: {} }),
  body: { appendChild() {} },
};
globalThis.innerWidth = 960;
globalThis.innerHeight = 640;
globalThis.devicePixelRatio = 1;
globalThis.console = { log: print, warn: print, error: print };
globalThis.performance = { now: () => Date.now() };
const callbacks = new Map();
let serial = 0;
globalThis.requestAnimationFrame = (f) => {
  callbacks.set(++serial, f);
  return serial;
};
globalThis.cancelAnimationFrame = (id) => callbacks.delete(id);
globalThis.__tick = (time) => {
  for (const id of [...callbacks.keys()]) {
    const fn = callbacks.get(id);
    callbacks.delete(id);
    fn?.(time);
  }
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
globalThis.navigator = { userAgent: "3cpp/Metal" };
