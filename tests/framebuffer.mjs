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
    const target = new T.WebGLRenderTarget(64, 64);
    const pixel = (x, y) => {
      const buf = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return Array.from(buf);
    };
    r.setDrawingBufferSize(32, 32, 2);
    r.setRenderTarget(target);
    r.setClearColor(0xff0000);
    r.clear();
    const a = pixel(32, 32);
    r.setRenderTarget(null);
    const scene = new T.Scene(),
      cam = new T.PerspectiveCamera(50, 1, 0.1, 10);
    cam.position.z = 2;
    scene.add(
      new T.Mesh(
        new T.PlaneGeometry(2, 2),
        new T.MeshBasicMaterial({ map: target.texture }),
      ),
    );
    r.setClearColor(0x0000ff);
    r.clear();
    r.setScissor(0, 0, 16, 32);
    r.setScissorTest(true);
    r.setViewport(0, 0, 32, 32);
    await r.compileAsync(scene, cam);
    r.render(scene, cam);
    const b = pixel(16, 32),
      c = pixel(48, 32);
    target.setSize(12, 12);
    r.setRenderTarget(target);
    r.setClearColor(0x00ff00);
    r.clear();
    r.clearDepth();
    const d = pixel(4, 4);
    target.dispose();
    r.resetState();
    r.dispose();
    return [a, b, c, d, gl.getError()];
  });
  assert.deepEqual(results, [
    [255, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 255, 255],
    [0, 255, 0, 255],
    0,
  ]);
} finally {
  await browser?.close();
  server.close();
}
