// Object3D's transform is a handle onto a C++ record (cpp/nodes3d.hpp): this
// checks the contract that has to hold for any scene script, independent of
// a browser -- direct field mutation, world matrices computed by C++ over a
// whole tree, subclassing and overriding updateWorldMatrix, surviving engine
// memory growth while a handle is held, and freeing a dropped object without
// it ever being disposed.
import "./engine.mjs";
import assert from "node:assert/strict";
import { Object3D, Group } from "../src/core.js";
import { native } from "../src/native.js";

// Node::parent's own offset, read independently of core.js's cached copy.
const parentOffset = (() => {
  const p = native.wasm._malloc(14 * 4);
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
  for (let i = 0; i < 20 && global.gc === undefined; i++);
  if (typeof global.gc !== "function")
    throw Error("run with --expose-gc to check that freeing actually happens");
  for (let i = 0; i < 15; i++) {
    global.gc();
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
