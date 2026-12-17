// Real-time companion to system.mjs. Use the recording's CSS viewport and
// report the worst gaps as well as mean FPS. No accelerated animation clock.
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
const server = serve();
await once(server, "listening");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1460, height: 1075 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(60000);
  await page.goto(
    "http://127.0.0.1:" +
      server.address().port +
      "/space/play.html?mode=flight",
  );
  await page.waitForFunction(
    () => document.getElementById("mode").textContent === "Arrow",
  );
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const samples = document.getElementById("samples");
    window.framesMeasured = [];
    let last;
    function measure(t) {
      if (last != null)
        framesMeasured.push({ ms: t - last, altitude: samples.textContent });
      last = t;
      requestAnimationFrame(measure);
    }
    requestAnimationFrame(measure);
  });
  await page.keyboard.down("ArrowUp");
  await page.waitForFunction(
    () =>
      document.querySelector("header strong").textContent === "Terra" &&
      parseInt(
        document.getElementById("samples").textContent.replaceAll(",", ""),
      ) < 1300,
  );
  await page.keyboard.up("ArrowUp");
  await page.keyboard.press("l");
  await page.waitForFunction(
    () => document.getElementById("mode").textContent === "rover",
  );
  await page.keyboard.press("b");
  await page.waitForTimeout(2100);
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(12500);
  const frames = await page.evaluate(() => framesMeasured);
  frames.sort((a, b) => b.ms - a.ms);
  console.log({
    frames: frames.length,
    fps: (1000 * frames.length) / frames.reduce((sum, f) => sum + f.ms, 0),
    p99: frames[Math.floor(0.01 * frames.length)].ms,
    over40ms: frames.filter((f) => f.ms > 40).length,
    worst: frames.slice(0, 5),
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
