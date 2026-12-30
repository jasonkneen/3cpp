import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { grab, onMac } from "./mac.mjs";

const server = serve(), failures = [];
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const run = (backend,ref) => inPage(browser,server,failures,"stencil-scenes","measure",backend,ref);
  const all = {};
  if (process.env.THREE_BUILD) all.r187 = await run("WebGLRenderer",process.env.THREE_BUILD);
  all.gl = await run("WebGLRenderer");
  all.gpu = await run("WebGPURenderer");
  if (!process.env.WEB_ONLY) all.native = await onMac("stencil",`import * as T from "three";
    import { measure } from "./tests/stencil-scenes.js";
    ${grab}
    measure(T,"WebGLRenderer",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`);
  const left = [255,0,0,0,0,0], right = [0,0,0,255,0,0],
    zero = [0,0,0,0,0,0], red = [255,0,0,255,0,0];
  const expected = {
    Never:zero, Less:zero, Equal:left, LessEqual:left, Greater:right, GreaterEqual:red,
    Always:red, NotEqual:right, Zero:left, Replace:left, Keep:left, Invert:left,
    Increment:left, Decrement:left, IncrementWrap:left, DecrementWrap:left,
    IncrementClamp:left, DecrementClamp:left, bits:left, preserved:[255,0,0,0,255,0],
    failed:left, zfail:left, colorOnly:[0,255,0,0,0,0], disabled:[0,0,255,0,0,255],
    scissor:right, stencilOnly:[0,255,0,0,255,0], target:left, msaa:left, packed:left,
    depthSample:[128,0,0,255,0,0],
  };
  if (process.env.PRINT_STENCIL_PIXELS) console.log(JSON.stringify(all));
  for (const [backend,actual] of Object.entries(all)) {
    assert.deepEqual(Object.keys(actual),Object.keys(expected),backend);
    let maximum = 0;
    for (const [key,rgb] of Object.entries(backend === "r187" ? expected : all.r187 ?? expected)) {
      const diff = Math.max(...rgb.map((v,i)=>Math.abs(v-actual[key][i])));
      if (!Number.isFinite(diff) || diff>2) failures.push(backend+" "+key+" got "+actual[key]+" expected "+rgb);
      maximum = Math.max(maximum,diff);
    }
    console.log(backend,Object.keys(actual).length,"stencil tests, maximum channel delta",maximum);
  }
  assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  server.close();
}
