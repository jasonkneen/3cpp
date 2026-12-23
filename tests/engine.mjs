// Runs the C++ engine in Node, for tests that import src/ without a browser.
import { readFile } from "node:fs/promises";
const { fetch } = globalThis;
// DRACOLoader's decoder is always fetched next to wherever its own module
// ends up (import.meta.url) - a dist/ sibling once bundled or served flat
// (tools/serve.mjs), never src/draco.js's own location when imported
// straight from here, so redirect just that one file to the real dist/.
const dracoWasm = new URL("../dist/draco_decoder_gltf.wasm", import.meta.url);
globalThis.fetch = async (url, ...rest) => {
  if (String(url).endsWith("/draco_decoder_gltf.wasm")) url = dracoWasm;
  return String(url).startsWith("file:")
    ? new Response(await readFile(new URL(url)), {
        headers: { "content-type": "application/wasm" },
      })
    : fetch(url, ...rest);
};
// A real browser decodes image bytes itself; tests that only check how a
// decoded texture gets wired into a material don't need real pixels back.
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
export const { wasm } = await import("../src/native.js");
export { engine } from "../src/engine.js";
