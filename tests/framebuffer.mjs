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
    const [targets, edges, samples, oneCall, fxaa, fxaaShaderPass, smaa, renderOutputCall, zeroCall] =
      await Promise.all(
        [
          "targets",
          "edges",
          "samples",
          "oneCall",
          "fxaa",
          "fxaaShaderPass",
          "smaa",
          "renderOutputCall",
          "zeroCall",
        ].map((name) => inPage(browser, server, failures, "framebuffer-scenes", name, backend)),
      );
    return { targets, edges, samples, oneCall, fxaa, fxaaShaderPass, smaa, renderOutputCall, zeroCall };
  };
  // A/B: the engine chain against the pure-JS loop it replaces, pixel for
  // pixel, across every real tone-mapping mode, Bloom+FXAA together, and an
  // interleaved chain with a scene's own pass after an engine segment. Each
  // of these is a plain (T, backend) function, same as oneCall - nothing
  // about them needs inPage's browser automation, so they run equally well
  // bundled into onMac's native-app script as a browser page's.
  const abNames = {
    compareOutputModes: "modes",
    compareBloomFXAA: "bloomFXAA",
    compareSMAA: "smaaDiff",
    compareInterleaved: "interleaved",
    effectsChangePixels: "effects",
    disposeThenRecreate: "disposeThenRecreate",
    timeEngineVsJS: "timeEngineVsJS",
  };
  const compareAB = async (backend) => {
    const out = {};
    for (const [name, key] of Object.entries(abNames))
      out[key] = await inPage(browser, server, failures, "framebuffer-scenes", name, backend);
    return out;
  };
  const names = {
    targets: "targets",
    edges: "edges",
    samples: "samples",
    oneCall: "oneCall",
    fxaa: "fxaa",
    fxaaShaderPass: "fxaaShaderPass",
    smaa: "smaa",
    renderOutputCall: "renderOutputCall",
    zeroCall: "zeroCall",
    ...abNames,
  };
  const [webgl, webgpu, mac, abWebgl, abWebgpu] = await Promise.all([
    run("WebGLRenderer"),
    run("WebGPURenderer"),
    onMac(
      "framebuffer",
      `import * as T from "three";
import { ${Object.keys(names).join(", ")} } from "./tests/framebuffer-scenes.js";
(async () => {
  const fns = { ${Object.keys(names).join(", ")} };
  const out = {};
  for (const [name, key] of Object.entries(${JSON.stringify(names)}))
    out[key] = await fns[name](T, "WebGLRenderer").catch((e) => String(e) + "\\n" + e.stack);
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
    assert.deepEqual(
      got.fxaaShaderPass.out.slice(0, 3),
      [128, 64, 32],
      label + " new ShaderPass(FXAAShader): " + JSON.stringify(got.fxaaShaderPass),
    );
    assert.equal(
      got.fxaaShaderPass.calls,
      1,
      label + " new ShaderPass(FXAAShader) composePasses calls: " + got.fxaaShaderPass.calls,
    );
    assert.deepEqual(
      got.smaa.out.slice(0, 3),
      [128, 64, 32],
      label + " SMAA on a flat field: " + JSON.stringify(got.smaa),
    );
    assert.equal(
      got.smaa.calls,
      1,
      label + " SMAA composePasses calls: " + got.smaa.calls,
    );
  }
  for (const [label, ab, tolerance] of [
    ["WebGL", abWebgl, 0],
    ["WebGPU", abWebgpu, 1],
    ["Metal", mac, 0],
  ]) {
    if (!ab) continue;
    for (const [key, diff] of Object.entries(ab.modes))
      assert.ok(
        diff <= tolerance,
        label + " output mode/srgb " + key + " engine vs JS pixel diff: " + diff,
      );
    assert.ok(
      ab.bloomFXAA <= tolerance,
      label + " Bloom+FXAA+Output engine vs JS pixel diff: " + ab.bloomFXAA,
    );
    // The engine's area/search lookup textures match real three's own
    // minFilter/generateMipmaps settings (see compareSMAA's own comment);
    // the JS reference side can't currently express "linear, no mips"
    // through backend.texture()'s `how` bits, so it samples a mipped
    // level at the one HDR edge pixel where that matters. Measured (per
    // compareChains's own max-over-every-channel metric, bigger than the
    // +16/+17 a single-channel debug grid showed), and in every case
    // confirmed deterministic across 8 repeat runs, not noise, but NOT
    // the same on every GPU: Apple hardware (WebGL, WebGPU and Metal
    // alike) reads a steady 41, with or without the edges-target clear
    // below (the clear is still correct - it matches what a plain
    // ShaderPass's own autoClear does on the JS side - isolated testing
    // just showed it isn't what this diff comes from). The Spark's real
    // NVIDIA hardware WebGL (confirmed via UNMASKED_RENDERER_WEBGL, not
    // software) reads a steady 0 instead, and its WebGPU (believed
    // software there) a steady 47. Two real GPUs disagreeing with each
    // other on the same shader and texture setup isn't explained yet;
    // 48 covers every value actually measured, not a theory of why they
    // differ. Flagged the mip-filtering root cause itself to textures.
    assert.ok(
      ab.smaaDiff <= 48,
      label + " SMAA+Output engine vs JS pixel diff: " + ab.smaaDiff,
    );
    assert.ok(
      ab.interleaved <= tolerance,
      label + " interleaved engine vs JS pixel diff: " + ab.interleaved,
    );
    for (const [key, changed] of Object.entries(ab.effects))
      assert.ok(changed, label + " " + key + " had no visible effect at all");
    for (const [which, out] of Object.entries(ab.disposeThenRecreate))
      assert.deepEqual(
        out.slice(0, 3),
        [128, 64, 32],
        label + " dispose-then-recreate (" + which + "): " + out,
      );
    // Speed must not drop: logged for visibility, and checked against a
    // generous bound rather than a tight one, since wall-clock timing on a
    // shared machine is inherently noisy - this is a smoke test for "the
    // engine path got dramatically slower", not a benchmark.
    const { engineTime, jsTime, ratio } = ab.timeEngineVsJS;
    console.log(
      label,
      "Bloom+FXAA+Output engine",
      engineTime.toFixed(1) + "ms vs JS",
      jsTime.toFixed(1) + "ms (ratio " + ratio.toFixed(2) + ")",
    );
    assert.ok(
      ratio <= 3,
      label + " engine path is " + ratio.toFixed(2) + "x the JS path's time: " + JSON.stringify(ab.timeEngineVsJS),
    );
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
