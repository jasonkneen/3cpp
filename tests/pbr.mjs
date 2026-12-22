// Texture maps on a standard material, on WebGL, WebGPU and Metal.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { serve } from "../tools/serve.mjs";
import { once } from "node:events";
import { onMac } from "./mac.mjs";
import { inPage } from "./page.mjs";
const server = serve();
await once(server, "listening");
let browser;
const failures = [];
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const run = (backend) =>
    inPage(browser, server, failures, "pbr-scenes", "maps", backend);
  const [webgl, webgpu, metal] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "pbr",
      `import * as T from "three";
import { maps } from "./tests/pbr-scenes.js";
maps(T, "WebGLRenderer").then(report);`,
    ),
  ]);
  check(webgl);
  for (const [backend, got] of Object.entries({ webgpu, metal })) {
    if (!got) continue;
    check(got);
    for (const [name, want] of Object.entries(webgl))
      [want]
        .flat()
        .forEach((v, i) =>
          assert.ok(
            Math.abs([got[name]].flat()[i] - v) <= 2,
            `${backend} ${name}: ${got[name]}, WebGL ${want}`,
          ),
        );
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
function check(results) {
  console.log(results);
  const { red, green, unlit, occluded, metal, smooth, error } = results;
  assert.equal(error, 0);
  assert.equal(results.sourceRepeat, 1);
  assert.equal(results.placeholder[0], results.placeholder[1]);
  assert(red[0] > red[1] && green[1] > green[0]);
  assert(red[0] > unlit[0] && unlit[0] > occluded[0]);
  assert.notDeepEqual(metal, red);
  assert.notDeepEqual(metal, smooth);
}
