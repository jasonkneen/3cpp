// Object3D's transform is a handle onto a C++ record (cpp/nodes3d.hpp): this
// checks the contract that has to hold for any scene script, independent of
// a browser -- direct field mutation, world matrices computed by C++ over a
// whole tree, subclassing and overriding updateWorldMatrix, surviving engine
// memory growth while a handle is held, and freeing a dropped object without
// it ever being disposed.
import "./engine.mjs";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  Object3D,
  Group,
  Mesh,
  BoxGeometry,
  MeshStandardMaterial,
  PerspectiveCamera,
  Vector3,
  Quaternion,
} from "../src/core.js";
import { native } from "../src/native.js";
import { PropertyBinding } from "../src/animation.js";
import { Raycaster } from "../src/spatial.js";
import { onMac } from "./mac.mjs";

// Node::parent's own offset, read independently of core.js's cached copy.
const parentOffset = (() => {
  const p = native.wasm._malloc(18 * 4);
  native.wasm._nodeLayout(p);
  const off = native.heap().u32[p / 4 + 10] / 4;
  native.wasm._free(p);
  return off;
})();

// Plain-looking field mutation at any time.
{
  const o = new Object3D();
  o.position.x = 1;
  o.rotation.y += 0.25;
  assert.notEqual(o.quaternion.y, 0, "rotation.y feeds the quaternion");
  o.matrix.elements[12] = 3;
  assert.equal(
    o.matrix.elements[12],
    3,
    "matrix.elements is writable in place",
  );
  o.visible = false;
  assert.equal(o.visible, false);
  o.visible = true;
}

// C++ computes every world matrix in the tree with one call.
{
  const root = new Group(),
    a = new Object3D(),
    b = new Object3D();
  root.add(a);
  a.add(b);
  a.position.set(1, 2, 3);
  b.position.set(10, 0, 0);
  root.updateMatrixWorld();
  assert.deepEqual(Array.from(a.matrixWorld.elements.slice(12, 15)), [1, 2, 3]);
  assert.deepEqual(
    Array.from(b.matrixWorld.elements.slice(12, 15)),
    [11, 2, 3],
  );
}

// Attaching before the parent exists, then reparenting.
{
  const child = new Object3D();
  const root = new Group();
  root.add(child); // parent already existed here; this is the common case
  const other = new Group();
  other.add(child); // reparent: must detach from root first
  assert.equal(root.children.length, 0);
  assert.equal(other.children[0], child);
  assert.equal(child.parent, other);
}

// Subclassing, and overriding updateWorldMatrix on one object: C++ must
// leave that object (and its subtree) for JavaScript to drive.
{
  class Thing extends Object3D {
    isThing = true;
  }
  const t = new Thing();
  assert.equal(t.isThing, true);

  let hookRuns = 0;
  class Tracker extends Object3D {
    updateWorldMatrix(up, down) {
      hookRuns++;
      super.updateWorldMatrix(up, down);
    }
  }
  const root = new Group(),
    tracker = new Tracker(),
    grandchild = new Object3D();
  root.add(tracker);
  tracker.add(grandchild);
  tracker.position.set(5, 0, 0);
  grandchild.position.set(0, 1, 0);
  root.updateMatrixWorld();
  assert.equal(hookRuns, 1);
  assert.equal(tracker.matrixWorld.elements[12], 5);
  // The hooked object's own subtree still updates once its override runs.
  assert.deepEqual(
    Array.from(grandchild.matrixWorld.elements.slice(12, 15)),
    [5, 1, 0],
  );

  // An instance given its own updateWorldMatrix after construction (the
  // pattern src/transform.js uses on a helper), not just a subclass method.
  const helper = new Group();
  let wrapped = 0;
  const original = helper.updateWorldMatrix.bind(helper);
  helper.updateWorldMatrix = (up, down) => {
    wrapped++;
    original(up, down);
  };
  const scene = new Group();
  scene.add(helper);
  helper.position.set(9, 0, 0);
  scene.updateMatrixWorld();
  assert.equal(wrapped, 1);
  assert.equal(helper.matrixWorld.elements[12], 9);
}

