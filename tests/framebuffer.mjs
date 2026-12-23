// Render targets, passes, probes and antialiasing, on WebGL, WebGPU and Metal.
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
  const run = async (backend) => {
    const [targets, edges, oneCall, fxaa] = await Promise.all(
      ["targets", "edges", "oneCall", "fxaa"].map((name) =>
        inPage(browser, server, failures, "framebuffer-scenes", name, backend),
      ),
    );
    return { targets, edges, oneCall, fxaa };
  };
  const [webgl, webgpu, mac] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "framebuffer",
      `import * as T from "three";
import { targets, edges, oneCall, fxaa } from "./tests/framebuffer-scenes.js";
(async () => {
  const out = {};
  for (const [name, run] of Object.entries({ targets, edges, oneCall, fxaa }))
    out[name] = await run(T, "WebGLRenderer").catch((e) => String(e) + "\\n" + e.stack);
  report(out);
})();`,
    ),
  ]);
  for (const [label, got] of [
    ["WebGL", webgl],
    ["WebGPU", webgpu],
    ["Metal", mac],
  ]) {
    if (!got) continue;
    console.log(label, JSON.stringify(got.edges));
    assert.deepEqual(
      got.targets,
      [
        [255, 0, 0, 255],
        [255, 0, 0, 255],
        [0, 0, 255, 255],
        [0, 255, 0, 255],
        [0, 0, 255, 255],
        0,
      ],
      label,
    );
    const { stepped, smooth, solid, clear } = got.edges;
    assert.deepEqual(stepped, [0, 0], label);
    assert.ok(smooth[0] > 20 && smooth[1] === smooth[0], label + smooth);
    assert.equal(solid, 255, label);
    assert.ok(Math.abs(clear - 128) <= 1, label + clear);
    assert.equal(got.oneCall, 1, label + " composePasses calls: " + got.oneCall);
    assert.deepEqual(
      got.fxaa.slice(0, 3),
      [128, 64, 32],
      label + " FXAA on a flat field: " + got.fxaa,
    );
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
