// Exercise the shipped WebGL2 build with a fixed upload workload. Include
// readPixels in each measurement so the GPU has to finish both draws.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "./serve.mjs";
import { inPage } from "../tests/page.mjs";

const server=serve(), failures=[];
await once(server,"listening");
let browser;
try {
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const {first,frames,edit,clean,pixel,error}=await inPage(browser,server,failures,
    "attribute-streams-scenes","benchmark","WebGLRenderer");
  const times=frames.map(f=>f.ms).sort((a,b)=>a-b);
  const median=(times[5]+times[6])/2;
  const perFrame=frames.reduce((sum,f)=>sum+f.bytes,0)/frames.length;
  console.log(JSON.stringify({
    backend:"WebGL2",draws:2,frames:frames.length,firstBytes:first.bytes,
    bytesPerUnchangedFrame:perFrame,dirtyBytes:edit.bytes,followingBytes:clean.bytes,
    medianFrameMs:+median.toFixed(2),minFrameMs:times[0],maxFrameMs:times.at(-1),
  },null,2));
  assert.deepEqual(failures,[]);
  assert.deepEqual(pixel,[255,0,0,255]);
  assert.equal(error,0);
  assert.equal(first.bytes,38000000);
  assert.equal(perFrame,0);
  assert.equal(edit.bytes,19000000);
  assert.equal(clean.bytes,0);
} finally {
  await browser?.close();
  server.close();
}