// The same for updateMatrixWorld, which is the one three's own helpers and
// add-ons override. Each runs once a walk, before its own children.
{
  const ran = [];
  class Follower extends Object3D {
    updateMatrixWorld(force) {
      ran.push([this.name, force]);
      this.position.x = 3;
      super.updateMatrixWorld(force);
    }
  }
  const root = new Group(),
    plain = new Group(),
    inner = new Follower(),
    outer = new Follower(),
    leaf = new Object3D();
  // Made before the object that holds it, so the order they were made in
  // can't be what decides.
  inner.name = "inner";
  outer.name = "outer";
  root.add(plain.add(outer.add(new Group().add(inner.add(leaf)))));
  leaf.position.y = 1;
  root.updateMatrixWorld();
  assert.deepEqual(ran, [
    ["outer", true],
    ["inner", true],
  ]);
  assert.deepEqual([...leaf.matrixWorld.elements.slice(12, 15)], [6, 1, 0]);

  // updateWorldMatrix still places them, without running the override.
  ran.length = 0;
  root.position.z = 2;
  root.updateWorldMatrix(false, true);
  assert.deepEqual(ran, []);
  assert.deepEqual([...leaf.matrixWorld.elements.slice(12, 15)], [6, 1, 2]);

  // One assigned after construction, which leaves the object where it is.
  const frozen = new Object3D();
  let calls = 0;
  frozen.updateMatrixWorld = () => calls++;
  frozen.position.x = 8;
  root.add(frozen);
  root.updateMatrixWorld();
  assert.equal(calls, 1);
  assert.equal(frozen.matrixWorld.elements[12], 0);
}

// A handle survives the engine's memory growing out from under it: the
// address stays good, only the view needs refreshing, which native.heap()
// already does.
{
  const early = new Object3D();
  early.position.set(7, 8, 9);
  const buffer = native.wasm.HEAPU8.buffer;
  const many = [];
  for (let i = 0; i < 50000; i++) {
    const o = new Object3D();
    o.position.x = i;
    many.push(o);
  }
  assert.notEqual(native.wasm.HEAPU8.buffer, buffer, "this run actually grew");
  assert.deepEqual(early.position.toArray(), [7, 8, 9]);
  assert.equal(many[30000].position.x, 30000);
}

// Dropped without disposing: the record is freed once nothing holds it, not
// kept forever.
{
  let batch = [];
  for (let i = 0; i < 5000; i++) batch.push(new Object3D());
  const highWaterIds = batch.map((o) => o._id);
  batch = null;
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc");
  for (let i = 0; i < 15; i++) {
    gc();
    await new Promise((r) => setTimeout(r, 30));
  }
  const reused = [];
  for (let i = 0; i < 5000; i++) reused.push(native.wasm._nodeAlloc());
  assert(
    Math.max(...reused) <= Math.max(...highWaterIds),
    "every dropped record came back from the free list instead of growing",
  );
}

// A dropped parent must not leave its (still live) children pointing at
// whatever the freed slot becomes next: finalizers run in no fixed order.
{
  const parent = new Object3D(),
    child = new Object3D();
  parent.add(child);
  const parentId = parent._id,
    parentLink = () => native.heap().u32[child._pu32 + parentOffset];
  assert.equal(parentLink(), parentId);
  native.wasm._nodeFree(parentId); // as if parent's finalizer ran first
  assert.equal(parentLink(), 0, "child's native parent link was cleared");
  const reused = native.wasm._nodeAlloc();
  assert.equal(reused, parentId, "test assumes the slot comes straight back");
  assert.equal(parentLink(), 0, "still clear once the slot is a new node");
}

// id is unique and never reused, unlike the native handle; uuid is a string
// made only when first read.
{
  const a = new Object3D(),
    b = new Object3D();
  assert.notEqual(a.id, b.id);
  assert.equal(typeof a.id, "number");
  assert.equal("_uuid" in a, false, "not made until read");
  const u = a.uuid;
  assert.equal(typeof u, "string");
  assert.equal(a.uuid, u, "stable once read");
  assert.notEqual(u, b.uuid);
}

// getObjectById/ByName/ByProperty/sByProperty walk the tree.
{
  const root = new Group(),
    child = new Object3D(),
    grand = new Object3D();
  grand.name = "target";
  root.add(child);
  child.add(grand);
  assert.equal(root.getObjectById(grand.id), grand);
  assert.equal(root.getObjectByName("target"), grand);
  assert.equal(root.getObjectByProperty("id", child.id), child);
  grand.userData.tag = "x";
  child.userData.tag = "x";
  assert.deepEqual(root.getObjectsByProperty("name", "target"), [grand]);
}

// animation.js binds a track target by uuid when there's no name match --
// this was silently broken before Object3D had a uuid at all.
{
  const root = new Group(),
    bone = new Object3D();
  root.add(bone);
  assert.equal(PropertyBinding.findNode(root, bone.uuid), bone);
  assert.equal(PropertyBinding.findNode(root, root.uuid), root);
}

// toJSON round-trips the shape ObjectLoader expects: one metadata root,
// geometries/materials deduplicated by uuid, children nested by reference.
{
  const material = new MeshStandardMaterial({ color: 0xff0000 });
  const mesh = new Mesh(new BoxGeometry(), material);
  const group = new Group();
  group.add(mesh);
  const json = group.toJSON();
  assert.equal(json.metadata.type, "Object");
  assert.equal(json.object.children.length, 1);
  assert.equal(json.object.children[0].material, material.uuid);
  assert.equal(json.materials.length, 1);
  assert.equal(json.materials[0].color, 0xff0000);
  assert.equal(json.object.children[0].geometry, mesh.geometry.uuid);
}

