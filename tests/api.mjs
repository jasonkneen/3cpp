// Checks the math, geometry, picking and animation API without a browser, then
// draws tests/api-scene.js on WebGL and Metal and compares the colours.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { build } from "../tools/independent.mjs";
import { serve } from "../tools/serve.mjs";
import { engine } from "./engine.mjs";
import { wrong } from "./maths-cases.js";

// Node cannot import the shader files that src/ pulls in, so bundle first.
const out = "dist/test/";
const text = {
  ".vert": "text",
  ".frag": "text",
  ".glsl": "text",
  ".png": "dataurl",
};
await build({
  entryPoints: ["src/metal.js"],
  bundle: true,
  loader: text,
  format: "esm",
  outfile: out + "metal.mjs",
});
// Node has no Metal, so the browser's engine stands in for it here.
globalThis.__metal = { maths: engine };
const T = await import("../" + out + "metal.mjs");
assert.deepEqual(wrong(T), []);
const v = (...args) => new T.Vector3(...args);

const box = new T.Box3().setFromPoints([v(-1, -1, -1), v(1, 1, 1)]);
const ray = new T.Ray(v(0, 0, 5), v(0, 0, -1));
assert.equal(ray.intersectBox(box, v()).z, 1);
assert.equal(ray.intersectSphere(new T.Sphere(v(), 2), v()).z, 2);
assert.equal(ray.intersectPlane(new T.Plane(v(0, 0, 1), -3), v()).z, 3);
const corner = new T.Triangle(v(), v(1, 0, 0), v(0, 1, 0));
assert.equal(corner.closestPointToPoint(v(0.1, 0.2, 3), v()).z, 0);

const cube = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial());
const camera = new T.PerspectiveCamera();
camera.position.z = 4;
const pick = new T.Raycaster();
pick.setFromCamera({ x: 0, y: 0 }, camera);
assert.equal(pick.intersectObject(cube)[0].distance, 3.5);
cube.position.x = 3;
assert.equal(new T.Box3().setFromObject(cube).min.x, 2.5);
assert.equal(pick.intersectObject(cube).length, 0);

assert.equal(new T.EdgesGeometry(cube.geometry).attributes.position.count, 24);
for (const [type, faces] of [
  ["Icosahedron", 20],
  ["Tetrahedron", 4],
  ["Dodecahedron", 36],
]) {
  // One subdivision splits each edge in two, so a face becomes four.
  const g = new T[type + "Geometry"](2, 1);
  assert.equal(g.attributes.position.count, faces * 4 * 3, type);
  g.computeBoundingSphere();
  assert.ok(Math.abs(g.boundingSphere.radius - 2) < 1e-5, type);
}
// Area is independent of how the outline is triangulated: 3 x 3 less a hole.
const square = (a, b) =>
  [
    [a, a],
    [b, a],
    [b, b],
    [a, b],
  ].map((p) => new T.Vector2(...p));
const shape = new T.Shape(square(0, 3));
shape.holes.push(new T.Path(square(1, 2)));
const flat = new T.ShapeGeometry(shape),
  p = flat.attributes.position;
let area = 0;
for (let i = 0; i < flat.index.count; i += 3) {
  const [a, b, c] = [0, 1, 2].map((k) => {
    const j = flat.index.getX(i + k);
    return v(p.getX(j), p.getY(j), 0);
  });
  area += b.sub(a).cross(c.sub(a)).z / 2;
}
assert.ok(Math.abs(area - 8) < 1e-5, "shape area " + area);
const tube = new T.TubeGeometry(
  new T.CatmullRomCurve3([v(), v(0, 1, 1), v(1, 2, 1)]),
  16,
  0.2,
  8,
);
assert.equal(tube.index.count, 16 * 8 * 6);
assert.ok(tube.attributes.position.array.every(Number.isFinite));

const buffer = new T.InterleavedBuffer(Float32Array.of(1, 2, 3, 4, 5, 6), 3);
const view = new T.InterleavedBufferAttribute(buffer, 2, 1);
assert.equal(view.getX(1), 5);
view.needsUpdate = true;
assert.equal(buffer.version, 1);
const batch = new T.BatchedMesh(1, 30, 40, cube.material);
cube.updateMatrixWorld();
batch.setMatrixAt(
  batch.addInstance(batch.addGeometry(cube.geometry)),
  cube.matrixWorld,
);
batch.computeBoundingBox();
assert.equal(batch.boundingBox.min.x, 2.5);

const root = new T.Group();
cube.name = "gear";
root.add(cube);
const clip = new T.AnimationClip("deploy", -1, [
  { name: "gear.position", times: [0, 1], values: [0, 0, 0, 4, 0, 0] },
]);
assert.equal(clip.duration, 1);
const mixer = new T.AnimationMixer(root),
  action = mixer.clipAction(clip);
