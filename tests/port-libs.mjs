// dist/addons/libs/*.js must actually work (not just exist) - many real
// projects import them alongside three.js, and they're not 3cpp's to
// reimplement (see "vendorLibs" in tools/port-notes.mjs), so the only thing
// to verify is that the real vendored packages came through intact. Stats
// needs a live DOM (`document`), so this drives a real headless Chrome page
// rather than a plain Node import.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const libsDir = join(root, "dist/addons/libs");

for (const name of [
  "stats.module.js",
  "lil-gui.module.min.js",
  "tween.module.js",
  "meshopt_decoder.module.js",
]) {
  if (!existsSync(join(libsDir, name))) {
    console.error(`Build the libs first: npm run build:port (missing dist/addons/libs/${name})`);
    process.exit(1);
  }
}

const server = createServer(async (req, res) => {
  const path = req.url === "/" ? "/test.html" : req.url;
  if (path === "/test.html") {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<!doctype html><body><script type="module" src="/test.js"></script></body>`);
  }
  if (path === "/test.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    return res.end(`
      import Stats from "/stats.module.js";
      import { GUI } from "/lil-gui.module.min.js";
      import { Tween } from "/tween.module.js";
      import { MeshoptDecoder } from "/meshopt_decoder.module.js";
      const stats = new Stats();
      document.body.append(stats.dom);
      const gui = new GUI();
      gui.add({ x: 1 }, "x");
      const tweenTarget = { x: 0 };
      const tween = new Tween(tweenTarget).to({ x: 100 }, 100).start(0);
      tween.update(50);
      await MeshoptDecoder.ready;
      window.__result = {
        statsDomIsElement: stats.dom instanceof HTMLElement,
        statsUpdateIsFunction: typeof stats.update === "function",
        guiDomIsElement: gui.domElement instanceof HTMLElement,
        controllerCount: gui.controllers.length,
        tweenAdvanced: tweenTarget.x > 0 && tweenTarget.x < 100,
        meshoptSupported: MeshoptDecoder.supported === true,
        meshoptHasDecodeGltfBuffer: typeof MeshoptDecoder.decodeGltfBuffer === "function",
      };
    `);
  }
  try {
    const body = await readFile(join(libsDir, path.slice(1)));
    res.writeHead(200, { "Content-Type": "text/javascript" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0);
await once(server, "listening");

let browser;
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__result !== undefined);
  const result = await page.evaluate(() => window.__result);
  assert.deepEqual(errors, [], `no console errors importing the vendored libs: ${errors.join("; ")}`);
  assert.equal(result.statsDomIsElement, true, "Stats#dom should be a real DOM element");
  assert.equal(result.statsUpdateIsFunction, true, "Stats#update should be a function");
  assert.equal(result.guiDomIsElement, true, "GUI#domElement should be a real DOM element");
  assert.equal(result.controllerCount, 1, "GUI#add should register a controller");
  assert.equal(result.tweenAdvanced, true, "Tween#update should advance the tweened value");
  assert.equal(result.meshoptSupported, true, "MeshoptDecoder.supported should be true");
  assert.equal(result.meshoptHasDecodeGltfBuffer, true, "MeshoptDecoder.decodeGltfBuffer should be a function");
  console.log("stats.js/lil-gui/tween.js/meshoptimizer vendored libs work in a real browser");
} finally {
  await browser?.close();
  server.close();
}
