// Known-answer tests for step 2 of the core-classes gap plan: BufferAttribute,
// the interleaved buffer classes, BufferGeometry, and parameters/fromJSON on
// the parametric geometry classes. Checked against real three's own formulas
// (BufferAttribute.js, BufferGeometry.js, Geometries.js, r188), not just names.
import "./engine.mjs";
import assert from "node:assert/strict";
import {
  EventDispatcher,
  BufferAttribute,
  Float32BufferAttribute,
  Int8BufferAttribute,
  InstancedBufferAttribute,
  InterleavedBuffer,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  BufferGeometry,
  BoxGeometry,
  PlaneGeometry,
  SphereGeometry,
  CylinderGeometry,
  ConeGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  CapsuleGeometry,
  CircleGeometry,
  RingGeometry,
  IcosahedronGeometry,
  Matrix3,
  Matrix4,
  Vector3,
} from "../src/core.js";

// BufferAttribute: id (sequential, per real three), name/usage/gpuType
// defaults, dispose()/addEventListener() via EventDispatcher, copy, copyAt,
// copyArray, set, setComponent, setW, applyMatrix3/4, applyNormalMatrix,
// transformDirection, toJSON.
{
  const a = new Float32BufferAttribute([1, 2, 3, 4, 5, 6], 3);
  const b = new Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3);
  assert.equal(typeof a.id, "number");
  assert.equal(b.id, a.id + 1, "sequential ids");
  assert.equal(a.name, "");
  assert.equal(a.usage, 35044); // StaticDrawUsage
  assert.equal(a.gpuType, 1015); // FloatType
  assert(a instanceof EventDispatcher);
  let disposed = false;
  a.addEventListener("dispose", () => (disposed = true));
  a.dispose();
  assert.equal(disposed, true);

  a.setComponent(0, 2, 99);
  assert.equal(a.getZ(0), 99);
  a.setW; // exists as a method, not asserted further (itemSize 3 has no w)

  a.setW(0, 7); // writes past itemSize 3 into index 3, matching three's formula
  assert.equal(a.array[3], 7);

  a.copyArray([10, 11, 12, 13, 14, 15]);
  assert.deepEqual(Array.from(a.array), [10, 11, 12, 13, 14, 15]);

  const c = new Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3);
  c.copyAt(0, a, 1);
  assert.deepEqual([c.getX(0), c.getY(0), c.getZ(0)], [13, 14, 15]);

  const src = new Float32BufferAttribute([1, 2, 3], 3);
  src.name = "pos";
  const dst = new Float32BufferAttribute([0, 0, 0], 3).copy(src);
  assert.equal(dst.name, "pos");
  assert.deepEqual(Array.from(dst.array), [1, 2, 3]);
  assert.notEqual(dst.array, src.array, "copy() clones the array, not aliases it");

  const json = new Float32BufferAttribute([1, 2, 3], 3).toJSON();
  assert.deepEqual(json.array, [1, 2, 3]);
  assert.equal(json.itemSize, 3);
  assert.equal(json.usage, 35044);
}

// applyMatrix4 / applyNormalMatrix / transformDirection: match applying the
// same matrix to an equivalent Vector3 by hand.
{
  const attr = new Float32BufferAttribute([1, 2, 3], 3);
  const m = new Matrix4().makeRotationY(0.5).setPosition(1, 0, 0);
  attr.applyMatrix4(m);
  const v = new Vector3(1, 2, 3).applyMatrix4(m);
  // Float32Array storage loses precision relative to the Float64 Vector3.
  assert(Math.abs(attr.getX(0) - v.x) < 1e-5);
  assert(Math.abs(attr.getY(0) - v.y) < 1e-5);
  assert(Math.abs(attr.getZ(0) - v.z) < 1e-5);
}
{
  const attr = new Float32BufferAttribute([0, 1, 0], 3);
  const nm = new Matrix3().setFromMatrix4(new Matrix4().makeRotationX(0.3));
  attr.applyNormalMatrix(nm);
  const v = new Vector3(0, 1, 0).applyNormalMatrix(nm);
  assert(Math.abs(attr.getY(0) - v.y) < 1e-5);
  assert(Math.abs(attr.getZ(0) - v.z) < 1e-5);
}

