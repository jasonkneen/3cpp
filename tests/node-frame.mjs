import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as T from "../dist/3cpp.js";
import { compareScenes } from "./gpu-reference.mjs";

function lifecycle(A) {
  const frame = new A.NodeFrame(), node = new A.Node(), events = [];
  const cache = new A.NodeCache(), child = new A.NodeCache(cache);
  cache.setData(node,12);
  const value = child.getData(node);
  child.setData(node,34);
  frame.update();
  node.updateBeforeType = "frame";
  node.updateAfterType = "render";
  node.updateType = "object";
  node.updateBefore = ()=>events.push(1);
  node.update = ()=>events.push(2);
  node.updateAfter = ()=>events.push(3);
  for (const render of [1,1,2]) {
    frame.renderId=render;
    frame.updateBeforeNode(node);
    frame.updateNode(node);
    frame.updateAfterNode(node);
  }
  const uniform = new A.UniformNode(1,"float");
  const proxy = new A.NodeUniform("data","float",uniform);
  proxy.value = 2;
  return {events,cache:[value,cache.getData(node),child.getData(node)],
    proxy:[uniform.value,proxy.value,proxy.groupNode===uniform.groupNode,proxy.id===uniform.id]};
}
assert.deepEqual(lifecycle(T),{events:[1,2,3,2,2,3],cache:[12,12,34],proxy:[2,2,true,true]});
if (process.env.THREE_BUILD) {
  const A = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(lifecycle(T),lifecycle(A));
}
const order = [1,2,3,4,5,6,7,3,6,7];
await compareScenes("node-frame",{
  log:[...order,...order], frames:[1,2], renders:[1,2], times:[1,1],
  first:[64,255,64,191,255,64], second:[64,255,128,191,255,128],
  words:[255,255,255,255,255,255],changed:[0,255,255,0,255,255],
  pipeline:[1,2,3,4,1,2,3,4],
},{reference:false,tolerance:0,print:!!process.env.PRINT_FRAME});

await compareScenes("node-frame",{
  binding:[1,1,1],raw:[1,0,1],color:[64,128,191],events:[1,2,3,4,5,6],
},{measure:"inspector",reference:"WebGPURenderer",tolerance:0,print:!!process.env.PRINT_FRAME});
