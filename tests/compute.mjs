import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { grab, onMac } from "./mac.mjs";
import { inPage } from "./page.mjs";

const server = serve(), failures = [];
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const result = await inPage(browser,server,failures,"compute-scenes","measure","WebGPURenderer");
  const k = [0,0,0], r = [255,0,0], g = [0,255,0], b = [0,0,255];
  assert.deepEqual(failures,[]);
  const expected = {
    publicTSL:[1,1,0,255,0],inspection:[1,2,4,3,2,4],backend:"webgpu", init:1, length:258, guard:-1, wrong:-1, partial:[512,514],
    left:[r,k], right:[k,r], hostUnchanged:true, positions:true, range:true,
    functions:[1,3,5,7], noise:[152,161,37],
    timing:[true,1,1,1,2,3,4,3,4,1,2,3,4],
    records:[3,6,1,12,2,4,0,4,9,12,2,28,6,8,1,4,15,18,3,52,10,12,2,4],
    changedBuffer:9, control:[6,6,10,9,3,0],
    swaps:[8,7,6,5,4,3,2,1,0,0,0,13,12,0,0,0],
    totals:[36,55,13],
    atomics:[7,7,-5,-8,17,25,9,10,52],
    packed:[0x0080ff7f,0xffff0100,0x7fff8001,0xffff,32514,130051,32,32,
      0xbf800000,0x3f800000,0xbf800000,0x3e800000],
    image:[r,g], load:[b,g], layers:[b,g],
  };
  assert.deepEqual(result,expected);
  console.log("WebGPU compute passed. Buffer writes, bounds, draw streams, readback and storage images.");
  if (process.platform === "darwin" && !process.env.WEB_ONLY) {
    const native = await onMac("compute",`import * as T from "three/webgpu";
      import * as S from "three/tsl";
      globalThis.__publicTSL=S;
      import { measure } from "./tests/compute-scenes.js";
      ${grab}
      measure(T,"WebGPURenderer",grab).then(report, e => report(String(e) + "\\n" + e.stack));`);
    assert.deepEqual(native,{...expected,backend:"metal"});
    console.log("Metal compute matched the same results.");
  }
} finally {
  await browser?.close();
  server.close();
}
