// Measure the same two shader layouts on each backend. Browser counts
// are observed at the GPU API. Native counts use the C++ upload boundary.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "./serve.mjs";
import { inPage } from "../tests/page.mjs";
import { grab, onMac } from "../tests/mac.mjs";

function summarize(backend,result) {
  if (typeof result==="string") throw Error(result);
  const {first,frames,edit,clean,pixel,error}=result;
  const times=frames.map(f=>f.ms).sort((a,b)=>a-b);
  const median=(times[5]+times[6])/2;
  const perFrame=frames.reduce((sum,f)=>sum+f.bytes,0)/frames.length;
  const summary={
    backend,draws:2,frames:frames.length,firstBytes:first.bytes,
    bytesPerUnchangedFrame:perFrame,dirtyBytes:edit.bytes,followingBytes:clean.bytes,
    medianFrameMs:+median.toFixed(2),minFrameMs:+times[0].toFixed(2),maxFrameMs:+times.at(-1).toFixed(2),
  };
  console.log(JSON.stringify(summary));
  assert.deepEqual(pixel,[255,0,0,255],backend);
  assert.equal(error,0,backend);
  assert.equal(first.bytes,38000000,backend);
  assert.ok(frames.every(f=>f.bytes===0),backend);
  assert.equal(edit.bytes,19000000,backend);
  assert.equal(clean.bytes,0,backend);
}

const server=serve(), failures=[];
await once(server,"listening");
let browser;
try {
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const run=(backend,ref)=>inPage(browser,server,failures,
    "attribute-streams-scenes","benchmark",backend,ref);
  if (process.env.THREE_BUILD)
    summarize("r187 WebGL2",await run("WebGLRenderer",process.env.THREE_BUILD));
  summarize("WebGL2",await run("WebGLRenderer"));
  summarize("WebGPU",await run("WebGPURenderer"));
  assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  server.close();
}
if (!process.env.WEB_ONLY) {
  const result=await onMac("attribute-bench",`import * as T from "three";
    import {benchmark} from "./tests/attribute-streams-scenes.js";
    ${grab}
    benchmark(T,"native",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`);
  summarize(process.platform==="darwin" ? "Metal" : "GLES3",result);
}
