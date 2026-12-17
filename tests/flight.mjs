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
    const turns = await p.evaluate(async () => {
      const T = await import("/space/3cpp.js");
      const proto = T.WebGLRenderer.prototype,
        render = proto.render;
      return new Promise((resolve) => {
        const samples = [];
        proto.render = function (scene, camera) {
          const result = render.call(this, scene, camera);
          if (!camera.isPerspectiveCamera) return result;
          const ship = scene.getObjectByName("Arrow Interceptor");
          const forward = new T.Vector3(0, 0, -1).applyQuaternion(
            ship.quaternion,
          );
          const screenRight = new T.Vector3(1, 0, 0).applyQuaternion(
            camera.quaternion,
          );
          const wing = new T.Vector3(1, 0, 0).applyQuaternion(ship.quaternion);
          samples.push([
            forward.x,
            forward.z,
            screenRight.x,
            screenRight.z,
            wing.y,
            forward.y,
          ]);
          const n = samples.length;
          // Orbit to a front view, then turn continuously past 360 degrees.
          sim.axes[2] = n <= 11 ? 1 : 0;
          sim.buttons[5].pressed = n >= 12 && n < 86;
          sim.axes[0] = n >= 76 && n < 86 ? -0.55 : 0;
          sim.buttons[4].pressed = n >= 86 && n < 150;
          if (n === 150) {
            proto.render = render;
            resolve(samples);
          }
          return result;
        };
      });
    });
    assert(turns[11][2] < 0, "Camera mode must orbit independently");
    assert(Math.abs(turns[74][4]) < 1e-5, "Right bumper must yaw flat");
    assert(turns[85][4] > 0.25, "Left stick must bank into a left turn");
    assert(Math.abs(turns[149][4]) < 1e-5, "Left bumper must yaw flat");
    assert(
      turns.every((sample) => Math.abs(sample[5]) < 1e-5),
      "Turns must hold pitch",
    );
    for (let i = 13; i < turns.length; i++) {
      const [x, z, rx, rz] = turns[i - 1];
      const delta = (turns[i][0] - x) * rx + (turns[i][1] - z) * rz;
      assert(
        i < 76 ? delta > 0.05 : delta < -0.02,
        "Reversed steering at " + i + " delta " + delta,
      );
    }
    await p.keyboard.press("r");
    await p.keyboard.press("b");
    await wait(
      () => parseInt(document.getElementById("samples").textContent) >= 13,
    );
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
            camUp: new T.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).y,
            shipUp: new T.Vector3(0, 1, 0).applyQuaternion(ship.quaternion).y,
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
          if (n === 46) {
            sim.buttons[11] = { pressed: true, value: 1 };
            sim.axes[2] = 1;
            sim.axes[3] = -1;
          }
          if (n === 52) sim.axes[3] = 1;
          if (n === 59) {
            sim.axes[3] = 0;
            sim.buttons[11] = { pressed: false, value: 0 };
          }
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
    assert(trace[58].shipUp < -0.95 && trace[58].camUp > 0.95);
    assert(trace[51].alt > trace[45].alt + 6);
    assert(trace[58].alt < trace[51].alt - 6);
    assert(trace[88].pitch > 0.5);
    assert(Math.abs(trace[98].heading - trace[88].heading) > 0.5);
    assert(Math.abs(trace[108].heading - trace[98].heading) > 0.5);
    assert(
      trace
        .slice(89)
        .every((frame) => Math.abs(frame.alt - trace[88].alt) < 0.01),
    );
    assert(
      trace
        .slice(89)
        .every((frame) => Math.abs(frame.pitch - trace[88].pitch) < 0.00001),
    );
    await p.keyboard.press("n");
    await p.waitForFunction(() => document.body.classList.contains("flight"));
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
    // In orbit, flip the aircraft, exercise the bumpers and then command
    // both pitch directions. Sample actual hull orientation, not HUD text.
    const orbital = await p.evaluate(async () => {
      const T = await import("/space/3cpp.js");
      const proto = T.WebGLRenderer.prototype,
        render = proto.render;
      return new Promise((resolve) => {
        const frames = [];
        sim.axes = [0, -1, 1, 0];
        proto.render = function (scene, camera) {
          const result = render.call(this, scene, camera);
          if (!camera.isPerspectiveCamera) return result;
          const q = scene.getObjectByName("Arrow Interceptor").quaternion;
          const nose = new T.Vector3(0, 0, -1).applyQuaternion(q);
          const top = new T.Vector3(0, 1, 0).applyQuaternion(q);
          frames.push({ pitch: nose.y, up: top.y });
          const n = frames.length;
          // The throttle wait can end at different climb angles. Level by
          // measured pitch before checking inversion against the horizon.
          if (nose.y <= 0.08 && n <= 12) sim.axes[1] = 0;
          if (n === 13) {
            sim.axes[2] = 0;
            sim.buttons[4].pressed = true;
          }
          if (n === 20) {
            sim.buttons[4].pressed = false;
            sim.axes[1] = 1;
          }
          if (n === 25) sim.axes[1] = -1;
          if (n === 30) {
            sim.axes[1] = 0;
            proto.render = render;
            resolve(frames);
          }
          return result;
        };
      });
    });
    assert(orbital[19].up < -0.8);
    assert(Math.abs(orbital[19].pitch - orbital[12].pitch) < 1e-5);
    assert(orbital[24].pitch > orbital[19].pitch + 0.45);
    assert(orbital[29].pitch < orbital[24].pitch - 0.45);
    await set([13]);
    await wait(() =>
      document.getElementById("notice").textContent.includes("Autoland"),
    );
    await set();
    assert(
      await p.evaluate(() =>
        document.getElementById("instruments").textContent.includes("Gear up"),
      ),
    );
    await wait(() =>
      document.getElementById("instruments").textContent.includes("Gear down"),
    );
    assert(
      await p.evaluate(
        () =>
          parseFloat(
            document.getElementById("samples").textContent.replaceAll(",", ""),
          ) <= 10,
      ),
    );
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
