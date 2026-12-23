#!/usr/bin/env node
// Captures the same frame from two running servers (the project's original
// three.js build and its ported 3cpp build) with headless Chrome via
// playwright-core, pixel-diffs them, and reports a mean RGB error plus a
// percentage of badly-differing pixels. Deterministic: fixed viewport and
// device pixel ratio, and it waits for a frame count rather than a timer, so
// a repeat run against unchanged code gives the same number.
//
//   node capture-diff.mjs --before http://localhost:5173 --after http://localhost:5174 [--path /] [--out diff.png]
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const before = arg("before");
const after = arg("after");
const path = arg("path", "/");
const out = arg("out");
const width = Number(arg("width", "960"));
const height = Number(arg("height", "640"));
const waitFrames = Number(arg("frames", "3"));

if (!before || !after) {
  console.error("usage: capture-diff.mjs --before <url> --after <url> [--path /] [--out diff.png]");
  process.exit(1);
}

async function capture(browser, url) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => m.type() === "error" && pageErrors.push(m.text()));
  // Freeze time before the page's own scripts run: a project animating by
  // the rAF timestamp, by THREE.Clock (which reads performance.now()
  // internally), or by Date.now() all land on the same frozen frame, so a
  // comparison isn't confounded by the two builds reaching different points
  // of a rotation/bounce at capture time.
  await page.addInitScript(() => {
    const FROZEN = 2000;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => raf(() => f(FROZEN));
    performance.now = () => FROZEN;
    Date.now = () => FROZEN;
    let seed = 1;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  });
  await page.goto(url + path);
  // Looks for the project's renderer under a few common globals; projects
  // without one of these should expose window.__3cppFrame = () => count for
  // this script to wait on, instead of relying on a fixed delay.
  await page
    .waitForFunction(
      (frames) => {
        const r =
          globalThis.__3cppFrame ??
          globalThis.renderer?.info?.render?.frame ??
          globalThis.app?.renderer?.info?.render?.frame;
        return typeof r === "function" ? r() >= frames : r >= frames;
      },
      waitFrames,
      { timeout: 15000 },
    )
    .catch(() => {}); // fall through to a fixed wait if nothing matched
  await page.waitForTimeout(300);
  const png = await page.screenshot();
  await page.close();
  return { png, errors: pageErrors };
}

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
try {
  const [a, b] = await Promise.all([capture(browser, before), capture(browser, after)]);
  if (a.errors.length) console.error("before: page errors:", a.errors);
  if (b.errors.length) console.error("after: page errors:", b.errors);

  // Decode PNGs with the canvas 3cpp's own tests already depend on being
  // available (playwright-core gives us a page to do the decoding in, so no
  // extra image-decoding dependency is needed).
  const page = await browser.newPage();
  const result = await page.evaluate(
    async ({ aBytes, bBytes, width, height }) => {
      async function toImageData(bytes) {
        const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      }
      const [ia, ib] = await Promise.all([toImageData(aBytes), toImageData(bBytes)]);
      if (ia.width !== ib.width || ia.height !== ib.height)
        return { error: `size mismatch: ${ia.width}x${ia.height} vs ${ib.width}x${ib.height}` };
      // Background = the median corner color of the "before" image. A
      // whole-frame mean is misleading whenever most of the frame is empty
      // background (a small, real difference on the object itself reads as
      // a tiny number); object-only pixels are the ones that actually matter.
      function sampleBackground(data, w, h) {
        const samples = [];
        for (const [x0, y0] of [
          [0, 0],
          [w - 5, 0],
          [0, h - 5],
          [w - 5, h - 5],
        ])
          for (let y = y0; y < y0 + 5; y++) for (let x = x0; x < x0 + 5; x++) samples.push(4 * (y * w + x));
        const channel = (c) => samples.map((i) => data[i + c]).sort((a, b) => a - b)[Math.floor(samples.length / 2)];
        return [channel(0), channel(1), channel(2)];
      }
      const bg = sampleBackground(ia.data, ia.width, ia.height);
      let sum = 0,
        large = 0,
        objSum = 0,
        objLarge = 0,
        objPixels = 0;
      const diffData = new Uint8ClampedArray(ia.data.length);
      for (let i = 0; i < ia.data.length; i += 4) {
        let pixelMax = 0,
          bgDistA = 0,
          bgDistB = 0;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(ia.data[i + c] - ib.data[i + c]);
          sum += d;
          pixelMax = Math.max(pixelMax, d);
          bgDistA = Math.max(bgDistA, Math.abs(ia.data[i + c] - bg[c]));
          bgDistB = Math.max(bgDistB, Math.abs(ib.data[i + c] - bg[c]));
        }
        if (pixelMax > 12) large++;
        const isObject = bgDistA > 12 || bgDistB > 12;
        if (isObject) {
          objPixels++;
          objSum += (Math.abs(ia.data[i] - ib.data[i]) + Math.abs(ia.data[i + 1] - ib.data[i + 1]) + Math.abs(ia.data[i + 2] - ib.data[i + 2]));
          if (pixelMax > 12) objLarge++;
        }
        const amplified = Math.min(255, pixelMax * 4);
        diffData[i] = diffData[i + 1] = diffData[i + 2] = amplified;
        diffData[i + 3] = 255;
      }
      const pixels = ia.data.length / 4;
      const diffCanvas = new OffscreenCanvas(ia.width, ia.height);
      diffCanvas.getContext("2d").putImageData(new ImageData(diffData, ia.width, ia.height), 0, 0);
      const diffBlob = await diffCanvas.convertToBlob({ type: "image/png" });
      return {
        meanAbsoluteError: sum / (pixels * 3),
        percentLargeDiff: (100 * large) / pixels,
        objectPixels: objPixels,
        objectPercentOfFrame: (100 * objPixels) / pixels,
        objectMeanAbsoluteError: objPixels ? objSum / (objPixels * 3) : null,
        objectPercentLargeDiff: objPixels ? (100 * objLarge) / objPixels : null,
        diffPng: [...new Uint8Array(await diffBlob.arrayBuffer())],
      };
    },
    { aBytes: [...a.png], bBytes: [...b.png], width, height },
  );
  await page.close();

  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(
    `whole-frame: mean absolute RGB error ${result.meanAbsoluteError.toFixed(2)} of 255, ` +
      `${result.percentLargeDiff.toFixed(2)}% of pixels differ by >12`,
  );
  if (result.objectPixels) {
    console.log(
      `object only (${result.objectPercentOfFrame.toFixed(1)}% of the frame): ` +
        `mean absolute RGB error ${result.objectMeanAbsoluteError.toFixed(2)} of 255, ` +
        `${result.objectPercentLargeDiff.toFixed(2)}% of object pixels differ by >12 — ` +
        `this is the number that matters when the object is a small part of the frame`,
    );
  } else {
    console.log("no object pixels detected against the sampled background — check the --path/viewport, or that both pages actually rendered something");
  }
  if (out) writeFileSync(out, Buffer.from(result.diffPng));
  // A small amount of difference is expected (anti-aliasing, approximate
  // Phong, no morph targets); this is a number to look at, not a pass/fail.
} finally {
  await browser.close();
}
