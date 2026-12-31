// Known-answer tests for the first batch of core-classes gaps (audit's
// Step 1 of the engine/surface plan): EventDispatcher export, raycast
// override detection, pivot, and the remaining plain Object3D fields.
// Values are checked against real three 0.188's own formulas (read from
// $S/compat/node_modules/three/src/core/Object3D.js), not just names.
import "./engine.mjs";
import assert from "node:assert/strict";
import {
  EventDispatcher,
  Object3D,
  Mesh,
  BoxGeometry,
  MeshBasicMaterial,
  Vector3,
  Quaternion,
  Euler,
  Matrix4,
} from "../src/core.js";
import { Raycaster } from "../src/spatial.js";

// EventDispatcher is exported and extendable, and is the same class Object3D
// (and anything else with events) actually uses -- not a lookalike.
const ed = new EventDispatcher();
let got = null;
ed.addEventListener("x", (e) => (got = e));
assert.equal(ed.hasEventListener("x", () => {}), false);
const handler = () => {};
ed.addEventListener("y", handler);
assert.equal(ed.hasEventListener("y", handler), true);
ed.dispatchEvent({ type: "x" });
assert.equal(got?.type, "x");
class MyDispatcher extends EventDispatcher {}
new MyDispatcher().addEventListener("z", () => {}); // must not throw

// Removing multiple children detaches each only once and preserves event order.
{
  const a = new Object3D(), b = new Object3D(), c = new Object3D();
  const parent = new Object3D().add(a,b,c);
  const events = [];
  for (const node of [a,b,c]) node.addEventListener("removed",()=>{
    assert.equal(node.parent,null);
    events.push(node.id);
  });
  parent.addEventListener("childremoved",e=>events.push(-e.child.id));
  assert.equal(parent.remove(c,c,a),parent);
  assert.deepEqual(parent.children,[b]);
  assert.deepEqual(events,[c.id,-c.id,a.id,-a.id]);
}

// setRotationFrom* match Quaternion's own equivalent conversions.
{
  const o = new Object3D();
  o.setRotationFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
  assert(o.quaternion.equals(q), "setRotationFromAxisAngle");
}
{
  const o = new Object3D();
  o.setRotationFromEuler(new Euler(0.3, 0.6, 0.9));
  const q = new Quaternion().setFromEuler(new Euler(0.3, 0.6, 0.9));
  assert(o.quaternion.equals(q), "setRotationFromEuler");
}
{
  const o = new Object3D();
  const m = new Matrix4().makeRotationY(0.7);
  o.setRotationFromMatrix(m);
  const q = new Quaternion().setFromRotationMatrix(m);
  assert(o.quaternion.equals(q), "setRotationFromMatrix");
}
{
  const o = new Object3D();
  const q2 = new Quaternion(0.1, 0.2, 0.3, 0.9).normalize();
  o.setRotationFromQuaternion(q2);
  assert(o.quaternion.equals(q2), "setRotationFromQuaternion");
}

// Plain fields: defaults and statics.
{
  const o = new Object3D();
  assert.equal(o.static, false);
  assert.deepEqual(o.animations, []);
  assert.equal(o.matrixWorldNeedsUpdate, false, "false until updateMatrix() runs, like three");
  o.updateMatrix();
  assert.equal(o.matrixWorldNeedsUpdate, true);
  assert.deepEqual(Object3D.DEFAULT_UP.toArray(), [0, 1, 0]);
  assert.equal(o.up.toArray().join(), [0, 1, 0].join());
  assert.equal(Object3D.DEFAULT_MATRIX_AUTO_UPDATE, true);
  assert.equal(Object3D.DEFAULT_MATRIX_WORLD_AUTO_UPDATE, true);
}

// pivot: matches three's exact updateMatrix() re-centring formula.
{
  const o = new Object3D();
  o.position.set(5, 0, 0);
  o.rotation.set(0, Math.PI / 2, 0);
  o.pivot = new Vector3(1, 0, 0);
  o.updateMatrix();
  // Reproduce three's own formula directly (Object3D.js updateMatrix, r188)
  // against a pivot-free compose, to prove 3cpp's hook does the same thing.
  const m = new Matrix4().compose(o.position, o.quaternion, o.scale);
  const te = m.elements, px = 1, py = 0, pz = 0;
  te[12] += px - te[0] * px - te[4] * py - te[8] * pz;
  te[13] += py - te[1] * px - te[5] * py - te[9] * pz;
  te[14] += pz - te[2] * px - te[6] * py - te[10] * pz;
  assert(o.matrix.equals(m), "pivot updateMatrix formula");
}
{
  // null by default, and toJSON only emits it when set.
  const o = new Object3D();
  assert.equal(o.pivot, null);
  assert.equal("pivot" in o.toJSON().object, false);
  o.pivot = new Vector3(2, 3, 4);
  assert.deepEqual(o.toJSON().object.pivot, [2, 3, 4]);
}

