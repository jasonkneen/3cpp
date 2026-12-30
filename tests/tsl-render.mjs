import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { grab, onMac } from "./mac.mjs";

// Captured in a separate browser context with Three.js r187 WebGPURenderer.
const expected = {
  ordering:[79,0,51], edits:[229,64,178], normal:[180,180,0], euler:[0,0,128],
  uv:[128,191,159], equirect:[77,178,255], osc:[167,102,0], curve:[46,104,193],
  bytes:[26,77,179], bits:[96,247,48], pcg:[8,251,50], ortho:[128,128,255],
};
const server = serve(), failures = [];
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const run = (backend,reference) => inPage(browser,server,failures,"tsl-render-scenes","measure",backend,reference);
  const all = {};
  if (process.env.THREE_BUILD) all.r187 = await run("WebGPURenderer",process.env.THREE_BUILD);
  all.gl = await run("WebGLRenderer");
  all.gpu = await run("WebGPURenderer");
  if (!process.env.WEB_ONLY) all.native = await onMac("tsl-render",`import * as T from "three";
    import { measure } from "./tests/tsl-render-scenes.js";
    ${grab}
    measure(T,"WebGLRenderer",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`);
  if (process.env.PRINT_TSL_PIXELS) console.log(JSON.stringify(all));
  for (const [backend,actual] of Object.entries(all)) {
    assert.deepEqual(Object.keys(actual),Object.keys(expected),backend);
    let maximum = 0;
    const baseline = backend === "r187" ? expected : all.r187 ?? expected;
    for (const [name,rgb] of Object.entries(baseline)) {
      const have = actual[name];
      const delta = Math.max(...rgb.map((v,i)=>Math.abs(have[i]-v)));
      maximum = Math.max(maximum,delta);
      if (!Number.isFinite(delta) || delta>1)
        failures.push(backend+" "+name+" got "+have+" expected "+rgb);
    }
    console.log(backend,Object.keys(actual).length,"TSL pixel checks, maximum channel delta",maximum);
  }
  assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  server.close();
}
