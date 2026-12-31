import "./engine.mjs";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import draco from "draco3dgltf";
import {DRACOLoader,DRACO_GLTF_CONFIG} from "../src/draco.js";
import {GLTFLoader} from "../src/gltf.js";
import {glb} from "./glb.mjs";
import {onMac} from "./mac.mjs";

const bunny=await readFile(new URL("../node_modules/draco3dgltf/bunny.drc",import.meta.url));
const loader=new DRACOLoader().setDecoderConfig({type:"wasm"})
  .setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2).preload();
const model=await loader.parse(bunny);
assert.deepEqual(Object.keys(model.attributes),["position","normal"]);
assert.equal(model.attributes.position.count,34834);
assert.equal(model.index.count,208353);
assert.equal(loader.path,"");

// Compare every decoded value against Google's independent npm build.
const d=await draco.createDecoderModule({});
const oracle=new d.Decoder(),mesh=new d.Mesh();
assert.ok(oracle.DecodeArrayToMesh(bunny,bunny.length,mesh).ok());
for (const [key,kind] of [["position",d.POSITION],["normal",d.NORMAL],["index",null]]) {
  const attr=kind==null ? model.index : model.attributes[key],array=attr.array;
  const length=kind==null ? 3*mesh.num_faces() : 3*mesh.num_points();
  assert.equal(array.length,length);
  const ptr=d._malloc(array.byteLength);
  try {
    if (kind==null) assert.ok(oracle.GetTrianglesUInt32Array(mesh,array.byteLength,ptr));
    else {
      const a=oracle.GetAttribute(mesh,oracle.GetAttributeId(mesh,kind));
      assert.ok(oracle.GetAttributeDataArrayForAllPoints(mesh,a,d.DT_FLOAT32,array.byteLength,ptr));
    }
    const expected=new array.constructor(d.HEAPU8.buffer,ptr,length);
    for(let i=0;i<length;i++)
      if (array[i]!==expected[i]) assert.fail(key+"["+i+"] "+array[i]+" vs "+expected[i]);
  } finally {
    d._free(ptr);
  }
}
d.destroy(mesh);
d.destroy(oracle);
console.log("All 209004 position/normal components and 208353 indices match the Draco decoder");

// A Draco point cloud has no triangle stream. Named attributes and unique
// IDs take separate paths, including an integer above float's precision.
const e=await draco.createEncoderModule({});
const positions=new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1]);
const colors=new Float32Array([.5,.25,1,.5,.25,1,.5,.25,1,.5,.25,1]);
function encode(points) {
  const geo=points ? new e.PointCloud() : new e.Mesh();
  const builder=points ? new e.PointCloudBuilder() : new e.MeshBuilder();
  const encoder=new e.Encoder(), data=new e.DracoInt8Array();
  try {
    if (!points) builder.AddFacesToMesh(geo,2,new Uint32Array([0,1,2,0,2,3]));
    const position=builder.AddFloatAttribute(geo,e.POSITION,4,3,positions);
    let color,feature;
    if (points) color=builder.AddFloatAttribute(geo,e.COLOR,4,3,colors);
    else {
      color=builder.AddUInt8Attribute(geo,e.COLOR,4,3,Uint8Array.from(Array(4).fill([255,128,64]).flat()));
      builder.SetNormalizedFlagForAttribute(geo,color,true);
      feature=builder.AddUInt32Attribute(geo,e.GENERIC,4,1,new Uint32Array([16777217,3,5,7]));
    }
    const length=points ? encoder.EncodePointCloudToDracoBuffer(geo,false,data)
      : encoder.EncodeMeshToDracoBuffer(geo,data);
    assert.ok(length>0);
    return {position,color,feature,bytes:Uint8Array.from({length},(_,i)=>data.GetValue(i))};
  } finally {
    for (const obj of [data,encoder,builder,geo]) e.destroy(obj);
  }
}
const cloud=encode(true),quad=encode(false);
const envelope=new Uint8Array(cloud.bytes.length+12);
envelope.set(cloud.bytes,7);
const view=envelope.subarray(7,-5);
let callback;
const points=await loader.parse(view,g=>{callback=g;});
assert.strictEqual(points,callback);
assert.equal(points.index,null);
assert.equal(points.attributes.position.count,4);
assert.ok(Math.abs(points.attributes.color.getX(0)-.214041)<.00001);
assert.ok(Math.abs(points.attributes.color.getY(0)-.050876)<.00001);
const linear=await loader.decodeDracoFile(view,null);
assert.equal(linear.attributes.color.getX(0),.5);
const attrs=await loader.decodeGeometry(quad.bytes,{
  attributeIDs:{xyz:quad.position,feature:quad.feature,color:quad.color},
  attributeTypes:{xyz:"Float32Array",feature:Uint32Array,color:"Uint8Array"},useUniqueIDs:true,
});
assert.equal(attrs.attributes.xyz.count,4);
assert.equal(attrs.attributes.color.normalized,true);
assert.deepEqual([...attrs.attributes.color.array.slice(0,3)],[255,128,64]);
assert.deepEqual([...attrs.attributes.feature.array].sort((a,b)=>a-b),[3,5,7,16777217]);
assert.ok(attrs.attributes.feature.array instanceof Uint32Array);
const binary=glb({
  extensionsRequired:["KHR_draco_mesh_compression"],
  accessors:[
    {componentType:5126,type:"VEC3",count:4},
    {componentType:5121,type:"VEC3",normalized:true,count:4},
    {componentType:5125,type:"SCALAR",count:4},
    {componentType:5125,type:"SCALAR",count:6},
  ],
  meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1,_FEATURE_ID_0:2},indices:3,
    extensions:{KHR_draco_mesh_compression:{bufferView:0,attributes:{
      POSITION:quad.position,COLOR_0:quad.color,_FEATURE_ID_0:quad.feature,
    }}},
  }]}],
  nodes:[{mesh:0}],scenes:[{nodes:[0]}],
},[{data:quad.bytes}]);
const gltf=await new GLTFLoader().setDRACOLoader(loader).parseAsync(binary);
const geometry=gltf.scene.children[0].geometry;
assert.ok(Math.abs(geometry.attributes.color.getY(0)-128/255)<1e-6);
assert.equal(geometry.attributes.color.getX(0),1);
assert.equal(Math.max(...geometry.attributes._feature_id_0.array),16777217);

