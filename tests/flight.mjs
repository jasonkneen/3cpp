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
