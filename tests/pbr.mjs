import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { serve } from "../tools/serve.mjs";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
  );
  const results = await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const r = new T.WebGLRenderer();
    const gl = r.getContext();
    const pixel = (x, y) => {
      const buf = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return Array.from(buf);
    };
    r.setSize(64, 64);
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(90, 1, 0.1, 10);
    camera.position.z = 1;
    const texture = (bytes) =>
      new T.DataTexture(new Uint8Array(bytes), bytes.length / 4, 1);
    const normalMap = texture([128, 128, 255, 255]);
    const orm = texture([255, 200, 0, 255]);
    const source = texture([255, 255, 255, 255]);
    const map = source.clone();
    map.repeat.set(2, 1);
    map.wrapS = T.RepeatWrapping;
    const material = new T.MeshStandardMaterial({
      map,
      normalMap,
      metalnessMap: orm,
      roughnessMap: orm,
      aoMap: orm,
      metalness: 1,
      flatShading: true,
    });
    const light = new T.DirectionalLight(0xffffff, 2);
    light.position.set(0, 0, 2);
    scene.add(
      new T.Mesh(new T.PlaneGeometry(2, 2), material),
      light,
      new T.AmbientLight(0xffffff, 0.5),
    );
    const draw = () => {
      r.render(scene, camera);
      return pixel(40, 32);
    };
    const placeholder = draw();
    source.image = texture([255, 0, 0, 255, 0, 255, 0, 255]).image;
    source.needsUpdate = true;
    const red = draw(),
      green = pixel(56, 32);
    normalMap.image.data.set([255, 128, 128, 255]);
    normalMap.needsUpdate = true;
    const unlit = draw();
    orm.image.data.set([0, 200, 0, 255]);
    orm.needsUpdate = true;
    const occluded = draw();
    normalMap.image.data.set([128, 128, 255, 255]);
    normalMap.needsUpdate = true;
    orm.image.data.set([255, 200, 255, 255]);
    orm.needsUpdate = true;
    const metal = draw();
    orm.image.data.set([255, 20, 255, 255]);
    orm.needsUpdate = true;
    const smooth = draw();
    const error = gl.getError();
    r.dispose();
    return {
      placeholder,
      sourceRepeat: source.repeat.x,
      red,
      green,
      unlit,
      occluded,
      metal,
      smooth,
      error,
    };
  });
  console.log(results);
  const { red, green, unlit, occluded, metal, smooth, error } = results;
  assert.equal(error, 0);
  assert.equal(results.sourceRepeat, 1);
  assert.equal(results.placeholder[0], results.placeholder[1]);
  assert(red[0] > red[1] && green[1] > green[0]);
  assert(red[0] > unlit[0] && unlit[0] > occluded[0]);
  assert.notDeepEqual(metal, red);
  assert.notDeepEqual(metal, smooth);
} finally {
  await browser?.close();
  server.close();
}