let errors=0;
await loader.parse(Uint8Array.of(0),()=>assert.fail("corrupt model accepted"),()=>errors++);
assert.equal(errors,1);
await assert.rejects(loader.decodeGeometry(view,{attributeIDs:{xyz:999},useUniqueIDs:true}),/Draco attribute/);
await assert.rejects(loader.decodeGeometry(new ArrayBuffer(0)),/Draco buffer/);
assert.throws(()=>loader.setWorkerLimit(0),/worker limit/);
assert.equal(loader.dispose(),loader);
const fetchModule=globalThis.fetch;
let requests=0;
try {
  globalThis.fetch=(...args)=>++requests===1 ? new Response("",{status:503}) : fetchModule(...args);
  await assert.rejects(loader.preload().parse(view),/Draco decoder HTTP 503/);
  const results=await Promise.all([loader.parse(view),loader.parse(bunny)]);
  assert.deepEqual(results.map(g=>g.attributes.position.count),[4,34834]);
  assert.equal(requests,2);
} finally {
  globalThis.fetch=fetchModule;
  loader.dispose();
}

if (!process.env.WEB_ONLY) {
  const actual=await onMac("draco",`
    import {DRACOLoader, DRACO_GLTF_CONFIG} from "three/addons/loaders/DRACOLoader.js";
    import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";
    async function check() {
      const d=new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).preload();
      const [a,b,c]=await Promise.all([d.loadAsync("sample.drc"),d.loadAsync("cloud.drc"),
        new GLTFLoader().setDRACOLoader(d).loadAsync("quad.glb")]);
      d.dispose();
      const g=c.scene.children[0].geometry;
      return [a.attributes.position.count,a.attributes.normal.count,a.index.count,
        b.index,b.attributes.position.count,Math.round(255*b.attributes.color.getX(0)),
        Math.round(255*g.attributes.color.getY(0)),Math.max(...g.attributes._feature_id_0.array)];
    }
    check().then(report,e=>report(String(e)+"\\n"+e.stack));`,{
      files:{"sample.drc":bunny,"cloud.drc":cloud.bytes,"quad.glb":Buffer.from(binary)},
    });
  assert.deepEqual(actual,[34834,34834,208353,null,4,55,128,16777217]);
}
console.log("Standalone Draco meshes, clouds, typed attributes, normalization, retry and disposal passed");
