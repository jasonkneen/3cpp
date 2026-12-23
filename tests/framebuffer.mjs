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
    const [targets, edges, oneCall, fxaa, renderOutputCall, zeroCall] = await Promise.all(
      ["targets", "edges", "oneCall", "fxaa", "renderOutputCall", "zeroCall"].map((name) =>
        inPage(browser, server, failures, "framebuffer-scenes", name, backend),
      ),
    );
    return { targets, edges, oneCall, fxaa, renderOutputCall, zeroCall };
  };
  // A/B: the engine chain against the pure-JS loop it replaces, pixel for
  // pixel, across every real tone-mapping mode, Bloom+FXAA together, and an
  // interleaved chain with a scene's own pass after an engine segment.
  // Skipped on Metal: this toggles backend.composePasses away to force the
  // JS loop, which inPage's browser automation can't do inside onMac's
  // separate native-app script, and metal.hpp's BIND list now carries the
  // engine chain there too (see cpp/metal.hpp), so there's no shortcut left
  // to assume both sides would trivially match for the wrong reason either.
  const compareAB = async (backend) => ({
    modes: await inPage(browser, server, failures, "framebuffer-scenes", "compareOutputModes", backend),
    bloomFXAA: await inPage(browser, server, failures, "framebuffer-scenes", "compareBloomFXAA", backend),
    interleaved: await inPage(browser, server, failures, "framebuffer-scenes", "compareInterleaved", backend),
    effects: await inPage(browser, server, failures, "framebuffer-scenes", "effectsChangePixels", backend),
    disposeThenRecreate: await inPage(
      browser,
      server,
      failures,
      "framebuffer-scenes",
      "disposeThenRecreate",
      backend,
    ),
  });
  const [webgl, webgpu, mac, abWebgl, abWebgpu] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "framebuffer",
      `import * as T from "three";
import { targets, edges, oneCall, fxaa, renderOutputCall, zeroCall } from "./tests/framebuffer-scenes.js";
(async () => {
  const out = {};
  for (const [name, run] of Object.entries({ targets, edges, oneCall, fxaa, renderOutputCall, zeroCall }))
    out[name] = await run(T, "WebGLRenderer").catch((e) => String(e) + "\\n" + e.stack);
  report(out);
})();`,
    ),
    compareAB("WebGLRenderer"),
    compareAB("WebGPURenderer"),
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
    assert.equal(
      got.renderOutputCall,
      1,
      label + " RenderPass+Output composePasses calls: " + got.renderOutputCall,
    );
    assert.equal(got.zeroCall, 0, label + " all-custom composePasses calls: " + got.zeroCall);
    assert.deepEqual(
      got.fxaa.slice(0, 3),
      [128, 64, 32],
      label + " FXAA on a flat field: " + got.fxaa,
    );
  }
  for (const [label, ab, tolerance] of [
    ["WebGL", abWebgl, 0],
    ["WebGPU", abWebgpu, 1],
  ]) {
    for (const [key, diff] of Object.entries(ab.modes))
      assert.ok(
        diff <= tolerance,
        label + " output mode/srgb " + key + " engine vs JS pixel diff: " + diff,
      );
    assert.ok(
      ab.bloomFXAA <= tolerance,
      label + " Bloom+FXAA+Output engine vs JS pixel diff: " + ab.bloomFXAA,
    );
    assert.ok(
      ab.interleaved <= tolerance,
      label + " interleaved engine vs JS pixel diff: " + ab.interleaved,
    );
    for (const [key, changed] of Object.entries(ab.effects))
      assert.ok(changed, label + " " + key + " had no visible effect at all");
    assert.deepEqual(
      ab.disposeThenRecreate.first,
      ab.disposeThenRecreate.second,
      label +
        " dispose-then-recreate: " +
        JSON.stringify(ab.disposeThenRecreate),
    );
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