let finished = 0;
mixer.addEventListener("finished", () => finished++);
action.play();
mixer.update(0.25);
assert.equal(cube.position.x, 1);
mixer.update(1);
assert.equal(cube.position.x, 1, "a repeating action wraps");
action.setEffectiveTimeScale(-1);
mixer.update(0.125);
assert.equal(cube.position.x, 0.5, "a negative time scale plays backwards");
action.stop();
assert.equal(cube.position.x, 3, "stopping restores the rest pose");
action.setEffectiveTimeScale(1).setLoop(T.LoopOnce, 1).clampWhenFinished = true;
action.play();
mixer.update(5);
assert.equal(cube.position.x, 4);
mixer.update(1);
assert.equal(cube.position.x, 4);
assert.equal(finished, 1);

// Public names only the browser build has. Dropping one breaks its users.
const browserOnly = `BokehPass CubeCamera DRACOLoader DataUtils
EffectComposer FXAAShader FullScreenQuad GLTFLoader LineMaterial LineSegments2
LineSegmentsGeometry OrbitControls OutputPass RenderPass RoomEnvironment
SMAAPass ShaderPass TSL TransformControls UniformsUtils
UnrealBloomPass WebGPURenderer mergeVertices`.split(/\s+/);

const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const page = await browser.newPage();
  await page.route("**/api-scene.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      path: resolve("tests/api-scene.js"),
    }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port + "/scene.html");
  await page.waitForFunction(
    () => globalThis.demo?.renderer.info.render.frame > 0,
  );
  const { pixels, missing } = await page.evaluate(
    async (names) => {
      const T = await import("/3cpp.js");
      const { renderer } = demo;
      renderer.setAnimationLoop(null);
      const { exercise } = await import("/api-scene.js");
      const gl = renderer.getContext(),
        pixels = {};
      exercise(renderer, (name) => {
        const data = new Uint8Array(4);
        gl.readPixels(480, 320, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (gl.getError()) throw Error("WebGL error");
        pixels[name] = Array.from(data);
      });
      return { pixels, missing: names.filter((k) => T[k] === undefined) };
    },
    [...Object.keys(T), ...browserOnly],
  );
  assert.deepEqual(pixels.custom, [51, 204, 102, 255]);
  assert.equal(pixels.unlit[0], 0);
  assert.ok(pixels.red[0] > 150 && pixels.red[1] === 0);
  assert.ok(pixels.green[1] > 150);
  assert.equal(pixels.blue[2], 255);
  assert.deepEqual(pixels.instances, [0, 255, 255, 255]);
  assert.deepEqual(pixels.restored, pixels.red);
  assert.deepEqual(pixels.sprite, [255, 0, 255, 255]);
  assert.deepEqual(pixels.skinned, [255, 255, 0, 255]);
  if (process.platform === "darwin" && !process.env.WEB_ONLY) {
    const { outputFiles } = await (
      await import("esbuild")
    ).build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `import { exercise } from "./tests/api-scene.js";
import { wrong } from "./tests/maths-cases.js";
import * as T from "three";
import { WebGLRenderer } from "three";
console.log("maths " + JSON.stringify(wrong(T)));
const renderer = new WebGLRenderer();
renderer.setSize(16, 16);
renderer.setAnimationLoop(() => exercise(renderer, (name) => name === globalThis.pose));`,
      },
      alias: { three: resolve("src/metal.js") },
      loader: text,
      bundle: true,
      write: false,
      format: "iife",
    });
    const host = readFileSync("dist/host.js", "utf8");
    // The host reads its scripts from beside the executable, one pose each.
    await Promise.all(
      Object.entries(pixels).map(async ([name, expected]) => {
        const dir = resolve(out, "pose-" + name);
        mkdirSync(dir, { recursive: true });
        copyFileSync("dist/3cpp", dir + "/3cpp");
        writeFileSync(dir + "/scene.js", outputFiles[0].contents);
        writeFileSync(
          dir + "/host.js",
          host + "\nglobalThis.pose=" + JSON.stringify(name) + ";",
        );
        const file = dir + "/frame.ppm";
        const { stderr } = await promisify(execFile)(dir + "/3cpp", [
          "--test",
          file,
        ]);
        assert.match(stderr, /maths \[\]$/m, "Metal " + stderr);
        const at = Buffer.byteLength("P6\n16 16\n255\n") + 3 * (16 * 8 + 8),
          got = [...readFileSync(file).subarray(at, at + 3)];
        assert.ok(
          got.every((c, i) => Math.abs(c - expected[i]) <= 2),
          `Metal ${name}: got ${got}, WebGL drew ${expected}`,
        );
      }),
    );
  }
  assert.deepEqual(missing, [], "names missing from the browser build");
  console.log("API, geometry, animation and WebGL/Metal colour checks passed");
} finally {
  await browser?.close();
  server.close();
}