// Normalized integer attributes: setX/Y/Z/W/setComponent/setXY/XYZ/XYZW
// must normalize on write the same way getComponent denormalizes on read,
// matching three's own BufferAttribute exactly (Int8: scale 127).
{
  const a = new Int8BufferAttribute([0, 0, 0], 3, true);
  a.setXYZ(0, 1, -1, 0.5);
  assert.equal(a.array[0], 127, "1.0 normalizes to the Int8 max");
  assert.equal(a.array[1], -127, "-1.0 normalizes to the Int8 min");
  assert.equal(a.array[2], Math.round(0.5 * 127));
  assert(Math.abs(a.getX(0) - 1) < 1e-6, "round-trips back through getX");
  assert(Math.abs(a.getZ(0) - 0.5) < 0.01);

  a.setComponent(0, 1, -1);
  assert.equal(a.array[1], -127);
  a.setX(0, 0.5);
  assert.equal(a.array[0], Math.round(0.5 * 127));
  a.setY(0, 0.5);
  assert.equal(a.array[1], Math.round(0.5 * 127));
  a.setZ(0, -0.5);
  assert.equal(a.array[2], Math.round(-0.5 * 127));

  // Not normalized: writes go through raw, same as before.
  const b = new Int8BufferAttribute([0, 0, 0], 3, false);
  b.setX(0, 42);
  assert.equal(b.array[0], 42);
}

// BufferGeometry/InterleavedBuffer uuid has a setter (ObjectLoader-style
// round-trips assign a known uuid rather than generating a fresh one).
{
  const g = new BufferGeometry();
  g.uuid = "known-geometry-uuid";
  assert.equal(g.uuid, "known-geometry-uuid");

  const ib = new InterleavedBuffer(new Float32Array([1, 2, 3]), 3);
  ib.uuid = "known-interleaved-uuid";
  assert.equal(ib.uuid, "known-interleaved-uuid");
}

// clone() carries name/usage/gpuType (BufferAttribute) and meshPerAttribute
// (InstancedBufferAttribute), via copy(), not just the bare constructor.
{
  const a = new Float32BufferAttribute([1, 2, 3], 3);
  a.name = "custom";
  a.setUsage(35048); // DynamicDrawUsage
  const c = a.clone();
  assert.equal(c.name, "custom");
  assert.equal(c.usage, 35048);
  assert.notEqual(c.array, a.array);

  const inst = new InstancedBufferAttribute(new Float32Array([1, 2, 3]), 3, false, 4);
  const instClone = inst.clone();
  assert.equal(instClone.meshPerAttribute, 4);
}

// InterleavedBuffer.copy() carries stride (not inherited blindly from
// BufferAttribute, which doesn't know about stride).
{
  const src = new InterleavedBuffer(new Float32Array([1, 2, 3, 4, 5, 6]), 2);
  const dst = new InterleavedBuffer(new Float32Array([0, 0, 0, 0]), 4);
  dst.copy(src);
  assert.equal(dst.stride, 2);
  assert.equal(dst.itemSize, 2);
  assert.equal(dst.count, src.count);
}

// InstancedBufferAttribute.meshPerAttribute
{
  const a = new InstancedBufferAttribute(new Float32Array([1, 2, 3]), 3, false, 2);
  assert.equal(a.meshPerAttribute, 2);
}

