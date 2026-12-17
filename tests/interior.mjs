import { chromium } from "playwright-core";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

const path = resolve("../space/public/models/interior_kit.glb");
const file = readFileSync(path);
const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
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
  const result = await p.evaluate(async () => {
    const { GLTFLoader, DRACOLoader } = await import("/3cpp.js");
    const model = await new GLTFLoader()
      .setDRACOLoader(new DRACOLoader())
      .loadAsync("/kit.glb");
    const data = [];
    model.scene.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      for (const x of g.index.array)
        if (x >= g.attributes.position.count) throw Error("bad index");
      for (const attr of Object.values(g.attributes))
        if (!attr.array.every(Number.isFinite)) throw Error("nonfinite vertex");
      data.push([g.attributes.position.count, g.index.count]);
    });
    return data;
  });
  const expected = json.nodes
    .filter((n) => n.mesh != null)
    .flatMap((n) =>
      json.meshes[n.mesh].primitives.map((p) => [
        json.accessors[p.attributes.POSITION].count,
        json.accessors[p.indices].count,
      ]),
    );
  assert.deepEqual(result.sort(), expected.sort());
  assert.deepEqual(errors, []);
  console.log(
    "Space interior kit",
    result.length,
    "primitives",
    result.reduce((a, b) => a + b[1], 0) / 3,
    "triangles",
  );
} finally {
  await browser?.close();
  server.close();
}
