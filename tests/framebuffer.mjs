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
    const [targets, edges, samples] = await Promise.all(
      ["targets", "edges", "samples"].map((name) =>
        inPage(browser, server, failures, "framebuffer-scenes", name, backend),
      ),
    );
    return { targets, edges, samples };
  };
  const [webgl, webgpu, mac] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "framebuffer",
      `import * as T from "three";
import { targets, edges, samples } from "./tests/framebuffer-scenes.js";
(async () => {
  const out = {};
  for (const [name, run] of Object.entries({ targets, edges, samples }))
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
    assert.equal(solid[3], 255, label);
    // A see-through red holds its colour multiplied by its alpha.
    for (const i of [0, 3])
      assert.ok(Math.abs(clear[i] - 128) <= 1, label + clear);
    console.log(label, JSON.stringify(got.samples));
    const { one, four, stencil, depth, error } = got.samples;
    assert.equal(error, 0, label);
    for (const kind of [one, four, stencil, depth])
      assert.deepEqual(kind.slice(1), [255, 255, 255, 255], label);
    assert.equal(one[0], 0, label);
    assert.ok(four[0] > 60 && stencil[0] === four[0], label);
    // WebGPU and Metal give a target whose depth is read one sample a pixel.
    // The native app draws with GL everywhere but on the Mac.
    const gl =
      label === "WebGL" || (label === "Metal" && process.platform !== "darwin");
    assert.equal(depth[0], gl ? four[0] : 0, label);
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
