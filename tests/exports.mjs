import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { build } from "../tools/independent.mjs";
import { serve } from "../tools/serve.mjs";
import * as T from "../src/metal.js";

const audit = JSON.parse(readFileSync("dist/space/audit.json"));
assert.deepEqual(audit.missingExports, []);
const symbols = Object.keys(audit.symbols);
for (const k of symbols) assert.notEqual(T[k], undefined, k);
const v = (...args) => new T.Vector3(...args);
const box = new T.Box3().setFromPoints([v(-1, -1, -1), v(1, 1, 1)]);
const ray = new T.Ray(v(0, 0, 5), v(0, 0, -1));
assert.equal(ray.intersectBox(box, v()).z, 1);
assert.equal(ray.intersectSphere(new T.Sphere(v(), 2), v()).z, 2);
assert.equal(ray.intersectPlane(new T.Plane(v(0, 0, 1), -3), v()).z, 3);
const tri = new T.Triangle(v(), v(1, 0, 0), v(0, 1, 0));
assert.equal(tri.closestPointToPoint(v(0.1, 0.2, 3), v()).z, 0);
const obj = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial());
const camera = new T.PerspectiveCamera();
camera.position.z = 4;
const pick = new T.Raycaster();
pick.setFromCamera({ x: 0, y: 0 }, camera);
assert.equal(pick.intersectObject(obj)[0].distance, 3.5);
obj.position.x = 3;
assert.equal(new T.Box3().setFromObject(obj).min.x, 2.5);
assert.equal(new T.EdgesGeometry(obj.geometry).attributes.position.count, 24);
for (const [type, n] of [
  ["Icosahedron", 20],
  ["Tetrahedron", 4],
  ["Dodecahedron", 36],
]) {
  const g = new T[type + "Geometry"](2, 1);
  assert.equal(g.attributes.position.count, n * 12);
  g.computeBoundingSphere();
  assert.ok(Math.abs(g.boundingSphere.radius - 2) < 1e-5);
}
const shape = new T.Shape([
  new T.Vector2(0, 0),
  new T.Vector2(3, 0),
  new T.Vector2(3, 3),
  new T.Vector2(0, 3),
]);
shape.holes.push(
  new T.Path([
    new T.Vector2(1, 1),
    new T.Vector2(2, 1),
    new T.Vector2(2, 2),
    new T.Vector2(1, 2),
  ]),
);
assert.equal(new T.ShapeGeometry(shape).index.count, 24);
const path = new T.CatmullRomCurve3([v(), v(0, 1, 1), v(1, 2, 1)]);
const tube = new T.TubeGeometry(path, 16, 0.2, 8);
assert.equal(tube.index.count, 16 * 8 * 6);
assert.ok(tube.attributes.position.array.every(Number.isFinite));
assert.equal(new T.EllipseCurve().getPoints(10).length, 11);
const buffer = new T.InterleavedBuffer(Float32Array.of(1, 2, 3, 4, 5, 6), 3);
const a = new T.InterleavedBufferAttribute(buffer, 2, 1);
assert.equal(a.getX(1), 5);
a.needsUpdate = true;
assert.equal(buffer.version, 1);
const target = new T.WebGLRenderTarget(1, 1, {
  depthTexture: new T.DepthTexture(1, 1),
});
target.setSize(16, 32);
assert.equal(target.depthTexture.image.height, 32);
const probe = new T.PMREMGenerator(null).fromEquirectangular(
  new T.DataTexture(new Uint8Array(32).fill(255), 4, 2),
);
assert.deepEqual(
  probe.texture.mipmaps.map((m) => m.width),
  [4, 2, 1],
);
assert.ok(probe.texture.mipmaps.every((m) => m.data.every((v) => v === 255)));
const timer = new T.Timer();
timer.update(500).update(700);
assert.equal(timer.getDelta(), 0.2);
const batch = new T.BatchedMesh(1, 30, 40, obj.material);
const id = batch.addInstance(batch.addGeometry(obj.geometry));
batch.setMatrixAt(id, obj.matrixWorld);
batch.computeBoundingBox();
assert.equal(batch.boundingBox.min.x, 2.5);
const root = new T.Group();
obj.name = "gear";
root.add(obj);
const clip = new T.AnimationClip("deploy", -1, [
  { name: "gear.position", times: [0, 1], values: [0, 0, 0, 4, 0, 0] },
]);
await build({
  entryPoints: ["../space/src/animation/runtime.js"],
  bundle: true,
  alias: { three: resolve("src/metal.js") },
  format: "esm",
  outfile: "dist/space/runtime-test.mjs",
});
const { createAuthoredAnimationRuntime } = await import(
  "../dist/space/runtime-test.mjs"
);
const player = createAuthoredAnimationRuntime({ root, clips: [clip] });
player.play("deploy", { mode: "toggle" });
player.update(0.25);
assert.equal(obj.position.x, 1);
player.play("deploy", { mode: "toggle" });
player.update(0.25);
assert.equal(obj.position.x, 0);
player.reset();
assert.equal(obj.position.x, 3);
player.dispose();

