import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage({ viewport: { width: 1152, height: 750 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  await p.addInitScript(() => {
    let clock = 0;
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf(() => cb((clock += 100)));
    window.sim = {
      axes: [0, 0, 0, 0],
      buttons: [],
      mapping: "standard",
      connected: true,
      index: 0,
    };
    Object.defineProperty(navigator, "getGamepads", {
      value: () => [window.sim],
    });
  });
  await p.goto(
    "http://127.0.0.1:" + server.address().port + "/space/play.html",
  );
  const set = (buttons = [], axes = [0, 0, 0, 0]) =>
    p.evaluate(
      ([indices, axes]) => {
        sim.axes = axes;
        sim.buttons = Array.from({ length: 17 }, (_, i) => ({
          value: +indices.includes(i),
          pressed: indices.includes(i),
        }));
      },
      [buttons, axes],
    );
  const wait = async (fn) => {
    await p.waitForFunction(fn, null, { timeout: 35000 });
    assert.deepEqual(errors, []);
  };
  const snap = async (name) => {
    if (process.env.CAPTURE)
      await p.screenshot({ path: ".local/" + name + ".jpg", quality: 90 });
  };
  try {
    await wait(() =>
      document.getElementById("marker").textContent.includes("XENOBOTANY"),
    );
    await snap("pad");
    await set([0]);
    await wait(() => document.getElementById("mode").textContent === "eva");
    await set([2]);
    await wait(() => document.body.classList.contains("flight"));
    await set();
    await wait(
      () => parseInt(document.getElementById("samples").textContent) >= 13,
    );
    await snap("low");
    const trace = await p.evaluate(async () => {
      const T = await import("/space/3cpp.js");
      const proto = T.WebGLRenderer.prototype,
        render = proto.render;
      const forward = (o) =>
        new T.Vector3(0, 0, -1).applyQuaternion(o.quaternion);
      return new Promise((resolve) => {
        const samples = [];
        proto.render = function (scene, camera) {
          const result = render.call(this, scene, camera);
          if (!camera.isPerspectiveCamera) return result;
          const ship = scene.getObjectByName("Arrow Interceptor");
          const aim = forward(camera);
          samples.push({
            alt: ship.position.y,
            pitch: forward(ship).y,
            heading: forward(ship).x,
            cam: aim.y,
            visible: ship.position
              .clone()
              .sub(camera.position)
              .normalize()
              .dot(aim),
          });
          const n = samples.length;
          if (n === 10) sim.axes[1] = 1;
          if (n === 15 || n === 33) sim.axes[1] = 0;
          if (n === 28) sim.axes[1] = -1;
          if (n === 46) sim.axes[2] = 1;
          if (n === 59) sim.axes[2] = -1;
          if (n === 72) sim.axes[2] = 0;
          // Start a powered climb, then turn both ways with off-axis noise.
          if (n === 84) {
            sim.buttons[7] = { pressed: true, value: 1 };
            sim.axes[1] = 1;
          }
          if (n === 89) {
            sim.buttons[7] = { pressed: false, value: 0 };
            sim.axes = [-1, 0.12, 0, 0];
          }
          if (n === 99) sim.axes = [1, -0.1, 0, 0];
          if (n === 109) {
            sim.axes = [0, 0, 0, 0];
            proto.render = render;
            resolve(samples);
          }
          return result;
        };
      });
    });
    const lag = (i) => trace[i].pitch - trace[i].cam;
    // Compare moving and settled angles because the chase rig looks slightly down.
    assert(trace[14].alt > trace[9].alt + 2);
    assert(trace[32].alt < trace[27].alt - 2);
    assert(lag(14) > lag(27) + 0.12);
    assert(lag(32) < lag(45) - 0.12);
    assert(Math.abs(lag(45)) < 0.2);
    assert(trace.every((frame) => frame.visible > 0.99));
    assert(trace[88].pitch > 0.5);
    assert(Math.abs(trace[98].heading - trace[88].heading) > 0.5);
    assert(Math.abs(trace[108].heading - trace[98].heading) > 0.5);
    assert(
      trace
        .slice(89)
        .every((frame) => Math.abs(frame.alt - trace[88].alt) < 0.01),
    );
    assert(Math.abs(trace[108].pitch) < 0.001);
    await p.keyboard.press("n");
    await wait(() =>
      document.getElementById("instruments").textContent.includes("Gear down"),
    );
    await p.keyboard.press("n");
    await wait(() =>
      document.getElementById("instruments").textContent.includes("Gear up"),
    );
    await set([7], [0, 1, 0, 0]);
    await wait(
      () =>
        parseInt(
          document.getElementById("instruments").textContent.split("Pitch ")[1],
        ) >= 50,
    );
    await set([7]);
    await wait(
      () => document.getElementById("credits").textContent === "Low orbit",
    );
    await set();
    await wait(
      () =>
        parseInt(
          document.getElementById("samples").textContent.replaceAll(",", ""),
        ) > 9500,
    );
    await snap("high");
    await set([13]);
    await wait(() =>
      document.getElementById("notice").textContent.includes("Autoland"),
    );
    await set();
    await wait(() => document.getElementById("mode").textContent === "rover");
    await snap("after");
    await p.keyboard.press("b");
    await wait(() => document.body.classList.contains("flight"));
    await p.keyboard.down("ArrowUp");
    await p.keyboard.down("s");
    await wait(
      () =>
        parseInt(
          document.getElementById("instruments").textContent.split("Pitch ")[1],
        ) > 10,
    );
    await p.keyboard.up("s");
    await p.keyboard.up("ArrowUp");
    await p.keyboard.down("x");
    await wait(() =>
      document
        .getElementById("instruments")
        .textContent.startsWith("Throttle 0%"),
    );
    await p.keyboard.up("x");
    await p.keyboard.press("l");
    await wait(() => !document.body.classList.contains("flight"));
    console.log(
      "Arrow launch, pitch, throttle, gear, orbital ascent, braking and autoland passed",
    );
  } catch (e) {
    console.error(errors.slice(0, 3), await p.locator("main").innerText());
    throw e;
  }
} finally {
  await browser?.close();
  server.close();
}
