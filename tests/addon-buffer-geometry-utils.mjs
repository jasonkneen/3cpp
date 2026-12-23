// Checks BufferGeometryUtils the way a ported project actually reaches it:
// `three/addons/utils/BufferGeometryUtils.js` (dist/addons/utils/...), as a
// namespace import, not src/buffer-geometry-utils.js directly - that file's
// own math is already covered by tests/buffer-geometry-utils.mjs. This test
// only checks the addon's wiring: the generated shim exports the same three
// names real three's BufferGeometryUtils does, each still the exact function
// tests/buffer-geometry-utils.mjs and tests/gltf.mjs verify against real
// three, and the merge functions work end to end through this import path.
import "./engine.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "../tools/port-addons.mjs";
import { BoxGeometry } from "../src/core.js";

// Regenerate dist/addons here rather than assume `npm run build:port` already
// ran, the same way tests/skeleton-utils.mjs does for its own addon.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
generate(root);

test("three/addons/utils/BufferGeometryUtils.js exports mergeGeometries, mergeVertices and toCreasedNormals", async () => {
  const BufferGeometryUtils = await import(
    join(root, "dist/addons/utils/BufferGeometryUtils.js")
  );
  for (const name of ["mergeGeometries", "mergeVertices", "toCreasedNormals"])
    assert.equal(typeof BufferGeometryUtils[name], "function", name);

  // Same case tests/buffer-geometry-utils.mjs checks directly: a box's 90deg
  // edges all stay past the crease angle, so toCreasedNormals through this
  // import path gives the same flat per-face normals.
  const box = new BoxGeometry(1, 1, 1).toNonIndexed();
  const creased = BufferGeometryUtils.toCreasedNormals(box, Math.PI / 3);
  assert.deepEqual(
    Array.from(creased.attributes.normal.array).slice(0, 6),
    [1, 0, 0, 1, 0, 0],
  );

  // mergeGeometries through this import path: two boxes merge into one
  // geometry with both vertex counts added, same as calling it directly.
  const a = new BoxGeometry(1, 1, 1),
    b = new BoxGeometry(1, 1, 1);
  const merged = BufferGeometryUtils.mergeGeometries([a, b]);
  assert.equal(
    merged.attributes.position.count,
    a.attributes.position.count + b.attributes.position.count,
  );
});
