// Drives OrbitControls with real browser input on a 200 px square canvas,
// where a drag of the full height is one whole turn.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const page = await browser.newPage();
  await page.route("**/probe", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<body style="margin:0"><canvas style="width:200px;height:200px;display:block"></canvas></body>',
    }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port + "/probe");
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
    const controls = new T.OrbitControls(
      camera,
      document.querySelector("canvas"),
    );
    const events = [];
    for (const type of ["start", "end"])
      controls.addEventListener(type, () => events.push(type));
    globalThis.rig = { camera, controls, events };
  });
  const reset = (options = {}) =>
    page.evaluate((options) => {
      const { camera, controls, events } = rig;
      camera.position.set(0, 0, 5);
      controls.target.set(0, 0, 0);
      Object.assign(
        controls,
        { enabled: true, maxDistance: Infinity },
        options,
      );
      controls.update();
      events.length = 0;
    }, options);
  const state = () =>
    page.evaluate(() => ({
      at: rig.camera.position.toArray(),
      target: rig.controls.target.toArray(),
      events: rig.events.slice(),
    }));
  async function drag(dx, dy, button = "left") {
    await page.mouse.move(100, 100);
    await page.mouse.down({ button });
    await page.mouse.move(100 + dx, 100 + dy, { steps: 4 });
    await page.mouse.up({ button });
  }
  const near = (got, want, label) =>
    want.forEach((v, i) =>
      assert.ok(
        Math.abs(got[i] - v) < 0.01,
        `${label}: got ${got}, expected ${want}`,
      ),
    );

  await reset();
  await drag(50, 0);
  let now = await state();
  near(now.at, [-5, 0, 0], "drag right");
  assert.deepEqual(now.events, ["start", "end"]);

  await reset();
  await drag(0, 25);
  near(
    (await state()).at,
    [0, 5 * Math.SQRT1_2, 5 * Math.SQRT1_2],
    "drag down",
  );
  await drag(0, 90);
  now = await state();
  assert.ok(now.at[1] > 4.99 && now.at[2] > 0, "pitch must stop at the pole");

  // At 90 degrees, five units away, the canvas height covers ten units.
  await reset();
  await drag(20, 0, "right");
  now = await state();
  near(now.target, [-1, 0, 0], "pan moves the target");
  near(now.at, [-1, 0, 5], "pan carries the camera");

  // The browser delivers wheel events after the call returns.
  async function wheel(delta) {
    const before = (await state()).at.join();
    await page.mouse.move(100, 100);
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(
      (before) => rig.camera.position.toArray().join() !== before,
      before,
      { timeout: 3000 },
    );
  }
  await reset();
  await wheel(100);
  // Three's zoom scale is 0.95^(zoomSpeed*|delta*0.01|), not the old
  // exp(delta*0.0015) guess.
  near((await state()).at, [0, 0, 5 / 0.95], "wheel zooms out");
  await reset({ maxDistance: 5.2 });
  await wheel(300);
  near((await state()).at, [0, 0, 5.2], "zoom stops at maxDistance");

  await reset({ enabled: false });
  await drag(50, 0);
  near((await state()).at, [0, 0, 5], "disabled controls ignore input");
  await reset();
  await page.evaluate(() => rig.controls.dispose());
  await drag(50, 0);
  near((await state()).at, [0, 0, 5], "disposed controls ignore input");
  console.log("Orbit, pole, pan, zoom, disable and dispose checks passed");
} finally {
  await browser?.close();
  server.close();
}
