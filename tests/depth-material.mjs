import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { build } from "../tools/independent.mjs";
import { bundling } from "./mac.mjs";

const outfile = "dist/test/depth-material.js";
await build({
  bundle: true,
  loader: bundling.loader,
  external: ["node:fs"],
  format: "esm",
  entryPoints: ["src/index.js"],
  outfile,
});
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
});
try {
  const page = await browser.newPage();
  await page.route("http://localhost/**", (route) =>
    route.request().url().endsWith(".js")
      ? route.fulfill({ path: outfile, contentType: "text/javascript" })
      : route.fulfill({ body: "<body></body>", contentType: "text/html" }),
  );
  await page.goto("http://localhost/");
  const result = await page.evaluate(async () => {
    const T = await import("/depth.js");
    const r = new T.WebGLRenderer();
    r.setSize(64, 64);
    r.shadowMap.enabled = true;
    const scene = new T.Scene();
    const light = new T.DirectionalLight();
    light.position.set(0, 0, 5);
    light.castShadow = true;
    light.shadow.mapSize.set(64, 64);
    const eye = new T.OrthographicCamera(-5, 5, 5, -5, 0.5, 500);
    eye.position.z = 5;
    const mesh = new T.Mesh(new T.PlaneGeometry(8, 8), new T.MeshBasicMaterial());
    const map = new T.DataTexture(new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]), 2, 1);
    map.needsUpdate = true;
    mesh.castShadow = true;
    mesh.customDepthMaterial = new T.MeshDepthMaterial({
      map, alphaTest: 0.5, side: T.DoubleSide, depthPacking: T.RGBADepthPacking,
    });
    scene.add(light, mesh);
    function sample() {
      r.render(scene, eye);
      const bytes = new Uint8Array(64 * 64 * 4);
      r.readRenderTargetPixels(light.shadow.map, 0, 0, 64, 64, bytes);
      return [1, 16, 48].map((x) => {
        const offset = (32 * 64 + x) * 4;
        return Array.from(bytes.slice(offset, offset + 4));
      });
    }
    const colorTarget = new T.WebGLRenderTarget(64, 64);
    r.setRenderTarget(colorTarget);
    const center = () => {
      const pixel = new Uint8Array(4);
      r.readRenderTargetPixels(colorTarget, 32, 32, 1, 1, pixel);
      return Array.from(pixel.slice(0, 3));
    };
    const masked = sample();
    const visible = center();
    mesh.material.colorWrite = false;
    mesh.material.depthWrite = false;
    const shadowOnly = sample();
    const hidden = center();
    mesh.customDepthMaterial.alphaTest = 0;
    const solid = sample();
    const variants = [T.BasicDepthPacking, T.RGDepthPacking, T.RGBDepthPacking].map((mode) => {
      mesh.customDepthMaterial.depthPacking = mode;
      return sample()[2];
    });
    const mat = new T.MeshStandardMaterial();
    mat.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>",
        "vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(transformed,1.);gl_Position=projectionMatrix*mvPosition;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>",
        "outgoingLight=abs(inverseTransformDirection(normal,viewMatrix));");
    };
    const instances = new T.InstancedMesh(mesh.geometry, mat, 1);
    instances.setMatrixAt(0, new T.Matrix4());
    const target = new T.WebGLRenderTarget(64,64);
    scene.remove(mesh);
    scene.add(instances);
    r.setRenderTarget(target);
    r.render(scene, eye);
    const pixel = new Uint8Array(4);
    r.readRenderTargetPixels(target,32,32,1,1,pixel);
    return { visible, hidden, shadowOnly, masked, solid, variants, pixel:Array.from(pixel) };
  });
  const { masked, solid } = result;
  assert.deepEqual(result.visible, [255, 255, 255]);
  assert.deepEqual(result.hidden, [0, 0, 0]);
  assert.deepEqual(result.shadowOnly, masked);
  assert.deepEqual(result.pixel, [0, 0, 255, 255]);
  assert.deepEqual(masked[0], masked[1]);
  assert.notDeepEqual(masked[0], masked[2]);
  // Orthographic depth at z = 5 with near = 0.5 and far = 500.
  const depth = masked[2].reduce((sum, byte, i) => sum + byte / 256 ** (i + 1), 0);
  assert.ok(Math.abs(depth - 4.5 / 499.5) < 1e-5);
  assert.deepEqual(solid[1], masked[2]);
  assert.deepEqual(solid[2], masked[2]);
  const [basic, rg, rgb] = result.variants;
  assert.deepEqual(basic, [253, 253, 253, 255]);
  assert.deepEqual(rg, [2, 78, 0, 255]);
  assert.deepEqual(rgb, [2, 78, 106, 255]);
  console.log("Depth material cutout passed", result);
} finally {
  await browser.close();
}
