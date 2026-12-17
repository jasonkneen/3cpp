import { serve } from "../tools/serve.mjs";
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";
const space = process.argv.includes("--space");
const out = space ? "dist/space" : "dist";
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
function compareRover(a, b, label) {
  const crops = [
    ["glass", 390, 210, 190, 70],
    ["tyres", 265, 368, 270, 125],
    ["panels", 315, 275, 200, 80],
  ];
  for (const [name, x, y, w, h] of crops) {
    function crop(buf) {
      return Buffer.concat(
        Array.from({ length: h }, (_, j) => {
          const start = ((y + j) * 960 + x) * 3;
          return buf.subarray(start, start + 3 * w);
        }),
      );
    }
    assert.ok(compare(crop(a), crop(b), label + " " + name) < 0.6);
  }
}
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  async function render(stock) {
    const page = await browser.newPage({
      viewport: { width: 960, height: 640 },
    });
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    if (stock && !space) {
      const bundle = await build({
        stdin: {
          contents: "export * from 'three-core'",
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "esm",
        write: false,
      });
      await page.route("**/three.js", (r) =>
        r.fulfill({
          contentType: "text/javascript",
          body: bundle.outputFiles[0].text,
        }),
      );
    }
    // Keep suspension and wheel history identical to the first native frame.
    if (space)
      await page.addInitScript(() => {
        const schedule = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (fn) => schedule(() => fn(0));
      });
    await page.goto(
      "http://127.0.0.1:" +
        server.address().port +
        (space ? "/space/" + (stock ? "stock.html" : "") : "/"),
    );
    await page.waitForFunction(
      () => globalThis.demo?.renderer.info.render.frame >= 2,
      null,
      { timeout: 10000 },
    );
    async function capture(pose) {
      return page.evaluate((pose) => {
        const { renderer, draw } = demo;
        renderer.setAnimationLoop(null);
        if (pose) demo.rear(...pose);
        else draw(0);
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
      }, pose);
    }
    const { encoded, stats } = await capture();
    console.log(
      stock ? "Three.js" : "3cpp",
      stats.calls,
      "draws",
      stats.triangles,
      "triangles",
    );
    if (space) assert.ok(stats.calls > 0 && stats.calls <= (stock ? 14 : 85));
    else assert.equal(stats.calls, 8);
    assert.equal(stats.triangles, space ? 15212 : 34464);
    const rgb = Buffer.from(encoded, "base64");
    assert.ok(rgb.filter((x) => x > 140).length > (space ? 15000 : 60000));
    let rear;
    if (space) {
      await page.screenshot({
        path: out + (stock ? "/stock.png" : "/web.png"),
      });
      const lampFrame = async (brake, reverse) =>
        Buffer.from((await capture([brake, reverse])).encoded, "base64");
      const off = await lampFrame(false, false);
      const brake = await lampFrame(true, false);
      rear = await lampFrame(true, true);
      for (const [before, after] of [
        [off, brake],
        [brake, rear],
      ]) {
        let changes = 0;
        for (let i = 0; i < after.length; i++)
          if (after[i] - before[i] > 25) changes++;
        assert.ok(
          changes > 100,
          "Lamp state did not visibly change: " + changes,
        );
      }
      await page.screenshot({
        path: out + (stock ? "/stock-rear.png" : "/web-rear.png"),
      });
      assert.ok(
        await page.evaluate(() => {
          const { rover, draw } = demo;
          const meshes = [];
          rover.group.traverse((o) => {
            if (o.isInstancedMesh) meshes.push(o.instanceMatrix);
          });
          const versions = meshes.map((a) => a.version);
          draw(160);
          return meshes.some((a, i) => a.version > versions[i]);
        }),
        "Rover motion did not update any instance buffers",
      );
    }
    if (!stock) {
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
    assert.deepEqual(errors, []);
    await page.close();
    return { rgb, rear };
  }
  const web = await render(false);
  if (process.platform === "darwin" && !process.env.WEB_ONLY) {
    function metal(rear = false) {
      const file = out + (rear ? "/rear.ppm" : "/frame.ppm");
      execFileSync(
        out + "/3cpp",
        ["--test", file, ...(rear ? ["--rear"] : [])],
        { stdio: "inherit" },
      );
      const ppm = readFileSync(file);
      const header = Buffer.from("P6\n960 640\n255\n");
      assert.ok(ppm.subarray(0, header.length).equals(header));
      return ppm.subarray(header.length);
    }
    const native = metal();
    assert.ok(compare(web.rgb, native, "WebGL vs Metal") < (space ? 0.1 : 1));
    if (space) {
      compareRover(web.rgb, native, "Metal");
      assert.ok(compare(web.rear, metal(true), "Metal rear") < 0.2);
    }
  }
  const stock = await render(true);
  assert.ok(
    compare(web.rgb, stock.rgb, "WebGL vs Three.js") < (space ? 0.1 : 1),
  );
  if (space) {
    compareRover(web.rgb, stock.rgb, "Three.js");
    assert.ok(compare(web.rear, stock.rear, "Three.js rear") < 0.2);
  }
} finally {
  await browser?.close();
  server.close();
}
