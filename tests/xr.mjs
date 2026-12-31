import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import * as T from "../dist/3cpp.js";

const c = new T.WebXRController();
const ray = c.getTargetRaySpace(), grip = c.getGripSpace(), hand = c.getHandSpace();
const changes = [];
grip.eventsEnabled = true;
grip.addEventListener("gripUpdated",()=>changes.push("grip"));
for (const type of ["connected","pinchstart","pinchend","disconnected"])
  hand.addEventListener(type,e=>changes.push(e.type));
const input = {handedness:"left",gripSpace:{},targetRaySpace:{}};
const pose = x=>({transform:{matrix:new T.Matrix4().makeTranslation(x,0,0).toArray()}});
const frame = {session:{visibilityState:"visible"},
  getPose:s=>s===input.gripSpace ? {...pose(2),linearVelocity:{x:3,y:4,z:0}} : null,
};
c.connect(input).update(input,frame,{});
assert.equal(grip.hasLinearVelocity,true);
assert.equal(grip.hasAngularVelocity,false);
assert.equal(grip.linearVelocity.length(),5);
assert.equal(ray.position.x,2);
ray.updateMatrixWorld(true);
const cast = new T.Raycaster().setFromXRController(ray);
assert.deepEqual(cast.ray.origin.toArray(),[2,0,0]);
assert.deepEqual(cast.ray.direction.toArray(),[0,0,-1]);
frame.session.visibilityState = "visible-blurred";
c.update(input,frame,{});
assert.equal(ray.visible,false);
assert.equal(grip.visible,false);
delete input.gripSpace;
const fingers = ["index-finger-tip","thumb-tip"].map(jointName=>({jointName}));
input.hand = new Map(fingers.map(j=>[j.jointName,j]));
frame.session.visibilityState = "visible";
for (const d of [.03,.01,.02,.03]) {
  frame.getJointPose = joint=>({...pose(joint===fingers[0] ? d : 0),radius:.008});
  c.update(input,frame,{});
  assert.equal(hand.joints["thumb-tip"].jointRadius,.008);
}
assert.equal(hand.children.length,2);
c.disconnect(input);
assert.deepEqual(changes,["connected","grip","pinchstart","pinchend","disconnected"]);
assert.equal(hand.visible,false);

const server = serve();
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  for (const [backend,run] of [["WebGLRenderer","measure"],["WebGPURenderer","measure"],["WebGPURenderer","forced"]]) {
    const failures = [];
    const result = await inPage(browser,server,failures,"xr-scenes",run,backend);
    console.log(backend,run,JSON.stringify(result));
    assert.deepEqual(failures,[]);
    assert.deepEqual(result,{active:true,events:["connected","select","disconnected"],
      restored:true,left:[255,0,0],right:[0,255,0]});
  }
} finally {
  await browser?.close();
  server.close();
}
