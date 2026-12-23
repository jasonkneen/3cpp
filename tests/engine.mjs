// Runs the C++ engine in Node, for tests that import src/ without a browser.
import { readFile } from "node:fs/promises";
const { fetch } = globalThis;
globalThis.fetch = async (url, ...rest) =>
  String(url).startsWith("file:")
    ? new Response(await readFile(new URL(url)), {
        headers: { "content-type": "application/wasm" },
      })
    : fetch(url, ...rest);
// DRACOLoader's default decoder path is relative to src/draco.js's own
// location, a dist/ sibling once bundled or served flat (tools/serve.mjs);
// neither is true for src/draco.js imported straight from here, so tests
// that exercise the browser's lazy fetch call setDecoderPath, resolved
// against this stand-in for the page's own location.
globalThis.document ??= { baseURI: new URL("../dist/", import.meta.url).href };
// A real browser decodes image bytes itself; tests that only check how a
// decoded texture gets wired into a material don't need real pixels back.
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
export const { wasm } = await import("../src/native.js");
export { engine } from "../src/engine.js";
