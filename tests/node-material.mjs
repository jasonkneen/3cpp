import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as T from "../dist/3cpp.js";
import { compareScenes } from "./gpu-reference.mjs";

function probe(A) {
  const texture=new A.Texture(), material=new A.MeshBasicNodeMaterial({map:texture});
  const geometry=new A.BoxGeometry();
  const mesh=new A.Mesh(geometry,material),scene=new A.Scene().add(mesh);
  let mrt=null,target=null;
  const canvas={}, light=new A.SpotLight();
  light.castShadow=true;
  const renderer={getMRT:()=>mrt,getRenderTarget:()=>target,getOutputRenderTarget:()=>null,getCanvasTarget:()=>canvas};
  const frame={renderer,renderId:1};
  const context={width:16,height:16};
  const observer=new A.NodeMaterialObserver({object:mesh,material,context:{}});
  const attributes={disposeVersion:0,has:()=>true};
  const item={renderer,scene,geometry,object:mesh,material,context,bundle:null,
    lightsNode:{getBuiltinLights:()=>[light]},_geometries:{attributes},
    getVertexBuffers:()=>[geometry.attributes.position],getIndex:()=>geometry.index};
  const other={...item,object:new A.Mesh(geometry,material)};
  const log=[];
  const test=(which=item)=>log.push(observer.needsRefresh(which,frame));
  test();test();test();test(other);test(other);
  function change(fn) { frame.renderId++;fn();test();test(other);test(); }
  change(()=>material.color.set(0x00ff00));
  change(()=>texture.offset.x=.25);
  change(()=>texture.needsUpdate=true);
  change(()=>texture.dispose());
  change(()=>geometry.attributes.position.needsUpdate=true);
  change(()=>geometry.setDrawRange(0,3));
  change(()=>geometry.dispose());
  change(()=>context.height=24);
  change(()=>mesh.matrixWorld.makeTranslation(1,0,0));
  change(()=>light.shadow.mapSize.set(32,32));
  change(()=>target={});
  change(()=>attributes.disposeVersion++);
  change(()=>mrt={has:key=>key==="velocity"});
  mrt=null;
  change(()=>mesh.static=true);
  const dynamic=new A.InstancedMesh(geometry,material,2);
  const initial=observer.hasDynamicInstancing(dynamic);
  dynamic.instanceMatrix.setUsage(A.DynamicDrawUsage);
  assert.equal(observer.hasDynamicInstancing(dynamic),true);
  assert.equal(observer.containsNode({material,context:{getAO:()=>0}}),true);
  assert.equal(observer.containsNode({material:{colorNode:A.TSL.vec3(1)},context:{}}),true);
  assert.equal(observer.hasNode,false);
  return {log,initial,keys:observer.refreshUniforms};
}
const result=probe(T);
assert.deepEqual(result.log.slice(0,8),[2,1,0,2,0,2,2,0]);
assert.equal(result.initial,false);
assert.throws(()=>new T.NodeMaterialInstance(new T.Material()),TypeError);
const material=new T.MeshBasicNodeMaterial({colorNode:T.TSL.vec3(1)});
const instance=new T.NodeMaterialInstance(material);
const builder=new T.NodeBuilder(false,[],{material:instance});
assert(instance.build(builder).colorNode);
assert(material.setupObserver(builder).hasNode);
assert.equal(instance instanceof T.NodeMaterial,false);
if (process.env.THREE_BUILD) {
  const A=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(result,probe(A));
}
await compareScenes("node-material",{
  original:[255,0,0,0,255,0],live:[0,0,255,0,255,0],replaced:[255,255,0,255,0,255],
  identity:[1,1,1,1,1,1,1],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_MATERIAL,tolerance:0});

const dash=[1,1,0,0,1,1,0,0,1,1,0,0,1,1,0,0];
const inverse=dash.map(v=>1-v);
await compareScenes("node-material",{
  anchored:[32,26,55,37,288],rotated:[26,8,37,31,288],scaled:[20,20,43,31,288],
  offset:[14,20,37,31,288],near:[26,29,37,34,72],
  fixed:[20,26,43,37,288],far:[20,26,43,37,288],classic:[20,26,43,37,288],
  dash,inverse,dense:[0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1],
  short:[1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],defaults:inverse,
  half:[255,255,255,255,127,127],solid:[255,255,255,255,0,0],open:[255,255,255,255,255,255],
},{measure:"variants",reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_MATERIAL});

await compareScenes("node-material",{
  off:[0,0,0,0,0,0],backlit:[153,51,20,153,51,20],oblique:[56,98,21,56,98,21],
  gradient:[9,16,3,26,46,10],lit:[3,6,3,4,7,3],point:[10,17,4,23,40,9],
  attenuated:[5,9,2,11,20,4],disabled:[0,0,0,0,0,0],
},{measure:"scattering",reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_MATERIAL});
