import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as A from "../dist/3cpp.js";

function exercise(T) {
  const batch = new T.BatchedMesh(4,64,96,new T.MeshBasicMaterial());
  const g = new T.PlaneGeometry();
  const a = batch.addGeometry(g,9,12), b = batch.addGeometry(g);
  const left = batch.addInstance(a), center = batch.addInstance(b), right = batch.addInstance(a);
  batch.setMatrixAt(left,new T.Matrix4().makeTranslation(-3,0,0));
  batch.setMatrixAt(right,new T.Matrix4().makeTranslation(3,0,0));
  batch.setColorAt(left,new T.Color(.25,.5,.75));
  batch.setVisibleAt(left,false);
  assert.throws(()=>batch.addGeometry(g.toNonIndexed()));
  assert.throws(()=>batch.setGeometryAt(a,new T.BoxGeometry()));
  assert.throws(()=>batch.setInstanceCount(2));
  assert.throws(()=>batch.setGeometrySize(10,10));
  batch.computeBoundingBox();
  batch.computeBoundingSphere();
  assert.deepEqual(batch.boundingBox.min.toArray(),[-3.5,-.5,0]);
  assert.deepEqual(batch.boundingBox.max.toArray(),[3.5,.5,0]);
  assert.ok(Math.abs(batch.boundingSphere.radius-(3+Math.SQRT1_2))<1e-6);
  const initial = batch.getGeometryRangeAt(b,{});
  assert.equal(initial.vertexStart,9);
  assert.equal(initial.indexStart,12);
  assert.equal(batch.getGeometryIdAt(center),b);
  const clone = batch.clone();
  assert.notEqual(batch.geometry,clone.geometry);
  assert.deepEqual(clone.getColorAt(left,new T.Color()).toArray(),[.25,.5,.75]);
  clone.setVisibleAt(left,true);
  assert.equal(batch.getVisibleAt(left),false);
  const cast = x=>new T.Raycaster(new T.Vector3(x,.2,3),new T.Vector3(0,0,-1)).intersectObject(batch);
  batch.updateMatrixWorld();
  assert.equal(cast(-2.9).length,0);
  const hit = cast(.1)[0];
  assert.equal(hit.object,batch);
  assert.equal(hit.batchId,center);
  assert.ok(Math.abs(hit.distance-3)<1e-10);
  batch.deleteGeometry(a);
  assert.equal(batch.instanceCount,1);
  assert.throws(()=>batch.getGeometryIdAt(right));
  assert.throws(()=>batch.validateGeometryId(a));
  if (T===A) assert.throws(()=>batch.addInstance(a));
  const recycled = batch.addGeometry(g);
  assert.equal(recycled,a);
  assert.equal(batch.addInstance(a),left);
  assert.deepEqual(batch.getColorAt(left,new T.Color()).toArray(),[1,1,1]);
  assert.equal(batch.getMatrixAt(left,new T.Matrix4()).elements[12],0);
  batch.optimize();
  batch.setInstanceCount(8);
  batch.setGeometrySize(80,120);
  const range = batch.getGeometryRangeAt(b,{});
  assert.equal(range.vertexStart,0);
  assert.equal(range.indexStart,0);
  assert.deepEqual([...batch.geometry.index.array.slice(0,6)],[...g.index.array]);
  const nonindexed = new T.BatchedMesh(2,20,0,new T.MeshBasicMaterial());
  const plain = nonindexed.addGeometry(g.toNonIndexed(),10);
  nonindexed.addInstance(plain);
  return {initial,range,hit:[hit.batchId,hit.face.a,hit.faceIndex],
    room:[batch.unusedVertexCount,batch.unusedIndexCount,batch.maxInstanceCount],
    plain:nonindexed.getGeometryRangeAt(plain,{})};
}
const result = exercise(A);
if (process.env.THREE_BUILD) {
  const ref = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.module.js")));
  assert.equal(ref.REVISION,"187");
  assert.deepEqual(result,exercise(ref));
}
console.log("Batch ranges, recycling, compaction, bounds, picking and cloning passed");