const sceneFile = resolve("tests/exports-scene.js");
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const page = await browser.newPage();
  await page.route("**/exports-scene.js", (route) =>
    route.fulfill({ contentType: "text/javascript", path: sceneFile }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  await page.waitForFunction(
    () => globalThis.demo?.renderer.info.render.frame > 0,
  );
  const pixels = await page.evaluate(async (keys) => {
    const T = await import("/3cpp.js");
    for (const k of keys)
      if (T[k] === undefined) throw Error("Missing browser export " + k);
    const { renderer } = demo;
    renderer.setAnimationLoop(null);
    const { exercise } = await import("/exports-scene.js");
    const gl = renderer.getContext(),
      colors = {};
    exercise(renderer, (name) => {
      const data = new Uint8Array(4);
      gl.readPixels(480, 320, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
      if (gl.getError()) throw Error("WebGL error");
      colors[name] = Array.from(data);
    });
    return colors;
  }, symbols);
  assert.deepEqual(pixels.custom, [51, 204, 102, 255]);
  assert.equal(pixels.unlit[0], 0);
  assert.ok(pixels.red[0] > 150 && pixels.red[1] === 0);
  assert.ok(pixels.green[1] > 150);
  assert.equal(pixels.blue[2], 255);
  assert.deepEqual(pixels.instances, [0, 255, 255, 255]);
  assert.deepEqual(pixels.restored, pixels.red);
  assert.deepEqual(pixels.sprite, [255, 0, 255, 255]);
  if (process.platform === "darwin" && !process.env.WEB_ONLY) {
    const dir = ".local/export-probe";
    mkdirSync(dir, { recursive: true });
    for (const filename of ["3cpp", "host.js"])
      copyFileSync("dist/" + filename, dir + "/" + filename);
    await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
     import {exercise} from './tests/exports-scene.js';
     import {WebGLRenderer} from 'three';
     const renderer=new WebGLRenderer();
     renderer.setSize(16,16);
     renderer.setAnimationLoop(()=>{
        exercise(renderer,name=>name===globalThis.pose);
     });
   `,
      },
      alias: { three: resolve("src/metal.js") },
      bundle: true,
      format: "iife",
      outfile: dir + "/scene.js",
    });
    // Capture each named pose as the final Metal target in a fresh offscreen host.
    for (const [name, expected] of Object.entries(pixels)) {
      const host = readFileSync("dist/host.js", "utf8");
      const file = dir + "/" + name + ".ppm";
      writeFileSync(
        dir + "/host.js",
        host + "\nglobalThis.pose=" + JSON.stringify(name) + ";",
      );
      execFileSync(dir + "/3cpp", ["--test", file]);
      const data = readFileSync(file);
      const start = Buffer.byteLength("P6\n16 16\n255\n") + 3 * (16 * 8 + 8);
      for (let i = 0; i < 3; i++)
        assert.ok(
          Math.abs(data[start + i] - expected[i]) <= 2,
          "Metal " +
            name +
            " channel " +
            i +
            " got " +
            data[start + i] +
            " expected " +
            expected[i],
        );
    }
  }
  console.log(
    symbols.length,
    "Space exports on both entry points, spatial, geometry, animation and WebGL checks passed",
  );
} finally {
  await browser?.close();
  server.close();
}
