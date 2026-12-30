import assert from "node:assert/strict";
import * as A from "../dist/3cpp.js";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

function document(T) {
  const scene = new T.Scene();
  scene.name = "shared";
  scene.background = new T.Color(0x102040);
  scene.fog = new T.Fog(0xffffff,2,8);
  const mesh = new T.BufferGeometry();
  const buffer = new T.InterleavedBuffer(new Float32Array([
    -1,-1,0,0,0, 1,-1,0,1,0, 1,1,0,1,1,
  ]),5);
  mesh.setAttribute("position",new T.InterleavedBufferAttribute(buffer,3,0));
  mesh.setAttribute("uv",new T.InterleavedBufferAttribute(buffer,2,3));
  mesh.setIndex([0,1,2]);
  mesh.addGroup(0,3,0);
  mesh.computeBoundingSphere();
  const morph = new T.Float32BufferAttribute([0,1,0,0,1,0,0,1,0],3);
  morph.name = "raise";
  mesh.morphAttributes.position = [morph];
  mesh.morphTargetsRelative = true;
  const map = new T.DataTexture(new Uint8Array([230,10,33,255]),1,1);
  map.offset.set(.1,.2);
  const paint = new T.MeshStandardMaterial({map,color:0x00ff00});
  for (const n of [0,1]) {
    const o = new T.Mesh(mesh,paint);
    o.position.set(n,2*n,3*n);
    o.name = "mesh" + n;
    scene.add(o);
  }
  const camera = new T.PerspectiveCamera(53,1.5,.05,100);
  camera.name = "camera";
  scene.add(camera);
  const light = new T.DirectionalLight(0xffffff,2);
  light.name = "sun";
  light.shadow.bias = -.002;
  light.shadow.mapSize.set(128,128);
  light.castShadow = true;
  light.target.name = "aim";
  scene.add(light,light.target);
  const panel = new T.RectAreaLight(0xff4040,3,4,2);
  panel.name = "panel";
  const probe = new T.LightProbe();
  probe.name = "probe";
  probe.sh.coefficients[0].set(1,2,3);
  scene.add(panel,probe);
  const instanced = new T.InstancedMesh(new T.BoxGeometry(2,1,1),paint,2);
  instanced.name = "boxes";
  instanced.setMatrixAt(1,new T.Matrix4().makeTranslation(4,5,6));
  instanced.setColorAt(1,new T.Color(0xff0000));
  scene.add(instanced);
  const hand = new T.Bone(), root = new T.Bone();
  hand.name = "hand";
  root.add(hand);
  const skin = new T.SkinnedMesh(new T.BoxGeometry(),paint);
  skin.name = "skin";
  skin.add(root);
  skin.bind(new T.Skeleton([root,hand]));
  scene.add(skin);
  scene.animations = [new T.AnimationClip("motion",1,[
    new T.NumberKeyframeTrack("mesh0.position[x]",[0,1],[0,4]),
  ])];
  const shape = new T.Shape();
  shape.moveTo(0,0);
  shape.lineTo(1,0);
  shape.lineTo(1,1);
  shape.closePath();
  const path = new T.CatmullRomCurve3([new T.Vector3(),new T.Vector3(1,0,1),new T.Vector3(1,1,2)]);
  for (const [name,geometry] of Object.entries({
    slice:new T.ShapeGeometry(shape),
    rail:new T.TubeGeometry(path,8,.1,6),
    form:new T.ExtrudeGeometry(shape,{steps:4,extrudePath:path,bevelEnabled:false}),
  })) {
    const part = new T.Mesh(geometry,paint);
    part.name = name;
    scene.add(part);
  }
  scene.updateMatrixWorld(true);
  return JSON.parse(JSON.stringify(scene));
}

