import assert from "node:assert/strict";
import { createTreeGen } from "../src/treegen.js";
import { build } from "esbuild";
import { chromium } from "playwright-core";
const t = await createTreeGen(),
  settings = { seed: 7, resolution: 128 };
assert.equal(t.species.length, 1837);
assert.throws(() => t.grow("missing species"));
assert.throws(() => t.grow("Silver Birch", { invalidNumber: 10 }));
const tree = t.grow("Silver Birch", settings);
assert.equal(tree.children.length, 2);
assert.equal(tree.children[1].material.map.mipmaps.length, 8);
assert.equal(
  tree.children.reduce((n, m) => n + m.geometry.index.count / 3, 0),
  154128,
);
for (const name of ["Granite Boulder", "Common Poppy", "Silver Birch"]) {
  const group = t.grow(name, settings);
  for (const mesh of group.children) {
    const geo = mesh.geometry;
    assert(geo.index.count > 0 && geo.index.count % 3 === 0);
    assert(geo.index.array.every((x) => x < geo.attributes.position.count));
    for (const a of Object.values(geo.attributes))
      assert(a.array.every(Number.isFinite));
  }
  if (name === tree.name)
    assert.deepEqual(
      group.children[0].geometry.attributes.position.array,
      tree.children[0].geometry.attributes.position.array,
    );
}
const { outputFiles } = await build({
  stdin: {
    contents: `import * as N from './src/index.js';import {createTreeGen} from './src/treegen.js';
const gen=await createTreeGen(),scene=new N.Scene(),cam=new N.PerspectiveCamera(45,1,.1,100);
const r=new N.WebGLRenderer({preserveDrawingBuffer:true});r.setSize(384,384);
cam.position.set(0,6,26);scene.add(new N.AmbientLight(0xffffff,2));
const gl=r.getContext(),pixels=new Uint8Array(384*384*4);
const counts=[];
for(const name of ["Silver Birch","Granite Boulder","Common Poppy"]){
const plant=gen.grow(name,{seed:7,resolution:128});
scene.add(plant);const bounds=new N.Box3().setFromObject(plant);const c=bounds.getCenter(new N.Vector3());cam.position.copy(c);cam.position.z+=bounds.getSize(new N.Vector3()).length()*1.25;
r.render(scene,cam);gl.readPixels(0,0,384,384,gl.RGBA,gl.UNSIGNED_BYTE,pixels);counts.push([name,pixels.filter((v,i)=>i%4===1&&v>0).length,gl.getError()]);scene.remove(plant)}
window.results=counts;`,
    resolveDir: process.cwd(),
  },
  loader: {
    ".glsl": "text",
    ".vert": "text",
    ".frag": "text",
    ".png": "dataurl",
  },
  write: false,
  bundle: true,
  format: "esm",
  external: ["node:fs", "node:module"],
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error(e.message));
  await page.route("**/*", (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/")
      return r.fulfill({
        contentType: "text/html",
        body: '<script type="module" src="/test.js"></script>',
      });
    if (path === "/test.js")
      return r.fulfill({
        contentType: "text/javascript",
        body: outputFiles[0].text,
      });
    if (["/treegen.wasm", "/engine.wasm"].includes(path))
      return r.fulfill({
        contentType: "application/wasm",
        path: "dist" + path,
      });
    return r.abort();
  });
  await page.goto("http://localhost/");
  await page.waitForFunction(() => window.results, null, { timeout: 10000 });
  const result = await page.evaluate(() => window.results);
  console.log(result);
  for (const [, pixels, error] of result) {
    assert.equal(error, 0);
    assert(pixels > 100);
  }
} finally {
  await browser.close();
}
