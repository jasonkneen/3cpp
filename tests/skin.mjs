import { chromium } from "playwright-core";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const path = resolve("../space/assets/ships/astronaut.glb");
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/kit.glb", (route) => route.fulfill({ path }));
  await p.route("**/probe", (route) =>
    route.fulfill({ body: "<body></body>", contentType: "text/html" }),
  );
  await p.goto("http://127.0.0.1:" + server.address().port + "/probe");
  const stats = await p.evaluate(async () => {
    const T = await import("/3cpp.js");
    const { scene, animations } = await new T.GLTFLoader().loadAsync(
      "/kit.glb",
    );
    const model = T.clone(scene);
    let skin;
    model.traverse((o) => {
      if (o.isSkinnedMesh) skin = o;
    });
    const original = scene.getObjectByName(skin.name);
    if (!skin.skeleton.bones.every((b, i) => b !== original.skeleton.bones[i]))
      throw Error("Shared skeleton");
    const clip = animations.find((c) => c.name.endsWith("|Walk"));
    const mixer = new T.AnimationMixer(model);
    mixer.clipAction(clip).play();
    const r = new T.WebGLRenderer({ preserveDrawingBuffer: true });
    r.setSize(400, 400);
    document.body.append(r.domElement);
    const gl = r.getContext(),
      camera = new T.PerspectiveCamera(45, 1, 0.01, 100);
    camera.position.set(1.6, 1.55, 4);
    camera.lookAt(0, 1.4, 0);
    const world = new T.Scene();
    world.add(model, new T.AmbientLight(0xffffff, 3));
    function draw(t) {
      mixer.setTime(t);
      r.render(world, camera);
      const data = new Uint8Array(400 * 400 * 4);
      gl.readPixels(0, 0, 400, 400, gl.RGBA, gl.UNSIGNED_BYTE, data);
      if (gl.getError()) throw Error("WebGL error");
      return data;
    }
    const a = draw(0),
      b = draw(clip.duration * 0.27);
    return {
      clips: animations.length,
      bones: skin.skeleton.bones.length,
      changed: a.reduce((n, x, i) => n + (x !== b[i]), 0),
      draws: r.info.render.calls,
    };
  });
  console.log(stats);
  if (process.env.CAPTURE)
    await p.locator("canvas").screenshot({ path: ".local/skin.jpg" });
  assert.deepEqual(errors, []);
  assert.equal(stats.clips, 18);
  assert.equal(stats.bones, 43);
  assert(stats.changed > 1000);
} finally {
  await browser?.close();
  server.close();
}
