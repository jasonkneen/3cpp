// Run against npm run start:campaign. The regional flight uses disposable saves.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1024, height: 640 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/frame failed|CONTEXT LOST|GL_INVALID/.test(message.text()))
      errors.push(message.text());
  });
  // The game's frame guard reschedules even after exceptions. Count actual
  // onscreen draws so a live animation callback cannot mask a frozen canvas.
  await page.addInitScript(() => {
    // Physical stick input cancels assisted landing.
    Object.defineProperty(navigator, "getGamepads", { value: () => [] });
    window.presentations = 0;
    const proto = WebGL2RenderingContext.prototype;
    const bind = proto.bindFramebuffer;
    const screen = new WeakMap();
    proto.bindFramebuffer = function (target, buffer) {
      if (target !== this.READ_FRAMEBUFFER) screen.set(this, !buffer);
      return bind.apply(this, arguments);
    };
    const draw = proto.drawElements;
    proto.drawElements = function () {
      if (screen.get(this)) window.presentations++;
      return draw.apply(this, arguments);
    };
  });
  const port = Number(process.env.PORT || 5831);
  await page.goto(`http://127.0.0.1:${port}/?landscape=regional`, {
    waitUntil: "domcontentloaded",
  });
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 120000 });
  await wait(() => /FPS [1-9]/.test(document.body.innerText));
  console.log("Approach");
  await page.keyboard.press("l");
  await wait(() => /\bLANDED\b/.test(document.body.innerText));
  console.log("Touchdown");
  const initial = await page.evaluate(() => window.presentations);
  await page.waitForFunction(
    (start) => window.presentations > start + 30,
    initial,
    { timeout: 15000 },
  );
  assert.deepEqual(errors, []);
  await page.keyboard.down("ArrowUp");
  await wait(() => /CLR [1-9]\d+([.]\d+)? m/.test(document.body.innerText));
  await page.keyboard.up("ArrowUp");
  assert.deepEqual(errors, []);
  console.log("Aster Vale landed, continued drawing and climbed above 10 m");
} finally {
  await browser.close();
}
