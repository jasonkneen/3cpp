// Runs the C++ engine in Node, for tests that import src/ without a browser.
import { readFile } from "node:fs/promises";
const { fetch } = globalThis;
globalThis.fetch = async (url, ...rest) =>
  String(url).startsWith("file:")
    ? new Response(await readFile(new URL(url)), {
        headers: { "content-type": "application/wasm" },
      })
    : fetch(url, ...rest);
export const { wasm } = await import("../src/native.js");
export { engine } from "../src/engine.js";