// A camera nested under a group still gets matrixWorldInverse refreshed
// when the group (not the camera) is the one asked to update.
{
  const group = new Group(),
    camera = new PerspectiveCamera();
  group.add(camera);
  camera.position.set(1, 2, 3);
  group.updateMatrixWorld();
  const expected = camera.matrixWorld.clone().invert();
  assert.deepEqual(
    Array.from(camera.matrixWorldInverse.elements),
    Array.from(expected.elements),
  );
}

// A subclass's own updateMatrix runs instead of C++'s compose, same as a
// subclass's own updateWorldMatrix does.
{
  class Skewed extends Object3D {
    updateMatrix() {
      // Fully custom, the way an override justifies itself: compose()
      // would overwrite this, so it deliberately isn't called.
      this.matrix.elements[4] = 0.5; // a shear compose() would never produce
    }
  }
  const root = new Group(),
    o = new Skewed();
  root.add(o);
  o.position.set(1, 1, 1);
  root.updateMatrixWorld();
  assert.equal(o.matrix.elements[4], 0.5);
  assert.equal(o.matrixWorld.elements[4], 0.5, "parent is identity here");
}

// Direct edits are also noticed deep in the tree, at objects that had no
// children or have none left.
{
  const root = new Object3D(), arm = new Object3D(), hand = new Object3D(), tool = new Object3D();
  root.add(arm);
  arm.add(hand);
  root.updateMatrixWorld();
  tool.position.x = 1;
  hand.children.push(tool);
  root.position.x = 10;
  root.updateMatrixWorld();
  assert.equal(tool.matrixWorld.elements[12], 11);
  hand.children.length = 0;
  root.position.x = 20;
  root.updateMatrixWorld();
  assert.equal(hand.matrixWorld.elements[12], 20);
  assert.equal(tool.matrixWorld.elements[12], 11);
  arm.children.splice(0, 1, tool);
  root.updateMatrixWorld();
  assert.equal(tool.matrixWorld.elements[12], 21);
}
// children edited directly, without add()/remove(), still gets placed and
// keeps the array's own order as the native sibling order.
{
  const root = new Group(),
    a = new Object3D(),
    b = new Object3D();
  a.parent = root;
  b.parent = root;
  root.children.push(a, b); // bypasses add()
  a.position.set(1, 0, 0);
  b.position.set(2, 0, 0);
  root.updateMatrixWorld();
  assert.deepEqual(Array.from(a.matrixWorld.elements.slice(12, 15)), [1, 0, 0]);
  assert.deepEqual(Array.from(b.matrixWorld.elements.slice(12, 15)), [2, 0, 0]);
  // reverse order directly, without remove()/add() -- native order follows.
  root.children.reverse();
  root.updateMatrixWorld();
  assert.equal(root.children[0], b);
}

// JSON.stringify sees a backed position/quaternion the same way it would a
// plain one, even though x/y/z(/w) live on a prototype now, not the
// instance (plain object spread still can't, and isn't expected to: see
// NodeVector3.prototype.toJSON's comment in src/core.js).
{
  const o = new Object3D();
  o.position.set(1, 2, 3);
  o.quaternion.set(0.1, 0.2, 0.3, 0.9);
  assert.deepEqual(JSON.parse(JSON.stringify(o.position)), {
    isVector3: true,
    x: 1,
    y: 2,
    z: 3,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(o.quaternion)), {
    isQuaternion: true,
    x: 0.1,
    y: 0.2,
    z: 0.3,
    w: 0.9,
  });
}

// rotation.x/y/z writes straight into the native record and defer the
// quaternion conversion to C++ (nodes3d.hpp's resolveQuaternion); reading
// quaternion right after a rotation write must still see it resolved.
{
  const o = new Object3D();
  o.rotation.set(0.3, 0.4, 0.5);
  const q = o.quaternion.clone();
  assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-9);
  assert.notDeepEqual([q.x, q.y, q.z, q.w], [0, 0, 0, 1]);
}

// The other direction: writing quaternion directly leaves rotation stale,
// resolved lazily (and correctly) the next time it's actually read.
{
  const o = new Object3D();
  o.quaternion.setFromEuler(new o.rotation.constructor(0.2, -0.1, 0.6));
  const r = o.rotation;
  assert.ok(Math.abs(r.x - 0.2) < 1e-9);
  assert.ok(Math.abs(r.y - -0.1) < 1e-9);
  assert.ok(Math.abs(r.z - 0.6) < 1e-9);
}

