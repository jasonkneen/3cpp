// Copies drawn together must look the same as the same copies drawn as
// separate meshes, and WebGL and Metal must draw them in one call.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { onMac, grab } from "./mac.mjs";

const server = serve();
await once(server, "listening");
let browser;
const failures = [];
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const run = (backend) =>
    inPage(browser, server, failures, "instancing-scenes", "compare", backend);
  const [webgl, webgpu, metal] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "instancing",
      `import * as T from "three";
import { compare } from "./tests/instancing-scenes.js";
${grab}
compare(T, "WebGLRenderer", grab).then(report);`,
    ),
  ]);
  for (const [backend, result] of Object.entries({ webgl, webgpu, metal })) {
    if (!result) continue;
    const { out, life } = result;
    for (const [name, { error, bad, drawn }] of Object.entries(out)) {
      console.log(backend, name, error ?? `${bad} of ${drawn} pixels differ`);
      // Edges may round differently when the GPU multiplies the matrices.
      if (error || drawn < 300 || bad > drawn * 0.01)
        failures.push(`${backend} ${name}: ${error ?? bad + " of " + drawn}`);
    }
    console.log(backend, JSON.stringify(life));
    const { calls, triangles, moved, painted, afterDispose, none, gl } = life;
    if (backend !== "webgpu" && calls !== 1)
      failures.push(backend + " drew 500 copies in " + calls + " calls");
    if (triangles !== 6000) failures.push(backend + " triangles " + triangles);
    if (!moved || !painted) failures.push(backend + " ignored an update");
    if (afterDispose || none || gl)
      failures.push(backend + " after disposal: " + JSON.stringify(life));
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