// InterleavedBuffer / InstancedInterleavedBuffer / InterleavedBufferAttribute
{
  const data = new InterleavedBuffer(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
  assert.equal(typeof data.uuid, "string");
  assert.equal(data.usage, 35044);
  const pos = new InterleavedBufferAttribute(data, 3, 0);
  assert.equal(pos.name, "");
  assert.equal(pos.getX(1), 4);
  pos.setY(0, 42);
  assert.equal(data.array[1], 42);
  pos.setXYZW; // method presence; itemSize 3 attribute, not exercised further
  const m = new Matrix4().makeTranslation(1, 0, 0);
  pos.applyMatrix4(m);
  assert.equal(pos.getX(0), 2); // original x (1) + 1 translation
  const json = pos.toJSON();
  assert.equal(json.itemSize, 3);
  assert.equal(json.normalized, false);

  // A normalized whole number reads and writes as a fraction of its largest
  // value, wherever in the stride it sits.
  const bytes = new InterleavedBuffer(new Uint8Array([9, 0, 51, 255]), 4);
  const color = new InterleavedBufferAttribute(bytes, 3, 1, true);
  assert.deepEqual([color.getX(0), color.getY(0), color.getZ(0)], [0, 0.2, 1]);
  color.setXYZ(0, 1, 0.4, 0);
  assert.deepEqual([...bytes.array], [9, 255, 102, 0]);
  const shorts = new InterleavedBuffer(new Int16Array([-32768, 32767]), 2);
  const signed = new InterleavedBufferAttribute(shorts, 2, 0, true);
  assert.deepEqual([signed.getX(0), signed.getY(0)], [-1, 1]);
  // Without the flag they are plain numbers.
  const raw = new InterleavedBufferAttribute(bytes, 3, 1);
  assert.equal(raw.getX(0), 255);

  const inst = new InstancedInterleavedBuffer(new Float32Array([1, 2, 3]), 3, 5);
  assert.equal(inst.meshPerAttribute, 5);
  assert.equal(inst.isInstancedInterleavedBuffer, true);
  assert.equal(inst.isInterleavedBuffer, true);
}

// BufferGeometry: id/uuid, name/type defaults, getIndex, hasAttribute,
// setIndirect/getIndirect, normalizeNormals, morphTargetsRelative on copy.
{
  const g = new BufferGeometry();
  const g2 = new BufferGeometry();
  assert.equal(typeof g.id, "number");
  assert.equal(g2.id, g.id + 1, "sequential ids");
  assert.equal(typeof g.uuid, "string");
  assert.equal(g.name, "");
  assert.equal(g.type, "BufferGeometry");
  assert.equal(new BoxGeometry().type, "BoxGeometry", "type tracks the real subclass");

  g.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
  assert.equal(g.hasAttribute("position"), true);
  assert.equal(g.hasAttribute("normal"), false);
  assert.equal(g.getIndex(), null);
  g.setIndex([0, 1]);
  assert.equal(g.getIndex(), g.index);

  const indirectAttr = new Float32BufferAttribute([0], 1);
  g.setIndirect(indirectAttr, 4);
  assert.equal(g.getIndirect(), indirectAttr);
  assert.equal(g.indirectOffset, 4);

  g.setAttribute("normal", new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 3));
  g.normalizeNormals();
  const n = g.attributes.normal;
  assert(Math.abs(n.getY(0) - 1) < 1e-9, "normalizeNormals unit-lengths each normal");

  const src = new BufferGeometry();
  src.morphTargetsRelative = true;
  const dst = new BufferGeometry().copy(src);
  assert.equal(dst.morphTargetsRelative, true);
}

// parameters + fromJSON round-trip for the parametric geometries.
for (const [Geo, args] of [
  [BoxGeometry, [2, 3, 4, 2, 3, 4]],
  [PlaneGeometry, [2, 3, 2, 3]],
  [SphereGeometry, [2, 8, 6]],
  [CylinderGeometry, [1, 2, 3, 8, 2, true]],
  [ConeGeometry, [2, 3, 8, 2]],
  [TorusGeometry, [2, 0.5, 8, 16, 5]],
  [TorusKnotGeometry, [2, 0.3, 32, 4, 3, 4]],
  [CapsuleGeometry, [1, 2, 4, 8]],
  [CircleGeometry, [2, 8, 0.1, 5]],
  [RingGeometry, [0.5, 1, 8, 2, 0.1, 5]],
  [IcosahedronGeometry, [2, 1]],
]) {
  const g = new Geo(...args);
  assert(g.parameters, `${Geo.name} sets .parameters`);
  const json = g.toJSON();
  assert.equal(json.type, Geo.name, `${Geo.name} toJSON type`);
  assert.equal(typeof Geo.fromJSON, "function", `${Geo.name}.fromJSON exists`);
  const rebuilt = Geo.fromJSON(json);
  assert(
    rebuilt.attributes.position.count === g.attributes.position.count,
    `${Geo.name}.fromJSON reproduces the same vertex count`,
  );
}

console.log("buffer-gaps: all checks passed");
