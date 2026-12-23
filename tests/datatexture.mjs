// A DataTexture's six minFilter values, on WebGL, WebGPU and Metal/native.
// cpp/web.cpp, cpp/metal.hpp and cpp/webgpu.cpp used to ignore minFilter for
// a DataTexture (always trilinear when Mips, otherwise always flat), so
// every filter but the two trilinear ones looked the same.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { onMac, grab } from "./mac.mjs";
import { expected, filters } from "./datatexture-scenes.js";

const server = serve();
await once(server, "listening");
let browser;
const failures = [];
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const [webgl, webgpu, mac] = await Promise.all([
    inPage(browser, server, failures, "datatexture-scenes", "mips", "WebGLRenderer"),
    inPage(browser, server, failures, "datatexture-scenes", "mips", "WebGPURenderer"),
    onMac(
      "datatexture",
      `import * as T from "three";
import { mips } from "./tests/datatexture-scenes.js";
${grab}
mips(T, "WebGLRenderer", grab).then(report);`,
    ),
  ]);
  for (const [label, got] of [
    ["WebGL", webgl],
    ["WebGPU", webgpu],
    ["Metal/native", mac],
  ]) {
    if (!got) continue;
    for (const name of filters)
      assert.deepEqual(got[name], expected[name], `${label} ${name}`);
  }
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  server.close();
}
