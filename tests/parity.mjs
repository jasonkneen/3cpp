import { serve } from "../tools/serve.mjs";
import { chromium } from "playwright-core";

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";
const server = serve();
await once(server, "listening");
let browser;
function compare(a, b, label) {
  assert.equal(a.length, b.length);
  let error = 0,
    large = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = Math.abs(a[i] - b[i]);
    error += diff;
    if (diff > 12) large++;
  }
  const mean = error / a.length;
  console.log(
    label,
    "mean absolute RGB error",
    mean.toFixed(4),
    "of 255, channels differing by >12",
    ((100 * large) / a.length).toFixed(2) + "%",
  );
  return mean;
}
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  async function render() {
    const page = await browser.newPage({
      viewport: { width: 960, height: 640 },
    });
    const errors = [];
    const requests = [];
    page.on("request", (request) =>
      requests.push(new URL(request.url()).pathname),
    );
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(
      "http://127.0.0.1:" +
        server.address().port +
        "/scene.html",
    );
    await page.waitForFunction(
      () => globalThis.demo?.renderer.info.render.frame >= 2,
      null,
      { timeout: 10000 },
    );
    async function capture() {
      return page.evaluate(() => {
        const { renderer, draw } = demo;
        renderer.setAnimationLoop(null);
        draw(0);
        const gl = renderer.getContext(),
          a = new Uint8Array(960 * 640 * 4);
        gl.readPixels(0, 0, 960, 640, gl.RGBA, gl.UNSIGNED_BYTE, a);
        if (gl.getError()) throw Error("WebGL error");
        let s = "";
        for (let y = 639; y >= 0; y--)
          for (let x = 0; x < 960; x++) {
            const i = (y * 960 + x) * 4;
            s += String.fromCharCode(a[i], a[i + 1], a[i + 2]);
          }
        return { encoded: btoa(s), stats: renderer.info.render };
      });
    }
    const { encoded, stats } = await capture();
    console.log(
      "3cpp",
      stats.calls,
      "draws",
      stats.triangles,
      "triangles",
    );
    assert.equal(stats.calls, 8);
    assert.equal(stats.triangles, 34464);
    const rgb = Buffer.from(encoded, "base64");
    assert.ok(rgb.filter((x) => x > 140).length > 60000);
    {
      assert.ok(
        await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .some((r) => r.name.endsWith("engine.wasm")),
        ),
      );
      await page.evaluate(async () => {
        const T = await import("three");
        const r = new T.WebGLRenderer({
          canvas: document.createElement("canvas"),
        });
        r.setSize(16, 16);
        const scene = new T.Scene(),
          camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
        camera.position.z = 2;
        const tex = new T.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
        tex.needsUpdate = true;
        const g = new T.PlaneGeometry(2, 2);
        scene.add(new T.Mesh(g, new T.MeshBasicMaterial({ map: tex })));
        function check(expected) {
          r.render(scene, camera);
          const gl = r.getContext(),
            a = new Uint8Array(4);
          gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a);
          if (a[expected] !== 255 || a[1 - expected] !== 0)
            throw Error("Texture mismatch " + a);
        }
        check(0);
        tex.image.data.set([0, 255, 0, 255]);
        tex.needsUpdate = true;
        check(1);
        g.dispose();
        tex.dispose();
        if (r.info.memory.geometries || r.info.memory.textures)
          throw Error("Resource leak");
        r.dispose();
        demo.draw(500);
      });
    }
    {
      assert.ok(requests.some((p) => p.endsWith("/3cpp.js")));
      assert.ok(
        !requests.some((p) => /\/three[^/]*\.js$/.test(p)),
        requests.join(", "),
      );
    }
    assert.deepEqual(errors, []);
    await page.close();
    return rgb;
  }
  const web = await render();
  if (process.platform === "darwin" && !process.env.WEB_ONLY) {
    execFileSync("dist/3cpp", ["--test", "dist/frame.ppm"], {
      stdio: "inherit",
    });
    const ppm = readFileSync("dist/frame.ppm");
    const header = Buffer.from("P6\n960 640\n255\n");
    assert.ok(ppm.subarray(0, header.length).equals(header));
    assert.ok(compare(web, ppm.subarray(header.length), "WebGL vs Metal") < 1);
  }
} finally {
  await browser?.close();
  server.close();
}
