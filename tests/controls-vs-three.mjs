// Drives 3cpp's OrbitControls and three 0.188's real OrbitControls with the
// exact same real pointer/wheel events on an otherwise-identical camera and
// canvas, then diffs the resulting camera/target state to 1e-6. This is the
// live comparison the hand-computed assertions in tests/controls.mjs can't
// give: it needs three itself, which this repo never ships, so it reads the
// one copy the team's scratch folder keeps for this purpose and skips
// itself (not a failure) if that copy isn't present.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const THREE_DIR =
  process.env.THREE_0188_DIR ||
  "/private/tmp/claude-501/s/058609436265/scratchpad/compat/node_modules/three";
if (!existsSync(THREE_DIR + "/build/three.module.js")) {
  console.log(
    "skipping controls-vs-three.mjs: no three 0.188 checkout at",
    THREE_DIR,
    "(set THREE_0188_DIR to point at one)",
  );
  process.exit(0);
}

const routes = new Map([
  [
    "/probe",
    {
      type: "text/html",
      // OrbitControls.js imports the bare specifier 'three'; map it here,
      // before any module graph loads, so a later dynamic import() of it
      // resolves.
      body: `<script type="importmap">{"imports":{"three":"/three.module.js"}}</script><body style="margin:0"><canvas id="a" style="width:200px;height:200px;display:block;position:absolute"></canvas></body>`,
    },
  ],
  ["/3cpp.js", { type: "text/javascript", file: "dist/3cpp.js" }],
  [
    "/OrbitControls.js",
    {
      type: "text/javascript",
      file: THREE_DIR + "/examples/jsm/controls/OrbitControls.js",
    },
  ],
]);
const server = createServer(async (req, res) => {
  let route = routes.get(req.url.split("?")[0]);
  // three.module.js's own build splits off sibling chunks (three.core.js,
  // and so on) by relative import, so serve any .js three asks for from
  // its own build/ directory rather than hand-listing each chunk.
  if (!route && /^\/three\.[\w-]+\.js$/.test(req.url))
    route = { type: "text/javascript", file: THREE_DIR + "/build" + req.url };
  if (!route) return res.writeHead(404).end();
  try {
    const body = route.file ? await readFile(route.file, "utf8") : route.body;
    res.writeHead(200, { "Content-Type": route.type }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");

let browser;
let failed = false;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const page = await browser.newPage();
  const base = "http://127.0.0.1:" + server.address().port;
  await page.goto(base + "/probe");

  // Two independent rigs sharing the one canvas, run one at a time so the
  // same real Playwright mouse/wheel/key events hit each in turn.
  async function makeRig(which) {
    await page.evaluate(
      async ({ which, base }) => {
        let camera, OrbitControls;
        if (which === "c3") {
          const T = await import(base + "/3cpp.js");
          camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
          OrbitControls = T.OrbitControls;
        } else {
          const T = await import(base + "/three.module.js");
          ({ OrbitControls } = await import(base + "/OrbitControls.js"));
          camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
        }
        camera.position.set(0, 0, 5);
        const controls = new OrbitControls(
          camera,
          document.getElementById("a"),
        );
        const events = [];
        for (const type of ["change", "start", "end"])
          controls.addEventListener(type, () => events.push(type));
        globalThis.rig = { camera, controls, events };
      },
      { which, base },
    );
  }
  const configure = (options) =>
    page.evaluate((options) => {
      Object.assign(rig.controls, options);
      rig.controls.update();
      rig.events.length = 0;
    }, options);
  const state = () =>
    page.evaluate(() => ({
      position: rig.camera.position.toArray(),
      quaternion: rig.camera.quaternion.toArray(),
      target: rig.controls.target.toArray(),
      zoom: rig.camera.zoom,
      events: rig.events.slice(),
    }));

  async function drag(dx, dy, button = "left") {
    await page.mouse.move(100, 100);
    await page.mouse.down({ button });
    await page.mouse.move(100 + dx, 100 + dy, { steps: 4 });
    await page.mouse.up({ button });
  }
  async function wheel(deltaY) {
    await page.mouse.move(100, 100);
    await page.mouse.wheel(0, deltaY);
  }

  const near = (got, want, label) =>
    want.forEach((v, i) =>
      assert.ok(
        Math.abs(got[i] - v) < 1e-6,
        `${label}[${i}]: got ${got[i]}, three has ${v}`,
      ),
    );
  async function tick(frames) {
    for (let i = 0; i < frames; i++)
      await page.evaluate(() => rig.controls.update());
  }

  async function compare(name, options, script) {
    await makeRig("three");
    await configure(options);
    const threeResult = await script();
    await makeRig("c3");
    await configure(options);
    const c3Result = await script();
    near(c3Result.position, threeResult.position, name + " position");
    near(c3Result.quaternion, threeResult.quaternion, name + " quaternion");
    near(c3Result.target, threeResult.target, name + " target");
    assert.ok(
      Math.abs(c3Result.zoom - threeResult.zoom) < 1e-6,
      `${name} zoom: got ${c3Result.zoom}, three has ${threeResult.zoom}`,
    );
    assert.deepEqual(
      c3Result.events,
      threeResult.events,
      `${name} event sequence must match three's exactly`,
    );
    console.log(
      "3cpp OrbitControls matches three 0.188 for",
      name + ":",
      JSON.stringify(c3Result.position),
    );
  }

  await compare("rotate+pan+dolly", { enableDamping: false }, async () => {
    await drag(0, -60); // rotate
    await drag(40, 0, "right"); // pan (screenSpacePanning default true)
    await wheel(100); // dolly out
    return state();
  });

  // zoomToCursor: the dolly should pull the view toward the cursor, not
  // just toward target, so pick a wheel position off-center.
  await compare(
    "zoomToCursor",
    { enableDamping: false, zoomToCursor: true },
    async () => {
      await page.mouse.move(140, 70);
      await page.mouse.wheel(0, -100); // dolly in, toward (140,70)
      return state();
    },
  );

  // Damping: one drag, then several ticks of update() with no further
  // input, same as an app's render loop easing the motion to rest.
  await compare(
    "damping",
    { enableDamping: true, dampingFactor: 0.05 },
    async () => {
      await drag(50, 0);
      await tick(90);
      return state();
    },
  );
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser?.close();
  server.close();
}
if (failed) process.exit(1);