// lookAt: a non-camera/light object faces +Z at the target (three.js's own
// convention, not the engine's old -Z-everywhere bug), a camera still
// faces -Z, and a parented object's result excludes the parent's rotation.
{
  const o = new Object3D();
  o.lookAt(0, 0, 10);
  const z = new Vector3(0, 0, 1).applyQuaternion(o.quaternion);
  assert.ok(z.z > 0.99); // +Z points at the target, not -Z.

  const cam = new PerspectiveCamera();
  cam.lookAt(0, 0, 10);
  const camZ = new Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
  assert.ok(camZ.z < -0.99); // cameras keep -Z-at-target.

  const parent = new Group();
  parent.rotation.y = Math.PI / 2;
  const child = new Object3D();
  parent.add(child);
  parent.updateMatrixWorld();
  child.lookAt(0, 0, 10); // a world-space target, parent rotation excluded
  assert.ok(
    Math.abs(
      Math.hypot(
        child.quaternion.x,
        child.quaternion.y,
        child.quaternion.z,
        child.quaternion.w,
      ) - 1,
    ) < 1e-9,
  );
  assert.notDeepEqual(
    [child.quaternion.x, child.quaternion.y, child.quaternion.z],
    [0, 0, 0],
  );
}

// attach: reparenting keeps the world transform the same from outside.
{
  const a = new Object3D(),
    b = new Object3D(),
    c = new Object3D();
  a.position.set(5, 0, 0);
  b.position.set(0, 3, 0);
  a.add(b);
  b.add(c);
  a.updateMatrixWorld();
  const before = c.matrixWorld.clone();
  a.attach(c); // c moves from b's child to a's, same world position
  a.updateMatrixWorld();
  assert.ok(c.parent === a);
  for (let i = 0; i < 16; i++)
    assert.ok(Math.abs(c.matrixWorld.elements[i] - before.elements[i]) < 1e-9);
}

// applyQuaternion, rotateOnWorldAxis and traverseAncestors.
{
  const o = new Object3D();
  o.applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1));
  assert.ok(
    Math.abs(
      Math.hypot(
        o.quaternion.x,
        o.quaternion.y,
        o.quaternion.z,
        o.quaternion.w,
      ) - 1,
    ) < 1e-9,
  );
  const before = o.quaternion.clone();
  o.rotateOnWorldAxis(new Vector3(1, 0, 0), 0.5);
  assert.notDeepEqual(
    [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w],
    [before.x, before.y, before.z, before.w],
  );

  const root = new Group(),
    mid = new Group(),
    leaf = new Object3D();
  root.add(mid);
  mid.add(leaf);
  const seen = [];
  leaf.traverseAncestors((a) => seen.push(a));
  assert.deepEqual(seen, [mid, root]);
}

// added/removed/childadded/childremoved events.
{
  const parent = new Group(),
    child = new Object3D();
  const seen = [];
  child.addEventListener("added", () => seen.push("added"));
  parent.addEventListener("childadded", () => seen.push("childadded"));
  child.addEventListener("removed", () => seen.push("removed"));
  parent.addEventListener("childremoved", () => seen.push("childremoved"));
  parent.add(child);
  parent.remove(child);
  assert.deepEqual(seen, ["added", "childadded", "removed", "childremoved"]);
}

// The same through the app, where an address has to be an offset into the
// memory it shares with JavaScript, not a real pointer.
{
  const mac = await onMac(
    "handles",
    `import * as T from "three";
const scene = new T.Scene(), o = new T.Object3D();
o.position.set(1, 2, 3);
o.rotation.set(0.1, 0.2, 0.3);
scene.add(o);
scene.updateMatrixWorld();
report({
  position: o.position.toArray(),
  world: Array.from(o.matrixWorld.elements),
});`,
  );
  if (mac) {
    assert.deepEqual(mac.position, [1, 2, 3]);
    assert.ok(
      Math.abs(mac.world[12] - 1) < 1e-6,
      "world[12]: " + mac.world[12],
    );
    assert.ok(
      Math.abs(mac.world[13] - 2) < 1e-6,
      "world[13]: " + mac.world[13],
    );
    assert.ok(
      Math.abs(mac.world[14] - 3) < 1e-6,
      "world[14]: " + mac.world[14],
    );
  }
}

// Matches three.js: a geometry- or material-less Mesh/Points/Line still
// gets a usable default of the right kind, instead of leaving undefined
// for the next thing that reads a property of it (found by compat,
// raycasting against a materialless Mesh) to throw on.
{
  const mesh = new Mesh(new BoxGeometry());
  assert.ok(mesh.material?.isMeshBasicMaterial);
  const ray = new Raycaster();
  ray.set(new Vector3(0, 0, 5), new Vector3(0, 0, -1));
  const hits = ray.intersectObjects([mesh]);
  assert.ok(hits.length > 0);
}
