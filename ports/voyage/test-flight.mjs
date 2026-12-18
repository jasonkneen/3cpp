import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const origin = process.argv.includes("--hosted")?"https://world-4774--battleworld-vault.netlify.app/":"http://127.0.0.1:5874/";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const errors = [],
    assets = new Set();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || /GL_INVALID|WebGL: INVALID/.test(m.text()))
      errors.push(m.text().slice(0, 300));
  });
  page.on("response", (r) => {
    if (!r.ok()) errors.push(r.url());
    assets.add(new URL(r.url()).pathname);
  });
  await page.route("**/*", (r) =>
    r.request().url().startsWith(origin) ? r.continue() : r.abort(),
  );
  await page.addInitScript(() => {
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
      "linkProgram",
    ]) {
      const proto = WebGL2RenderingContext.prototype;
      const fn = proto[name];
      proto[name] = function (...args) {
        if (this.canvas.dataset?.pipeline === "3cpp") {
          const key = name === "linkProgram" ? "linksSeen" : "drawsSeen";
          this.canvas[key] = (this.canvas[key] || 0) + 1;
        }
        return fn.apply(this, args);
      };
    }
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const button = page.locator("#take");
  await button.click();
  await page.waitForFunction(
    () => document.querySelector("#take").textContent !== "Take control",
  );
  const stats = () =>
    page.evaluate(
      () =>
        document.querySelector('canvas[data-pipeline="3cpp"]').pipelineStats,
    );
  const before = await stats();
  await page.keyboard.down("a");
  await page.waitForTimeout(700);
  await page.keyboard.up("a");
  await page.keyboard.down("k");
  await page.waitForTimeout(500);
  await page.keyboard.up("k");
  const after = await page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-pipeline="3cpp"]');
    return {
      ...canvas.pipelineStats,
      linksSeen: canvas.linksSeen,
      drawsSeen: canvas.drawsSeen,
    };
  });
  assert.equal(after.drawsSeen, after.draws + after.feedback);
  assert.equal(after.linksSeen, after.programs);
  console.log({ before, after, mode: await button.textContent(), errors });
  assert(
    after.draws > before.draws && after.feedback >= 2 && after.programs > 2,
  );
  assert(assets.has("/assets/engine.wasm"));
  assert(assets.has("/assets/forest-worker-CXQOqSzC.js"));
  for (const key of ["n", "n", "g", "g", "v", "w", "ArrowLeft", "p"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(440);
    assert(
      !/Try again|interrupted/.test(await page.locator("body").innerText()),
      await page.locator("body").innerText(),
    );
  }
  await page.keyboard.press("Escape");
  console.log("control mode", await button.textContent(), errors);
  await button.click();
  await page.waitForFunction(
    () => document.querySelector("#take").textContent === "Take control",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
