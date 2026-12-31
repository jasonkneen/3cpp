import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as A from "../dist/3cpp.js";
import { compare } from "../tools/parity-report.mjs";

const report = compare({P:class { call(){} number(){} fail(){} }},{P:class {
  get call(){return ()=>1;}
  get number(){return 1;}
  get fail(){throw Error("requires an instance");}
}});
assert.deepEqual(report.callableAccessors,{P:["call"]});
assert.deepEqual(report.missingMethods,{P:["fail","number"]});

function exercise(T) {
  const v = (...args)=>new T.Vector3(...args);
  const result = {};
  const camera = new T.PerspectiveCamera(72,1.5,.1,20);
  camera.position.set(7,3,5);
  camera.zoom = 1.3;
  camera.filmOffset = 6;
  camera.setViewOffset(800,500,50,20,200,380);
  camera.updateMatrixWorld();
  const min = new T.Vector2(), max = new T.Vector2();
  camera.getViewBounds(10,min,max);
  result.bounds = [...min.toArray(),...max.toArray(),...camera.getViewSize(10,new T.Vector2()).toArray()];
  assert.ok(Math.abs(result.bounds[4]-4.47103094)<1e-7);
  const h = new T.CameraHelper(camera);
  h.setColors(...[0x123456,0x111111,0x00ffaa,0x883344,0xff1122].map(c=>new T.Color(c)));
  h.updateMatrixWorld(true);
  result.wire = [...h.geometry.attributes.position.array];
  result.transform = [...h.matrixWorld.elements];
  assert.equal(result.wire.length,150);
  assert.equal(result.transform[12],7);
  const axes = new T.AxesHelper();
  axes.setColors(0x113344,0x667788,0);
  const root = new T.Bone();
  root.add(new T.Bone());
  const skeleton = new T.SkeletonHelper(root);
  skeleton.setColors(new T.Color(0xfe1388),new T.Color(0x881234));
  result.colors = [h,axes,skeleton].flatMap(o=>[...o.geometry.attributes.color.array]);
  for (const c of [camera,new T.OrthographicCamera(-2,3,5,-4,.1,20)])
    for (const cs of [T.WebGLCoordinateSystem,T.WebGPUCoordinateSystem])
      for (const reverse of [false,true]) {
        c.coordinateSystem=cs;
        c._reversedDepth=reverse;
        c.updateProjectionMatrix();
        const f = new T.Frustum();
        const first = f.planes[0];
        f.setFromProjectionMatrix(c.projectionMatrix,cs,reverse);
        assert.equal(first,f.planes[0]);
        const mid = v(0,0,.5).applyMatrix4(c.projectionMatrixInverse);
        assert.equal(f.containsPoint(mid),true);
        assert.equal(f.containsPoint(v(0,0,-21)),false);
        result[[c.type,cs,reverse]] = [...c.projectionMatrix.elements,
          ...c.projectionMatrixInverse.elements,...f.planes.flatMap(p=>[...p.normal.toArray(),p.constant])];
      }
  assert.throws(()=>new T.Matrix4().makePerspective(-1,1,1,-1,.1,10,999));
  for (const Light of [T.DirectionalLight,T.SpotLight,T.PointLight]) {
    const l = new Light(0x123456,2), s = l.shadow;
    if (!l.isDirectionalLight) {
      result[l.type+"power"] = [l.power];
      l.power = Math.PI*8;
      result[l.type+"power"].push(l.intensity);
      l.distance = 40;
    }
    l.position.set(3,4,5);
    l.updateMatrixWorld(true);
    if (l.target) {
      l.target.position.set(-1,1,0);
      l.target.updateMatrixWorld(true);
    }
    if (l.isSpotLight) { s.focus=.8; s.aspect=1.3; }
    s.mapSize.set(512,256);
    s.bias=-.001;
    s.normalBias=.005;
    s.blurSamples=12;
    s.mapType=T.HalfFloatType;
    const frustum = s.getFrustum();
    assert.equal(s.getCamera(),s.camera);
    assert.deepEqual(s.getFrameExtents().toArray(),[1,1]);
    assert.deepEqual(s.getViewport(0).toArray(),[0,0,1,1]);
    assert.equal(s.getViewportCount(),1);
    if (!l.isPointLight) for (const cs of [2000,2001]) {
      s.camera.coordinateSystem=cs;
      s.camera.updateProjectionMatrix();
      s.updateMatrices(l);
      assert.equal(s.getFrustum(),frustum);
      assert.equal(frustum.containsPoint(l.target.position),true);
      result[l.type+cs]=[...s.matrix.elements,
        ...frustum.planes.flatMap(p=>[...p.normal.toArray(),p.constant])];
    }
    const document = s.toJSON();
    delete document.camera.uuid;
    result[l.type] = document;
    const clone = l.clone();
    assert.notEqual(clone.shadow.camera,s.camera);
    assert.equal(clone.shadow.mapType,s.mapType);
    assert.equal(clone.shadow.focus,s.focus);
  }
  const cube = new T.CubeCamera(.1,20,new T.WebGLCubeRenderTarget(16));
  for (const cs of [2000,2001]) {
    cube.coordinateSystem = cs;
    cube.updateCoordinateSystem();
    result["cube"+cs] = cube.children.flatMap(c=>[...c.up.toArray(),...c.getWorldDirection(v()).toArray()]);
  }
  result.roughness = [0,1,2,3,4,5].map(lod=>T.PMREMGenerator.lodToRoughness(lod,5));
  const lod = new T.LOD();
  const a = new T.Object3D(), b = new T.Object3D();
  lod.addLevel(b,-10,.2).addLevel(a);
  result.levels = [];
  for (const distance of [0,11,9,7,22]) {
    camera.position.set(0,0,distance);
    camera.zoom = distance===22 ? 3 : 1;
    camera.updateMatrixWorld();
    lod.update(camera);
    result.levels.push(lod.getCurrentLevel(),a.visible,b.visible,lod.getObjectForDistance(9)===b);
  }
  assert.deepEqual(result.levels.filter((_,i)=>i%4===0),[0,1,1,0,0]);
  const copy = lod.clone();
  assert.equal(copy.removeLevel(10),true);
  assert.equal(copy.removeLevel(10),false);
  assert.equal(copy.children.length,1);
  assert.equal(lod.children.length,2);
  const g = new T.BufferGeometry();
  const attr = new T.Float32BufferAttribute([0,0,0,1,1,1,2,4,6],3);
  g.setAttribute("position",attr);
  const line = new T.Line(g), points = new T.Points(g);
  g.morphAttributes.position = [attr.clone(),attr.clone()];
  g.morphAttributes.position[0].name="expand";
  for (const object of [line,points]) {
    object.updateMorphTargets();
    assert.deepEqual(object.morphTargetDictionary,{expand:0,1:1});
    assert.deepEqual(object.morphTargetInfluences,[0,0]);
  }
  const triangle = new T.Triangle().setFromAttributeAndIndices(attr,2,0,1);
  result.triangle = [triangle,new T.Triangle().setFromPointsAndIndices(
    [triangle.a,triangle.b,triangle.c],1,2,0)].flatMap(t=>[...t.a.toArray(),...t.b.toArray(),...t.c.toArray()]);
  const p = new T.Plane(v(0,1,0),3);
  assert.deepEqual(new T.Plane().fromJSON(p.toJSON()).toJSON(),p.toJSON());
  result.lines = [];
  for (const [a,b,c,d] of [[v(),v(2),v(1,-1),v(1,1)],[v(),v(2),v(3,1),v(6,1)],
    [v(2),v(2),v(),v(4)],[v(1,2),v(),v(4,3,2),v(4,3,2)],[v(),v(),v(2),v(2)]]) {
    const u = v(), w = v();
    const sq = new T.Line3(a,b).distanceSqToLine3(new T.Line3(c,d),u,w);
    result.lines.push(sq,...u.toArray(),...w.toArray());
  }
  result.fog = [new T.Fog(0x123456),new T.FogExp2(0x123456)].map(f=>f.clone().toJSON());
  result.boxes = objectBounds(T);
  return result;
}
// Box3.expandByObject measures an object that keeps its own box by that box.
// A rig exported in centimetres puts a factor of 100 on its bones alone.
function objectBounds(T) {
  const result = {};
  const read = (o,precise)=>{
    const b = new T.Box3().setFromObject(o,precise);
    return [...b.min.toArray(),...b.max.toArray()];
  };
  const near = (actual,expected)=>expected.forEach((x,i)=>assert.ok(Math.abs(actual[i]-x)<1e-6,actual+" expected "+expected));
  const g = new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute([-.01,0,0,.01,0,0,0,.02,.01],3));
  g.setAttribute("skinIndex",new T.Uint16BufferAttribute(new Array(12).fill(0),4));
  g.setAttribute("skinWeight",new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
  const bone = new T.Bone(), body = new T.SkinnedMesh(g,new T.MeshBasicMaterial()), model = new T.Group();
  model.add(bone,body);
  body.bind(new T.Skeleton([bone],[new T.Matrix4()]),new T.Matrix4());
  bone.scale.setScalar(100);
  model.position.x = 5;
  model.updateMatrixWorld(true);
  result.skinnedPrecise = read(model,true);
  near(result.skinnedPrecise,[4,0,0,6,2,1]);
  result.skinned = read(model);
  near(result.skinned,[4,0,0,6,2,1]);
  // The box is only computed once. The application refreshes it on demand.
  bone.scale.setScalar(200);
  model.updateMatrixWorld(true);
  result.kept = read(model);
  near(result.kept,[4,0,0,6,2,1]);
  body.computeBoundingBox();
  result.refreshed = read(model);
  near(result.refreshed,[3,0,0,7,4,2]);
  const copies = new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),2);
  assert.equal(copies.boundingBox,null);
  copies.setMatrixAt(1,new T.Matrix4().makeTranslation(3,0,0));
  result.copies = [...read(copies),...read(copies.clone(),true)];
  near(result.copies,[-.5,-.5,-.5,3.5,.5,.5,-.5,-.5,-.5,3.5,.5,.5]);
  const shaped = new T.BufferGeometry();
  shaped.setAttribute("position",new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  shaped.morphAttributes.position = [new T.Float32BufferAttribute([0,0,0,3,0,0,0,1,0],3)];
  const morphed = new T.Mesh(shaped);
  morphed.morphTargetInfluences[0] = .5;
  result.morphed = read(morphed,true);
  near(result.morphed,[0,0,0,2,1,0]);
  // Each object updates its own matrix but trusts the one its parent has.
  const parent = new T.Group(), child = new T.Mesh(new T.BoxGeometry());
  parent.add(child);
  parent.position.x = 10;
  child.position.y = 1;
  result.stale = read(child);
  near(result.stale,[-.5,.5,-.5,.5,1.5,.5]);
  result.current = read(parent,true);
  near(result.current,[9.5,.5,-.5,10.5,1.5,.5]);
  return result;
}
const actual = exercise(A);
if (process.env.THREE_BUILD) {
  const T = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.module.js")));
  const inventory = compare(T,A);
  assert.deepEqual(inventory.missing,[]);
  assert.deepEqual(inventory.missingMethods,{});
  assert.deepEqual(inventory.types,{});
  assert.deepEqual(inventory.values,{});
  const expected = exercise(T);
  const rounded = o=>JSON.parse(JSON.stringify(o,(_,x)=>typeof x==="number"? +x.toFixed(6):x));
  for (const [k,v] of Object.entries(expected)) assert.deepEqual(rounded(actual[k]),rounded(v),k);
  console.log("Camera, LOD, helper and geometry methods match r"+T.REVISION);
}
