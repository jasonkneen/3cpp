import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 880, height: 580 } });
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    requests.push(u.pathname);
    if (u.origin !== origin) {
      errors.push(u.href);
      return route.abort();
    }
    return route.continue();
  });
  // Advance the animation clock by 150 ms per rendered frame.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "getGamepads", { value: () => [] });
    const raf = window.requestAnimationFrame.bind(window);
    let ms = 0;
    window.requestAnimationFrame = (cb) => raf(() => cb((ms += 150)));
  });
  await page.goto(origin + "/space/play.html");
  const wait = async (selector, pattern) => {
    await page.waitForFunction(
      ([s, re]) => new RegExp(re).test(document.querySelector(s).textContent),
      [selector, pattern],
      { timeout: 24000 },
    );
    assert.deepEqual(errors, []);
  };
  try {
    await wait("#marker", "XENOBOTANY");
    // Observe the actual scene passed to the renderer without adding a game API.
    await page.evaluate(async () => {
      const T = await import("/space/3cpp.js");
      const render = T.WebGLRenderer.prototype.render;
      T.WebGLRenderer.prototype.render = function (scene, camera) {
        if (!scene.isScene) return render.call(this, scene, camera);
        const rover = scene.getObjectByName("rover-tyres");
        const actor = scene.getObjectByName("survey-explorer");
        const forward = new T.Vector3(0, 0, -1).applyQuaternion(
          actor.quaternion,
        );
        const delta = camera.position.clone().sub(actor.position);
        window.pose = {
          eye: camera.position.toArray(),
          actor: actor.position.toArray(),
          facing: forward.dot(delta.normalize()),
          wheels: Array.from(
            { length: 6 },
            (_, i) => rover.instanceMatrix.array[i * 16 + 13],
          ),
        };
        return render.call(this, scene, camera);
      };
    });
    await page.waitForFunction(() => window.pose);
    const pose = () => page.evaluate(() => window.pose);
    const start = await pose();
    await page.mouse.move(260, 300);
    await page.mouse.down();
    await page.mouse.move(485, 310, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(() => Math.abs(window.pose.eye[0]) > 6);
    await page.mouse.wheel(0, -430);
    await page.waitForFunction(
      () => Math.hypot(pose.eye[0] + 0.9, pose.eye[2] + 3) < 8,
    );
    await page.keyboard.press("c");
    await page.waitForFunction(() => Math.abs(pose.eye[0]) < 2);
    await page.keyboard.down("w");
    await wait("#speed", "^[1-9]");
    await page.keyboard.up("w");
    await page.waitForFunction(
      (initial) => pose.wheels.some((h, i) => Math.abs(h - initial[i]) > 0.006),
      start.wheels,
    );
    await page.keyboard.press("e");
    await wait("#mode", "eva");
    const exit = await pose();
    await page.keyboard.down("s");
    await page.waitForFunction(
      (z) => pose.actor[2] > z + 0.35 && pose.facing > 0.8,
      exit.actor[2],
    );
    await page.keyboard.up("s");
    await page.keyboard.down("w");
    await wait("#speed", "^[1-9]");
    await page.keyboard.up("w");
    await page.keyboard.press("r");
    for (const total of [120, 280]) {
      await page.keyboard.press("f");
      await page.waitForSelector("[data-key=f].active", { state: "hidden" });
      await wait("#marker", " [012] m$");
      await page.keyboard.press("e");
      await wait("#mode", "eva");

      if (
        !(
          await page.locator("[data-key=e]:not([data-air])").innerText()
        ).includes("Collect")
      )
        await page.keyboard.press("f");
      await wait("[data-key=e]:not([data-air])", "Collect");
      await page.keyboard.press("e");
      await wait("#credits", String(total));
      if (total === 120) {
        await page.keyboard.press("e");
        await wait("#mode", "rover");
      }
    }
    await wait("#notice", "Survey complete");
    await page.keyboard.press("r");
    await wait("#samples", "^0");
    assert(requests.includes("/space/engine.wasm"));
    assert(!requests.some((s) => /three|stock|reference/.test(s)));
    console.log("Survey passed", requests);
  } catch (e) {
    console.log(await page.locator("main").innerText(), errors.slice(0, 3));
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
