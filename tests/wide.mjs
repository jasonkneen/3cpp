import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { compareScenes } from "./gpu-reference.mjs";
import * as T from "../dist/3cpp.js";

const compare=!!process.env.THREE_BUILD &&
  existsSync(resolve(process.env.THREE_BUILD,"../examples/jsm/lines/webgpu/Line2.js"));
const options={tolerance:1,print:!!process.env.PRINT_TSL_PIXELS};
const solid=[436,255,128,64,255,128,64,255,128,64,255,128,64,255,128,64];
const dash=[256,0,0,0,255,128,64,255,128,64,0,0,0,0,0,0];
const common={
  data:[2,8,18,2,2,1,0,75,75,150],solid,world:solid,dash,worldDash:dash,shift:dash,
  narrow:[204,0,0,0,255,128,64,255,128,64,255,128,64,0,0,0],
  hits:[1,0,300,-25,1,0,300,-25,0],
};
const tint=[436,128,48,0,128,48,0,128,191,0,128,0,255,128,0,255];
const perspective=[384,0,0,0,128,48,0,128,191,0,128,0,255,0,0,0];
await compareScenes("wide",{
  ...common,gradient:[436,255,32,0,255,32,0,255,128,0,255,0,64,255,0,64],
  tint,restored:tint,perspective,worldPerspective:[288,...perspective.slice(1)],
},{...options,reference:compare && "WebGPURenderer"});
const classic=[436,128,48,0,128,75,0,128,187,5,128,28,218,128,0,255];
await compareScenes("wide",{
  ...common,gradient:[436,255,32,0,255,50,0,255,125,1,255,19,54,255,0,64],
  tint:classic,restored:classic,
  perspective:[384,0,0,0,128,57,0,128,187,6,128,3,252,0,0,0],
  worldPerspective:[288,0,0,0,128,79,0,128,164,36,128,35,209,0,0,0],
},{...options,measure:"classic",reference:compare && "WebGLRenderer"});

const path=new T.LineGeometry().setFromPoints([
  new T.Vector2(0,0),new T.Vector3(3,0,0),new T.Vector3(3,4,0),
]).translate(2,3,1);
const line=new T.Line2(path,new T.Line2NodeMaterial({linewidth:.1,dashed:true,worldUnits:true}));
line.computeLineDistances();
assert.deepEqual(path.boundingBox.min.toArray(),[2,3,1]);
assert.deepEqual(path.boundingBox.max.toArray(),[5,7,1]);
assert.equal(path.boundingSphere.radius,2.5);
assert.deepEqual([...path.attributes.instanceDistanceStart.array],[0,3,3,7]);
const cloned=path.clone();
assert.equal(cloned.attributes.instanceStart.data,cloned.attributes.instanceEnd.data);
assert.notEqual(cloned.attributes.instanceStart.data,path.attributes.instanceStart.data);
const hit=new T.Raycaster(new T.Vector3(5.04,5,4),new T.Vector3(0,0,-1));
const picked=hit.intersectObject(line);
assert.equal(picked.length,1);
assert.equal(picked[0].faceIndex,1);
assert.deepEqual(picked[0].pointOnLine.toArray(),[5,5,1]);
hit.ray.origin.x=5.08;
assert.equal(hit.intersectObject(line).length,0);
hit.params.Line2={threshold:.1};
assert.equal(hit.intersectObject(line).length,1);
const material=new T.LineMaterial({linewidth:2,dashed:true,worldUnits:true});
material.uniforms.linewidth.value=3;
assert.equal(material.linewidth,3);
for (const obj of [line,new T.LineSegments2(path,material),new T.Wireframe(new T.WireframeGeometry2(new T.BoxGeometry()),material)]) {
  const fresh=new T.ObjectLoader().parse(JSON.parse(JSON.stringify(obj.toJSON())));
  assert.equal(fresh.type,obj.type);
  assert.equal(fresh.geometry.type,obj.geometry.type);
  assert.equal(fresh.geometry.instanceCount,obj.geometry.instanceCount);
  assert.equal(fresh.geometry.attributes.instanceStart.data,fresh.geometry.attributes.instanceEnd.data);
  assert.equal(fresh.material.linewidth,obj.material.linewidth);
  assert.equal(fresh.material.worldUnits,true);
  assert.equal(fresh.material.dashed,true);
  if (fresh.material.isLineMaterial) {
    fresh.material.uniforms.linewidth.value=5;
    assert.equal(fresh.material.linewidth,5);
  }
}
console.log("Wide line transforms, picking, shared buffers and documents passed.");

for (const prefix of ["3cpp/addons/lines/", "3cpp/examples/jsm/lines/"]) {
  for (const name of ["Line2","LineSegments2","Wireframe"]) {
    const Classic=(await import(prefix+name+".js"))[name];
    const GPU=(await import(prefix+"webgpu/"+name+".js"))[name];
    assert.equal(Classic,T[name]);
    assert.ok(new Classic().material instanceof T.LineMaterial);
    const line=new GPU();
    assert.ok(line.material instanceof T.Line2NodeMaterial);
    assert.ok(line.geometry instanceof T.LineSegmentsGeometry);
    assert.equal(line.type,name);
    if (name==="Line2") {
      const {LineSegments2}=await import(prefix+"webgpu/LineSegments2.js");
      assert.ok(line instanceof LineSegments2);
      assert.ok(line.geometry.isLineGeometry);
    }
    assert.equal(new GPU(path,material).material,material);
    assert.ok(line.clone() instanceof GPU);
  }
}

if (!process.env.WEB_ONLY) {
  const {onMac}=await import("./mac.mjs");
  const result=await onMac("wide-addons",`
    import {Line2NodeMaterial, Mesh, TSL} from "three/webgpu";
    import {LineMaterial} from "three/addons/lines/LineMaterial.js";
    import {Line2} from "three/addons/lines/webgpu/Line2.js";
    import {Line2 as Classic} from "three/examples/jsm/lines/Line2";
    import {LineSegments2} from "three/examples/jsm/lines/webgpu/LineSegments2";
    import {LineGeometry} from "three/addons/lines/LineGeometry.js";
    import {vec3} from "three/tsl";
    const line=new Line2();
    report([line instanceof Mesh,line instanceof LineSegments2,line.material instanceof Line2NodeMaterial,
      line.geometry instanceof LineGeometry,new Classic().material instanceof LineMaterial,TSL.vec3===vec3]);
  `);
  assert.deepEqual(result,[true,true,true,true,true,true]);
}
