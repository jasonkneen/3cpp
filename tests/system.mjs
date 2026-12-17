import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  await page.addInitScript(() => {
    const pad = {
      mapping: "standard",
      connected: true,
      index: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
    };
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] });
    window.controls = (buttons = [], axes = [0, 0, 0, 0]) => {
      pad.axes = axes;
      pad.buttons.forEach((b, i) => {
        b.pressed = buttons.includes(i);
        b.value = +b.pressed;
      });
    };
    let clock = 0,
      last;
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        if (t !== last) clock += 100;
        last = t;
        cb(clock);
      });
  });
  await page.goto(
    "http://127.0.0.1:" +
      server.address().port +
      "/space/play.html?mode=flight",
  );
  await page.waitForFunction(
    () => document.getElementById("mode").textContent === "Arrow",
  );
  const results = await page.evaluate(async () => {
    const T = await import("/space/3cpp.js");
    const proto = T.WebGLRenderer.prototype,
      render = proto.render;
    let scene, cam;
    proto.render = function (s, c) {
      if (c.isPerspectiveCamera) {
        scene = s;
        cam = c;
      }
      return render.call(this, s, c);
    };
    const frames = async (n = 1) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const id = (k) => document.getElementById(k).textContent;
    const altitude = () => Number(id("samples").replace(/[^0-9]/g, ""));
    const planet = () => document.querySelector("header strong").textContent;
    const until = async (fn, n = 300) => {
      while (!fn() && n-- > 0) await frames();
      if (!fn()) throw Error(planet() + " " + document.body.innerText);
    };
    const tap = async (key) => {
      for (const e of ["keydown", "keyup"])
        dispatchEvent(new KeyboardEvent(e, { key }));
      await frames();
    };
    const check = (v, name) => {
      if (!v) throw Error(name + " " + document.body.innerText);
    };
    await frames(12);
    const object = (name) => scene.getObjectByName(name);
    const ship = object("Arrow Interceptor");
    const wing = () => new T.Vector3(1, 0, 0).applyQuaternion(ship.quaternion);
    const cameraArm = () => cam.position.clone().sub(ship.position);
    const gear = () => object("nose-strut").parent.visible;
    const report = [];
    async function land() {
      await tap("l");
      await until(() => id("instruments").includes("Gear down"));
      check(altitude() <= 10 && Number(id("speed")) < 1, "Gear at speed");
      await until(() => id("mode") === "rover");
      check(
        gear() && Math.abs(object("nose-strut").rotation.z) < 0.01,
        "Gear incomplete",
      );
      report.push(planet() + " touchdown");
    }
    check(!gear(), "Initial gear");
    controls([0, 2]);
    await frames(3);
    check(object("thermal-missile") && object("pulse-bolt"), "Weapon visuals");
    controls([7]);
    await until(() => planet() === "Terra");
    controls();
    await until(() => altitude() < 1550);
    // A centreline dive should stay on target even below the old
    // atmosphere correction threshold.
    let previousAltitude = altitude();
    while (previousAltitude > 450) {
      await frames();
      const forward = new T.Vector3(0, 0, -1).applyQuaternion(ship.quaternion);
      check(
        forward.y < -0.995 && altitude() < previousAltitude,
        "Atmosphere deflection",
      );
      previousAltitude = altitude();
    }
    await land();
    controls([], [0, -1, 0, 0]);
    await frames(9);
    check(Number(id("speed")) > 0, "Rover movement");
    controls();
    await frames(15);
    await tap("e");
    check(id("mode") === "eva", "Exit rover");
    const start = object("survey-explorer").position.clone();
    controls([], [0, -1, 0, 0]);
    await frames(12);
    check(
      object("survey-explorer").position.distanceTo(start) > 0.5,
      "EVA movement",
    );
    controls();
    await tap("b");
    await frames(20);
    check(!gear() && altitude() > 10, "Gear up after launch");
    const arm = cameraArm();
    controls([], [0, 0, 1, 0]);
    await frames(7);
    check(
      cameraArm().distanceTo(arm) > 5 && Math.abs(wing().y) < 0.01,
      "Camera orbit",
    );
    controls([5]);
    await frames(4);
    check(
      cameraArm().dot(new T.Vector3(0, 0, 1).applyQuaternion(ship.quaternion)) <
        4,
      "Steering reset camera",
    );
    controls([11], [0, 0, 1, -1]);
    const base = altitude();
    await frames(7);
    check(altitude() > base + 5 && wing().y < -0.8, "R3 roll and lift");
    controls([], [0, 0, -1, 1]);
    await frames(7);
    check(Math.abs(wing().y) < 0.01, "Roll back");
    controls([11]);
    await frames(2);
    check(id("pad").includes("1 Camera"), "R3 return");
    controls([7], [1, 0, 0, 0]);
    await frames(12);
    check(wing().y < -0.55 && Number(id("speed")) > 8, "Flying right bank");
    controls([4]);
    await frames(10);
    check(Math.abs(wing().y) < 0.01, "Flat yaw");
    controls([], [-1, 0, 0, 0]);
    await frames(9);
    check(wing().y > 0.55, "Left bank");
    controls([7], [0, 1, 0, 0]);
    await frames(8);
    controls([7]);
    await until(() => altitude() > 4200);
    report.push("Terra rover, EVA, gear up, R3, turns and exit");
    controls();
    await tap("r");
    await land();
    await tap("r");
    controls([7], [1, 0, 0, 0]);
    await frames(9);
    controls([7]);
    await until(() => planet() === "Rime");
    await until(() => altitude() < 1800);
    controls();
    await land();
    return report;
  });
  console.log(results);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
