// Drives DragControls/TrackballControls/FlyControls/FirstPersonControls/
// PointerLockControls/MapControls with real browser pointer, keyboard and
// mousemove events (not just construct-and-call-methods smoke testing), on
// a real headless Chrome page, same harness as tests/controls.mjs.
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
  const near = (got, want, eps, label) =>
    assert.ok(Math.abs(got - want) < eps, `${label}: got ${got}, expected ${want}`);

  // --- DragControls: an orthographic camera makes the result exact -
  // screen NDC maps linearly onto the world plane the object drags on. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    camera.position.set(0, 0, 5);
    const mesh = new T.Mesh(new T.BoxGeometry(2, 2, 2), new T.MeshBasicMaterial());
    const controls = new T.DragControls(
      [mesh],
      camera,
      document.querySelector("canvas"),
    );
    const events = [];
    for (const type of ["dragstart", "drag", "dragend"])
      controls.addEventListener(type, () => events.push(type));
    globalThis.drag = { mesh, events };
  });
  await page.mouse.move(100, 100); // canvas centre: NDC (0,0), hits the box at the origin
  await page.mouse.down();
  await page.mouse.move(150, 100, { steps: 4 }); // +50px of 200px half-width -> NDC +0.5 -> world +2.5 (ortho half-width 5)
  await page.mouse.up();
  const drag = await page.evaluate(() => ({
    at: drag.mesh.position.toArray(),
    events: drag.events,
  }));
  assert.equal(drag.events[0], "dragstart");
  assert.equal(drag.events.at(-1), "dragend");
  assert.ok(drag.events.includes("drag"));
  near(drag.at[0], 2.5, 0.05, "DragControls x");
  near(drag.at[1], 0, 0.05, "DragControls y");

  // --- TrackballControls: a left drag must rotate the camera about the
  // target without changing its distance from it. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    const controls = new T.TrackballControls(
      camera,
      document.querySelector("canvas"),
    );
    controls.staticMoving = true; // skip the easing step, so one update() is the whole move
    globalThis.tb = { camera, controls };
  });
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(140, 100, { steps: 4 });
  await page.evaluate(() => tb.controls.update());
  await page.mouse.up();
  const tb = await page.evaluate(() => ({
    at: tb.camera.position.toArray(),
    distance: tb.camera.position.distanceTo(tb.controls.target),
  }));
  near(tb.distance, 5, 0.01, "TrackballControls distance");
  assert.notEqual(tb.at[0], 0, "TrackballControls: a horizontal drag should move the camera off the z axis");

  // --- FlyControls: holding "forward" and calling update(dt) must move
  // the camera along -Z by movementSpeed*dt (three's own formula). ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.FlyControls(camera, document.querySelector("canvas"));
    controls.movementSpeed = 2;
    globalThis.fly = { camera, controls };
  });
  await page.keyboard.down("KeyW");
  await page.evaluate(() => fly.controls.update(0.5));
  await page.keyboard.up("KeyW");
  const fly = await page.evaluate(() => fly.camera.position.toArray());
  near(fly[2], -1, 0.001, "FlyControls forward (movementSpeed 2 * dt 0.5)");

  // --- FirstPersonControls: a real mousemove away from the element's
  // centre must turn the camera (lon/lat), not just leave it facing -Z. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.FirstPersonControls(camera, document.querySelector("canvas"));
    globalThis.fpc = { camera, controls };
  });
  await page.mouse.move(150, 100); // right of the 200px canvas's centre
  await page.evaluate(() => fpc.controls.update(0.1));
  const fpcQuat = await page.evaluate(() => fpc.camera.quaternion.toArray());
  assert.notDeepEqual(fpcQuat, [0, 0, 0, 1], "FirstPersonControls: looking away from centre should turn the camera");

  // --- PointerLockControls: its _onMove math only needs isLocked and a
  // real mousemove with movementX/Y - the actual OS pointer-lock grant
  // isn't available in headless Chrome, so force the flag the way the
  // browser's own pointerlockchange handler would once granted. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.PointerLockControls(camera, document.querySelector("canvas"));
    controls.isLocked = true;
    globalThis.plc = { camera, controls };
  });
  await page.evaluate(() => {
    document
      .querySelector("canvas")
      .ownerDocument.dispatchEvent(new MouseEvent("mousemove", { movementX: 100, movementY: 0 }));
  });
  const plcYaw = await page.evaluate(() => plc.camera.quaternion.toArray());
  assert.notDeepEqual(plcYaw, [0, 0, 0, 1], "PointerLockControls: a real mousemove with movementX should yaw the camera");
  const plcMove = await page.evaluate(() => {
    plc.controls.moveForward(1);
    return plc.camera.position.toArray();
  });
  assert.notDeepEqual(plcMove, [0, 0, 0], "PointerLockControls.moveForward should move the camera");

  // --- MapControls: a thin OrbitControls subclass; proven correct by
  // tests/controls.mjs's full OrbitControls coverage, this just checks the
  // one thing it actually changes - its default screenSpacePanning - with a
  // real drag, not a construct-only check. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    const controls = new T.MapControls(camera, document.querySelector("canvas"));
    globalThis.map = { camera, controls };
  });
  assert.equal(await page.evaluate(() => map.controls.screenSpacePanning), false);
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(100, 60, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => map.controls.update());
  const mapAt = await page.evaluate(() => map.camera.position.toArray());
  assert.notDeepEqual(mapAt, [0, 0, 5], "MapControls: a drag should move the orbiting camera");

  console.log("controls2 real pointer/keyboard event checks passed");
} finally {
  await browser?.close();
  server.close();
}
