// Checks SkeletonUtils.clone the way a ported project (muonline-bmd-viewer)
// actually reaches it: `three/addons/utils/SkeletonUtils.js`, as both a
// namespace import and a named import, in a real browser page - not just
// the underlying src/skeleton.js clone() function directly (tests/gltf.mjs
// already covers that as a Node-side unit check). Loads a real skinned GLB,
// clones it, animates the original and the clone with different clip times,
// and checks neither one's skinned vertex positions follow the other's.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";
import { generate } from "../tools/port-addons.mjs";
import { glb } from "./glb.mjs";
import { Matrix4 } from "../src/core.js";

// Regenerate dist/addons here rather than assume `npm run build:port` already
// ran - this test is the only one that needs it, so don't make every other
// test's plain `npm run build` depend on it too.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
generate(root);

const float = { componentType: 5126 };
// Same two-joint skin + bend animation fixture as tests/gltf.mjs.
const file = glb(
  {
    accessors: [
      { bufferView: 0, type: "VEC3", count: 3, ...float },
      { bufferView: 1, type: "VEC4", count: 3, componentType: 5121 },
      { bufferView: 2, type: "VEC4", count: 3, ...float },
      { bufferView: 3, type: "MAT4", count: 2, ...float },
      { bufferView: 4, type: "SCALAR", count: 2, ...float },
      { bufferView: 5, type: "VEC4", count: 2, ...float },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] },
    ],
    skins: [{ joints: [1, 2], inverseBindMatrices: 3 }],
    nodes: [
      { name: "body", mesh: 0, skin: 0 },
      { name: "hip", children: [2] },
      { name: "knee", translation: [0, 1, 0] },
    ],
    scenes: [{ nodes: [0, 1] }],
    animations: [
      {
        name: "bend",
        samplers: [{ input: 4, output: 5 }],
        channels: [{ sampler: 0, target: { node: 2, path: "rotation" } }],
      },
    ],
  },
  [
    { data: new Float32Array([0, 2, 0, 0, 0, 0, 0, 2, 0]) },
    { data: new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]) },
    { data: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0]) },
    {
      data: new Float32Array([
        ...new Matrix4().elements,
        ...new Matrix4().makeTranslation(0, -1, 0).elements,
      ]),
    },
    { data: new Float32Array([0, 1]) },
    { data: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0]) },
  ],
);
const base64 = Buffer.from(file).toString("base64");
// The generated shim re-exports clone from the real bundle (see
// tools/port-addons.mjs) - served inline here rather than widening
// tools/serve.mjs's strict allowlist just for this one test.
const shimSource = readFileSync(join(root, "dist/addons/utils/SkeletonUtils.js"), "utf8");

const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  const page = await browser.newPage();
  await page.route("**/probe", (route) =>
    route.fulfill({ contentType: "text/html", body: "<body></body>" }),
  );
  await page.route("**/addons/utils/SkeletonUtils.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: shimSource }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port + "/probe");

  const result = await page.evaluate(async ({ base64 }) => {
    const namespaceImport = await import("/addons/utils/SkeletonUtils.js");
    const { clone } = await import("/addons/utils/SkeletonUtils.js"); // named import form
    if (namespaceImport.clone !== clone)
      throw new Error("namespace and named import must resolve to the same function");

    const T = await import("/3cpp.js");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const { scene, animations } = await new T.GLTFLoader().parseAsync(bytes.buffer);
    const copy = namespaceImport.clone(scene);

    const bodyOf = (root) => root.getObjectByName("body");
    const sharesBones = bodyOf(copy).skeleton.bones.some(
      (b, i) => b === bodyOf(scene).skeleton.bones[i],
    );

    function vertex(root, i) {
      root.updateMatrixWorld(true);
      const mesh = bodyOf(root),
        { position, skinIndex, skinWeight } = mesh.geometry.attributes,
        palette = mesh.palette(),
        out = new T.Vector3();
      for (let k = 0; k < 4; k++)
        out.addScaledVector(
          new T.Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(
            new T.Matrix4().fromArray(palette, 16 * skinIndex.getComponent(i, k)),
          ),
          skinWeight.getComponent(i, k),
        );
      return out.toArray();
    }

    // Animate ONLY the clone, to a different time than the source ever
    // sees, and check the source's own vertices never follow it - then the
    // reverse, animating only the source, checking the clone never follows.
    const cloneMixer = new T.AnimationMixer(copy);
    cloneMixer.clipAction(animations[0]).play();
    cloneMixer.setTime(0.5);
    const cloneBent = vertex(copy, 0);
    const sourceStill = vertex(scene, 0);

    const sourceMixer = new T.AnimationMixer(scene);
    sourceMixer.clipAction(animations[0]).play();
    sourceMixer.setTime(0.25);
    const sourceMoved = vertex(scene, 0);
    const cloneUnaffected = vertex(copy, 0);

    return { sharesBones, cloneBent, sourceStill, sourceMoved, cloneUnaffected };
  }, { base64 });

  assert.equal(result.sharesBones, false, "cloned skeleton must not share bones with the source");
  // Bind pose is [0, 2, 0]; a bent joint must actually move.
  assert.notDeepEqual(result.cloneBent, [0, 2, 0], "animating the clone must move the clone");
  assert.deepEqual(result.sourceStill, [0, 2, 0], "animating the clone must not move the source");
  assert.notDeepEqual(result.sourceMoved, [0, 2, 0], "animating the source must move the source");
  assert.deepEqual(result.cloneUnaffected, result.cloneBent, "animating the source must not move the clone");

  console.log("SkeletonUtils.clone via three/addons/utils/SkeletonUtils.js checks passed");
} finally {
  await browser?.close();
  server.close();
}