// copy() carries pivot, static, animations and matrixWorldNeedsUpdate.
{
  const src = new Object3D();
  src.pivot = new Vector3(1, 2, 3);
  src.static = true;
  src.animations = ["clip"];
  src.updateMatrix(); // matrixWorldNeedsUpdate -> true
  const dst = new Object3D().copy(src);
  assert.deepEqual(dst.pivot.toArray(), [1, 2, 3]);
  assert.notEqual(dst.pivot, src.pivot, "pivot is cloned, not aliased");
  assert.equal(dst.static, true);
  assert.deepEqual(dst.animations, ["clip"]);
  assert.notEqual(dst.animations, src.animations, "animations is sliced, not aliased");
  assert.equal(dst.matrixWorldNeedsUpdate, true);
}

// raycast: inherited default is shared and falsy-safe, a subclass method is
// not shadowed by it, and an instance override (the "turn picking off" use
// case team-lead called out) takes priority over both.
{
  const g = new BoxGeometry(), mat = new MeshBasicMaterial();
  const r = new Raycaster(new Vector3(0, 0, 5), new Vector3(0, 0, -1));
  // 1. Untouched Mesh: no own/subclass raycast -> falls through to the C++
  //    fast path (o.isMesh), which must still find the box.
  const plain = new Mesh(g, mat);
  assert(r.intersectObject(plain).length > 0, "fast path picks an untouched mesh");
  // 2. Instance override turns picking off, even though isMesh is true.
  const off = new Mesh(g, mat);
  off.raycast = () => {};
  assert.equal(r.intersectObject(off).length, 0, "instance raycast override suppresses picking");
  // 3. A subclass's own raycast() method must be called, not shadowed by
  //    Object3D's shared default sitting higher on the prototype chain.
  let called = false;
  class PickyMesh extends Mesh {
    raycast(raycaster, intersects) {
      called = true;
      intersects.push({ custom: true });
    }
  }
  const picky = new PickyMesh(g, mat);
  const out = r.intersectObject(picky);
  assert.equal(called, true, "subclass raycast method is called, not shadowed");
  assert.equal(out[0]?.custom, true);
  // 4. The common real-world pattern: a subclass's raycast() that calls
  // super.raycast() to get the real mesh hits, then adds to them.
  // Object3D.prototype.raycast is a no-op (matches three), but
  // Mesh.prototype.raycast is the real ray/geometry test, so a Mesh
  // subclass's super.raycast() must actually find the box, not silently
  // do nothing.
  class AugmentedMesh extends Mesh {
    raycast(raycaster, intersects) {
      super.raycast(raycaster, intersects);
      for (const hit of intersects) hit.augmented = true;
    }
  }
  const augmented = new AugmentedMesh(g, mat);
  const out2 = r.intersectObject(augmented);
  assert(out2.length > 0, "super.raycast() from a Mesh subclass finds real hits");
  assert.equal(out2[0].augmented, true);
}

// rotation and quaternion describe one turn. Reading either never changes the
// other, whichever was written, and whether or not rotation was used before.
for (const usedBefore of [false, true]) {
  const h = Math.SQRT1_2;
  const close = (got, want, what) =>
    got.forEach((v, i) =>
      assert(Math.abs(v - want[i]) < 1e-12, `${what} (${usedBefore}): ${got}`),
    );
  const fresh = () => {
    const o = new Object3D();
    if (usedBefore) o.rotation.x;
    return o;
  };
  // A negative and a non-unit quaternion keep their sign and length.
  for (const q of [[0, h, 0, h], [0, -h, 0, -h], [0, 1, 0, 1]]) {
    const o = fresh();
    o.quaternion.set(...q);
    close([o.rotation.x, o.rotation.y, o.rotation.z], [0, Math.PI / 2, 0], "e");
    close(o.quaternion.toArray(), q, "quaternion after reading rotation");
  }
  const parts = fresh();
  parts.quaternion.x = h;
  parts.quaternion.w = h;
  close([parts.rotation.x], [Math.PI / 2], "rotation from quaternion.x=");
  // Writing one angle, or the order, keeps the other angles.
  const one = fresh();
  one.quaternion.set(h, 0, 0, h);
  one.rotation.y = 0.5;
  close([one.rotation.x, one.rotation.y], [Math.PI / 2, 0.5], "one angle");
  const order = fresh();
  order.quaternion.set(h, 0, 0, h);
  order.rotation.order = "YXZ";
  close([order.rotation.x], [Math.PI / 2], "order");
  const copied = fresh();
  copied.quaternion.set(0, h, 0, h);
  close(copied.clone().quaternion.toArray(), [0, h, 0, h], "clone");
}

console.log("object3d-gaps: all checks passed");
