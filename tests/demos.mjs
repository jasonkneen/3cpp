// Opens the gallery and every demo as a visitor would. Run with --thumbnails to
// redraw the gallery's pictures from the demos themselves.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import demos from "../examples/demos.mjs";
import { serve } from "../tools/serve.mjs";
import { onMac } from "./mac.mjs";

const thumbnails = process.argv.includes("--thumbnails");
// The moment each picture is taken, in seconds.
const moments = { glass: 6, city: 30, planet: 6, ocean: 6, wave: 6 };
const server = serve();
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  async function open(path) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("response", (r) => r.ok() || errors.push(r.status() + r.url()));
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (url.protocol === "data:" || url.protocol === "blob:") return;
      if (url.origin !== origin) errors.push("Left the server: " + url);
      if (/three/i.test(url.pathname)) errors.push("Loaded Three.js: " + url);
    });
    await page.goto(origin + path);
    return { page, errors };
  }
  async function visit({ name }) {
    const { page, errors } = await open("/demos/" + name + ".html");
    await page.waitForFunction(
      () => globalThis.demo?.renderer.info.render.frame > 1,
      null,
      { timeout: 30000 },
    );
    // Plays on to a moment and samples a coarse grid of the picture.
    const look = (from, to) =>
      page.evaluate(
        ([from, to]) => {
          const { renderer, draw } = demo;
          renderer.setAnimationLoop(null);
          for (let t = from; t <= to; t += 1 / 30) draw(t * 1000);
          const gl = renderer.getContext(),
            { width, height } = gl.canvas,
            pixel = new Uint8Array(4),
            grid = [];
          for (let y = 0; y < 20; y++)
            for (let x = 0; x < 32; x++) {
              gl.readPixels(
                Math.floor(((x + 0.5) / 32) * width),
                Math.floor(((y + 0.5) / 20) * height),
                1,
                1,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                pixel,
              );
              grid.push(pixel[0] + pixel[1] + pixel[2]);
            }
          return { grid, error: gl.getError(), lost: gl.isContextLost() };
        },
        [from, to],
      );
    const changed = (a, b) =>
      a.grid.filter((v, i) => Math.abs(v - b.grid[i]) > 12).length;
    const early = await look(0, 1),
      late = await look(1, 5);
    assert.equal(late.error, 0, name + " raised a WebGL error");
    assert.equal(late.lost, false);
    const levels = new Set(late.grid.map((v) => v >> 4)).size;
    assert.ok(levels >= 8, `${name} looks flat: ${levels} brightness levels`);
    const moved = changed(early, late);
    assert.ok(moved > 15, `${name} barely moves: ${moved} samples changed`);
    // Dragging turns the view.
    const facing = () => page.evaluate(() => demo.camera.quaternion.toArray());
    const before = await facing();
    await page.mouse.move(640, 400);
    await page.mouse.down();
    await page.mouse.move(900, 430, { steps: 4 });
    await look(5, 5.2);
    const after = await facing();
    await page.mouse.up();
    const turn = before.reduce((n, v, i) => n + Math.abs(v - after[i]), 0);
    assert.ok(turn > 0.05, `${name} ignored a drag: ${turn}`);
    assert.deepEqual(errors, [], name);
    console.log(name, levels, "levels,", moved, "of 640 samples moved");
    await page.close();
  }
  // The Mac app must draw a demo's first second as the browser does.
  async function onBoth({ name }) {
    // Samples the picture on a grid. Rows come bottom first.
    const sample = `(read) => {
      demo.renderer.setAnimationLoop(null);
      for (let t = 0; t <= 1; t += 1 / 30) demo.draw(t * 1000);
      const { width, height } = demo.renderer.domElement, grid = [];
      for (let y = 0; y < 20; y++) for (let x = 0; x < 32; x++)
        grid.push(...read(demo.renderer,
          Math.floor(((x + 0.5) / 32) * width), Math.floor(((y + 0.5) / 20) * height)));
      return grid;
    }`;
    const mac = await onMac(
      "demo-" + name,
      `import "./examples/demos/${name}.js";
report((${sample})((r, x, y) => Array.from(r.backend.read(x, y, 1, 1))));`,
      { first: "__resized(1280, 800, 1);" },
    );
    if (!mac) return;
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    // Frames come only from the test.
    await page.addInitScript(
      () => (globalThis.requestAnimationFrame = () => 1),
    );
    await page.goto(origin + "/demos/" + name + ".html");
    await page.waitForFunction(() => globalThis.demo, null, { polling: 100 });
    const web = await page.evaluate(`(${sample})((r, x, y) => {
      const gl = r.getContext(), out = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return Array.from(out);
    })`);
    await page.close();
    const off = web.filter((v, i) => Math.abs(v - mac[i]) > 6).length;
    console.log(name, "on the Mac:", off, "of", web.length, "values differ");
    assert.ok(off < web.length * 0.005, `${name} differs on the Mac: ${off}`);
  }
  async function photograph({ name }) {
    const { page } = await open("/demos/" + name + ".html");
    await page.waitForFunction(() => globalThis.demo);
    await page.addStyleTag({ content: "a,p{display:none}" });
    await page.evaluate((end) => {
      demo.renderer.setAnimationLoop(null);
      for (let t = 0; t <= end; t += 1 / 30) demo.draw(t * 1000);
    }, moments[name]);
    await page.screenshot({
      path: "examples/demos/" + name + ".jpg",
      type: "jpeg",
      quality: 84,
    });
    await page.close();
  }
  async function gallery() {
    const { page, errors } = await open("/");
    const links = await page.$$eval("li a", (all) =>
      all.map((a) => new URL(a.href).pathname),
    );
    assert.deepEqual(
      links,
      demos.map((demo) => "/demos/" + demo.name + ".html"),
    );
    const broken = await page.$$eval("img", (all) =>
      all.filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src),
    );
    assert.deepEqual(broken, []);
    await page.click("li a");
    await page.waitForFunction(() => globalThis.demo);
    await page.click("text=All demos");
    await page.waitForSelector("li a");
    assert.deepEqual(errors, []);
    await page.close();
  }
  if (thumbnails) for (const demo of demos) await photograph(demo);
  else {
    await gallery();
    await Promise.all(demos.map(visit));
    await Promise.all(demos.map(onBoth));
  }
} finally {
  await browser?.close();
  server.close();
}
