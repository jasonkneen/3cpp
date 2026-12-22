// Draws the same small scenes on WebGL 2, WebGPU and the Mac app's Metal engine,
// and compares them with pixels worked out by hand.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";
import { grab, onMac } from "./mac.mjs";
import { inPage } from "./page.mjs";
import { SIZE, expected, wantedReadback } from "./backend-scenes.js";

const server = serve();
await once(server, "listening");
let browser;
const failures = [];
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const run = (name, backend) =>
    inPage(browser, server, failures, "backend-scenes", name, backend);
  const [gl, gpu, back, glEffects, gpuEffects, mac] = await Promise.all([
    run("draw", "WebGLRenderer"),
    run("draw", "WebGPURenderer"),
    run("readback", "WebGPURenderer"),
    run("composed", "WebGLRenderer"),
    run("composed", "WebGPURenderer"),
    onMac(
      "backends",
      `import * as T from "three";
import { draw, readback, composed } from "./tests/backend-scenes.js";
${grab}
(async () => {
  report({
    draw: await draw(T, "WebGLRenderer", grab),
    readback: await readback(T),
    composed: await composed(T, "WebGLRenderer", grab),
  });
})();`,
    ),
  ]);
  for (const [label, got] of [
    ["WebGPU", back],
    ["Metal", mac?.readback],
  ])
    for (const [kind, spots] of Object.entries(got ?? {}))
      for (const [spot, want] of Object.entries(wantedReadback(kind))) {
        const have = [spots[spot]].flat();
        if (want.some((v, i) => Math.abs(have[i] - v) > 2))
          failures.push(
            `${label} ${kind} target ${spot}: got ${have}, expected ${want}`,
          );
      }
  for (const [label, got] of [
    ["WebGL", glEffects],
    ["WebGPU", gpuEffects],
    ["Metal", mac?.composed],
  ])
    for (const [source, have] of Object.entries(got ?? {}))
      if ([128, 64, 32].some((v, i) => Math.abs(have[i] - v) > 2))
        failures.push(
          `${label} composed ${source}: got ${have}, expected 128,64,32`,
        );
  const others = [
    ["WebGPU", gpu],
    ["Metal", mac?.draw],
  ].filter(([, all]) => all);
  for (const [name, frames] of Object.entries(expected)) {
    for (const [label, all] of [["WebGL", gl], ...others]) {
      const got = all[name];
      if (got.error) failures.push(`${label} ${name}: ${got.error}`);
      for (const [frame, samples] of Object.entries(frames))
        for (const [x, y, want, slack = 2] of samples) {
          if (!got[frame]) continue;
          const px = Math.floor(((x + 1) / 2) * SIZE),
            py = Math.floor(((1 - y) / 2) * SIZE),
            at = 4 * (py * SIZE + px),
            have = got[frame].slice(at, at + 3);
          if (have.some((v, i) => Math.abs(v - want[i]) > slack))
            failures.push(
              `${label} ${name}/${frame} at (${x}, ${y}): got ${have}, expected ${want}`,
            );
        }
    }
    for (const frame of Object.keys(frames))
      for (const [label, all] of others) {
        const a = gl[name][frame],
          b = all[name][frame];
        if (!a || !b) continue;
        const mean =
          a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
        console.log(
          `${name}/${frame} WebGL vs ${label} mean error ${mean.toFixed(3)}`,
        );
        if (mean > 1)
          failures.push(
            `${name}/${frame}: ${label} differs by ${mean.toFixed(2)} of 255`,
          );
      }
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
