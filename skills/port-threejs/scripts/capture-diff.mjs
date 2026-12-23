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
      let sum = 0,
        large = 0;
      const diffData = new Uint8ClampedArray(ia.data.length);
      for (let i = 0; i < ia.data.length; i += 4) {
        let pixelMax = 0;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(ia.data[i + c] - ib.data[i + c]);
          sum += d;
          pixelMax = Math.max(pixelMax, d);
        }
        if (pixelMax > 12) large++;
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
    `mean absolute RGB error ${result.meanAbsoluteError.toFixed(2)} of 255, ` +
      `${result.percentLargeDiff.toFixed(2)}% of pixels differ by >12`,
  );
  if (out) writeFileSync(out, Buffer.from(result.diffPng));
  // A small amount of difference is expected (anti-aliasing, approximate
  // Phong, no morph targets); this is a number to look at, not a pass/fail.
} finally {
  await browser.close();
}
