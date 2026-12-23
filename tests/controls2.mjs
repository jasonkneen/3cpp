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
    assert.ok(
      Math.abs(got - want) < eps,
      `${label}: got ${got}, expected ${want}`,
    );

  // --- DragControls: an orthographic camera makes the result exact -
  // screen NDC maps linearly onto the world plane the object drags on. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    camera.position.set(0, 0, 5);
    const mesh = new T.Mesh(
      new T.BoxGeometry(2, 2, 2),
      new T.MeshBasicMaterial(),
    );
    // Real three's DragControls.PAN reads _selected.parent.matrixWorld
    // unconditionally, same as 3cpp's now does - needs a parent, same as
    // any mesh a real scene graph would drag.
    new T.Scene().add(mesh);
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
  assert.notEqual(
    tb.at[0],
    0,
    "TrackballControls: a horizontal drag should move the camera off the z axis",
  );

  // --- FlyControls: holding "forward" and calling update(dt) must move
  // the camera along -Z by movementSpeed*dt (three's own formula). ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.FlyControls(
      camera,
      document.querySelector("canvas"),
    );
    controls.movementSpeed = 2;
    globalThis.fly = { camera, controls };
  });
  await page.keyboard.down("KeyW");
  await page.evaluate(() => fly.controls.update(0.5));
  await page.keyboard.up("KeyW");
  const fly = await page.evaluate(() => fly.camera.position.toArray());
  near(fly[2], -1, 0.001, "FlyControls forward (movementSpeed 2 * dt 0.5)");

  // --- FirstPersonControls: three's real class only turns the camera
  // while the pointer is held down (mouseDragOn), by its drag distance
  // from where the drag started - a bare mousemove with no button down
  // does nothing. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.FirstPersonControls(
      camera,
      document.querySelector("canvas"),
    );
    globalThis.fpc = { camera, controls };
  });
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(150, 100, { steps: 4 }); // drag right of the canvas's centre
  await page.evaluate(() => fpc.controls.update(0.1));
  const fpcQuat = await page.evaluate(() => fpc.camera.quaternion.toArray());
  await page.mouse.up();
  assert.notDeepEqual(
    fpcQuat,
    [0, 0, 0, 1],
    "FirstPersonControls: dragging away from centre should turn the camera",
  );

  // --- PointerLockControls: its _onMove math only needs isLocked and a
  // real mousemove with movementX/Y - the actual OS pointer-lock grant
  // isn't available in headless Chrome, so force the flag the way the
  // browser's own pointerlockchange handler would once granted. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    const controls = new T.PointerLockControls(
      camera,
      document.querySelector("canvas"),
    );
    controls.isLocked = true;
    globalThis.plc = { camera, controls };
  });
  await page.evaluate(() => {
    document
      .querySelector("canvas")
      .ownerDocument.dispatchEvent(
        new MouseEvent("mousemove", { movementX: 100, movementY: 0 }),
      );
  });
  const plcYaw = await page.evaluate(() => plc.camera.quaternion.toArray());
  assert.notDeepEqual(
    plcYaw,
    [0, 0, 0, 1],
    "PointerLockControls: a real mousemove with movementX should yaw the camera",
  );
  const plcMove = await page.evaluate(() => {
    plc.controls.moveForward(1);
    return plc.camera.position.toArray();
  });
  assert.notDeepEqual(
    plcMove,
    [0, 0, 0],
    "PointerLockControls.moveForward should move the camera",
  );

  // --- MapControls: a thin OrbitControls subclass; proven correct by
  // tests/controls.mjs's full OrbitControls coverage, this just checks the
  // one thing it actually changes - its default screenSpacePanning - with a
  // real drag, not a construct-only check. ---
  await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    const controls = new T.MapControls(
      camera,
      document.querySelector("canvas"),
    );
    globalThis.map = { camera, controls };
  });
  assert.equal(
    await page.evaluate(() => map.controls.screenSpacePanning),
    false,
  );
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(100, 60, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => map.controls.update());
  const mapAt = await page.evaluate(() => map.camera.position.toArray());
  assert.notDeepEqual(
    mapAt,
    [0, 0, 5],
    "MapControls: a drag should move the orbiting camera",
  );

  // --- TransformControls: translate/rotate/scale drags, reset() mid-drag,
  // min/max clamping, and the axis/events a Space viewer depends on. Drags
  // land on the handle's real projected screen position rather than a
  // guessed pixel, since the gizmo is tiny at this zoom. ---
  const tcResult = await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    const mesh = new T.Mesh(
      new T.BoxGeometry(1, 1, 1),
      new T.MeshBasicMaterial(),
    );
    const canvas = document.querySelector("canvas");
    const tc = new T.TransformControls(camera, canvas);
    tc.attach(mesh);
    const events = [];
    for (const t of [
      "mouseDown",
      "mouseUp",
      "objectChange",
      "dragging-changed",
      "change",
    ])
      tc.addEventListener(t, () => events.push(t));
    const rect = canvas.getBoundingClientRect();
    const screenOf = (worldPos) => {
      const p = worldPos.clone().project(camera);
      return {
        x: rect.left + ((p.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - p.y) / 2) * rect.height,
      };
    };
    const fire = (type, x, y) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          clientX: x,
          clientY: y,
          button: 0,
          pointerId: 1,
          bubbles: true,
        }),
      );
    const handle = (mode, test) => {
      tc.setMode(mode);
      tc.helper.updateWorldMatrix(true, true);
      return tc.handles.find(
        (h) => h.name === "X" && h.userData.mode === mode && test(h),
      );
    };

    const translateHandle = handle(
      "translate",
      (h) => h.geometry.type !== "BoxGeometry",
    );
    let p = screenOf(translateHandle.getWorldPosition(new T.Vector3()));
    fire("pointerdown", p.x, p.y);
    const axisDuring = tc.axis;
    fire("pointermove", p.x + 20, p.y);
    fire("pointerup", p.x + 20, p.y);
    const afterTranslate = mesh.position.toArray();
    const axisAfter = tc.axis;

    events.length = 0;
    const scaleHandle = handle(
      "scale",
      (h) => h.geometry.parameters.width === 0.08,
    );
    p = screenOf(scaleHandle.getWorldPosition(new T.Vector3()));
    fire("pointerdown", p.x, p.y);
    fire("pointermove", p.x + 20, p.y);
    fire("pointerup", p.x + 20, p.y);
    const afterScale = mesh.scale.toArray();
    const scaleEvents = events.slice();

    tc.setMode("translate");
    tc.helper.updateWorldMatrix(true, true);
    const translateHandle2 = tc.handles.find(
      (h) =>
        h.name === "X" &&
        h.userData.mode === "translate" &&
        h.geometry.type !== "BoxGeometry",
    );
    p = screenOf(translateHandle2.getWorldPosition(new T.Vector3()));
    const beforeReset = mesh.position.clone().toArray();
    fire("pointerdown", p.x, p.y);
    fire("pointermove", p.x + 30, p.y);
    const duringReset = mesh.position.toArray();
    tc.reset();
    const afterReset = mesh.position.toArray();
    fire("pointerup", p.x + 30, p.y);

    tc.minX = 0;
    tc.maxX = 0.01;
    tc.helper.updateWorldMatrix(true, true);
    const translateHandle3 = tc.handles.find(
      (h) =>
        h.name === "X" &&
        h.userData.mode === "translate" &&
        h.geometry.type !== "BoxGeometry",
    );
    p = screenOf(translateHandle3.getWorldPosition(new T.Vector3()));
    fire("pointerdown", p.x, p.y);
    fire("pointermove", p.x + 50, p.y);
    fire("pointerup", p.x + 50, p.y);
    const clampedX = mesh.position.x;

    tc.detach();
    tc.dispose();
    return {
      axisDuring,
      axisAfter,
      afterTranslate,
      afterScale,
      scaleEvents,
      beforeReset,
      duringReset,
      afterReset,
      clampedX,
    };
  });
  assert.equal(
    tcResult.axisDuring,
    "X",
    "TransformControls.axis during a drag on the X handle",
  );
  assert.equal(
    tcResult.axisAfter,
    null,
    "TransformControls.axis after pointerup",
  );
  assert.ok(
    tcResult.afterTranslate[0] > 0.1,
    "translate drag should move +X: " + tcResult.afterTranslate,
  );
  near(tcResult.afterTranslate[1], 0, 1e-9, "translate drag should not move Y");
  assert.ok(
    tcResult.afterScale[0] > 1.1,
    "scale drag on X should grow scale.x: " + tcResult.afterScale,
  );
  near(
    tcResult.afterScale[1],
    1,
    1e-9,
    "scale drag on X should not touch scale.y",
  );
  assert.deepEqual(
    tcResult.scaleEvents,
    [
      "change",
      "dragging-changed",
      "mouseDown",
      "change",
      "objectChange",
      "mouseUp",
      "dragging-changed",
    ],
    "TransformControls event order: setMode's own change, then a whole drag",
  );
  assert.notDeepEqual(
    tcResult.duringReset,
    tcResult.beforeReset,
    "mid-drag position should have moved",
  );
  assert.deepEqual(
    tcResult.afterReset,
    tcResult.beforeReset,
    "reset() should restore the pre-drag position",
  );
  near(
    tcResult.clampedX,
    0.01,
    1e-9,
    "TransformControls.maxX should clamp the drag",
  );

  console.log("controls2 real pointer/keyboard event checks passed");
} finally {
  await browser?.close();
  server.close();
}