function verify(scene) {
  const find = name=>scene.getObjectByName(name);
  const a = find("mesh0"), b = find("mesh1"), g = a.geometry;
  assert.equal(a.material,b.material);
  assert.equal(g,b.geometry);
  assert.equal(g.attributes.position.data,g.attributes.uv.data);
  assert.equal(g.attributes.uv.getY(2),1);
  assert.equal(g.attributes.position.getX(0),-1);
  assert.equal(g.index.getX(2),2);
  assert.equal(g.morphTargetsRelative,true);
  assert.equal(g.morphAttributes.position[0].getY(2),1);
  assert.equal(g.morphAttributes.position[0].name,"raise");
  assert.equal(g.groups[0].count,3);
  assert.deepEqual(b.position.toArray(),[1,2,3]);
  assert.equal(a.material.color.getHex(),0x00ff00);
  assert.deepEqual(Array.from(a.material.map.image.data),[230,10,33,255]);
  assert.deepEqual(a.material.map.offset.toArray(),[.1,.2]);
  assert.equal(find("sun").target,find("aim"));
  assert.equal(find("sun").shadow.bias,-.002);
  assert.equal(find("sun").shadow.mapSize.x,128);
  assert.equal(find("panel").width,4);
  assert.deepEqual(find("probe").sh.coefficients[0].toArray(),[1,2,3]);
  assert.equal(find("camera").fov,53);
  assert.equal(find("boxes").count,2);
  assert.equal(find("boxes").instanceMatrix.array[28],4);
  assert.equal(find("boxes").instanceColor.getX(1),1);
  assert.equal(find("skin").skeleton.bones[1],find("hand"));
  assert.equal(find("slice").geometry.attributes.position.count,3);
  assert.equal(find("rail").geometry.attributes.position.count,63);
  assert.equal(find("form").geometry.parameters.options.extrudePath.getPoint(.5).z,1);
  assert.equal(scene.background.getHex(),0x102040);
  assert.equal(scene.fog.near,2);
  assert.equal(scene.animations[0].tracks[0].values[1],4);
}

const json = document(A), loader = new A.ObjectLoader();
let loaded;
const scene = loader.parse(json,x=>{ loaded = x; });
assert.equal(loaded,scene);
verify(scene);
verify(await loader.parseAsync(json));
verify(await loader.loadAsync("data:application/json,"+encodeURIComponent(JSON.stringify(json))));
const layers = new A.DataArrayTexture(new Uint8Array([1,2,3,4,5,6,7,8]),1,1,2);
layers.addLayerUpdate(1);
const clone = layers.clone();
assert.notEqual(clone.uuid,layers.uuid);
assert.equal(clone.source,layers.source);
clone.clearLayerUpdates();
assert.equal(layers.layerUpdates.size,1);
assert.throws(()=>layers.addLayerUpdate(2),RangeError);
const paintArray = new A.ShaderMaterial({uniforms:{atlas:{value:layers}}});
const copy = loader.parse(JSON.parse(JSON.stringify(new A.Mesh(new A.PlaneGeometry(),paintArray))));
assert.equal(copy.material.uniforms.atlas.value.isDataArrayTexture,true);
assert.deepEqual(copy.material.uniforms.atlas.value.image.data,layers.image.data);
const target = new A.WebGLArrayRenderTarget(2,2,6,{count:2});
const second = target.clone();
second.setSize(4,2,3);
assert.equal(second.textures[1].image.depth,3);
assert.equal(target.texture.image.depth,6);
const raw = new A.BufferGeometryLoader().parse(json.geometries[0]);
assert.equal(raw.attributes.position.data,raw.attributes.uv.data);
const malformed = {data:{attributes:{position:{itemSize:3,type:"constructor",array:[]}}}};
assert.throws(()=>new A.BufferGeometryLoader().parse(malformed),/Unknown array type/);
const shade = new A.RawShaderMaterial({
  uniforms:{col:{value:new A.Color(0x102040)},dir:{value:new A.Vector3(1,2,3)}},
});
const parsed = new A.MaterialLoader().parse(shade.toJSON());
assert.equal(parsed.uniforms.col.value.getHex(),0x102040);
assert.deepEqual(parsed.uniforms.dir.value.toArray(),[1,2,3]);
assert.notEqual(shade.clone().uuid,shade.uuid);
if (process.env.THREE_BUILD) {
  const T = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.module.js")).href);
  verify(loader.parse(document(T)));
  verify(new T.ObjectLoader().parse(json));
  console.log("Bidirectional scene interchange passed against Three.js r" + T.REVISION);
}
console.log("Scene loading, shared resources, interleaving, morphs, rig and materials passed.");
