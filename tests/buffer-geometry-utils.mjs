// Known-answer checks for src/buffer-geometry-utils.js's toCreasedNormals,
// against real three@0.188 (examples/jsm/utils/BufferGeometryUtils.js).
// mergeGeometries/mergeVertices aren't retested here - they're the exact
// same functions tests/gltf.mjs and others already cover, just re-exported
// under this addon's namespace.
import "./engine.mjs";
import assert from "node:assert/strict";
import { BoxGeometry, BufferGeometry, BufferAttribute } from "../src/core.js";
import { toCreasedNormals, mergeGeometries, mergeVertices } from "../src/buffer-geometry-utils.js";

function near(got, want, label) {
  assert.equal(got.length, want.length, label);
  want.forEach((v, i) =>
    assert.ok(Math.abs(got[i] - v) < 1e-4, `${label}: got ${Array.from(got)}, expected ${want}`),
  );
}

assert.equal(typeof mergeGeometries, "function");
assert.equal(typeof mergeVertices, "function");

// A box's 90deg edges are all well past the default 60deg crease, so
// every face keeps its own flat per-face normal - confirmed against real
// three with the exact same toNonIndexed() box.
{
  const box = new BoxGeometry(1, 1, 1).toNonIndexed();
  const r = toCreasedNormals(box, Math.PI / 3);
  near(Array.from(r.attributes.normal.array).slice(0, 18), [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], "box face normals stay flat");
}

// Two triangles folded ~20deg along a shared edge - well inside the
// default crease angle, so the shared edge's two vertices must average
// the adjacent faces' normals; each triangle's own un-shared apex must
// keep its own flat face normal. Expected values read off real three
// (not guessed) for this exact fixture.
{
  const g = new BufferGeometry();
  const pos = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0, 1, 0, 0, 0, 0.9397, -0.342,
  ]);
  g.setAttribute("position", new BufferAttribute(pos, 3));
  const r = toCreasedNormals(g, Math.PI / 3);
  const n = r.attributes.normal.array;
  near([n[0], n[1], n[2]], [0, 0.173638, 0.98481], "shared edge vertex, triangle 1");
  near([n[3], n[4], n[5]], [0, 0.173638, 0.98481], "shared edge vertex, triangle 1 (2nd corner)");
  near([n[6], n[7], n[8]], [0, 0, 1], "un-shared apex of triangle 1 stays flat");
  near([n[9], n[10], n[11]], [0, 0.173638, 0.98481], "shared edge vertex, triangle 2");
  near([n[12], n[13], n[14]], [0, 0.173638, 0.98481], "shared edge vertex, triangle 2 (2nd corner)");
  near([n[15], n[16], n[17]], [0, 0.342, 0.9397], "un-shared apex of triangle 2 stays flat");
}

console.log("BufferGeometryUtils.toCreasedNormals checks passed");
