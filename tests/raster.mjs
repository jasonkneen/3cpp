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
  const run = (backend,ref) => inPage(browser,server,failures,"raster-scenes","measure",backend,ref);
  const all = {};
  if (process.env.THREE_BUILD) all.r187 = await run("WebGLRenderer",process.env.THREE_BUILD);
  all.gl = await run("WebGLRenderer");
  all.gpu = await run("WebGPURenderer");
  if (!process.env.WEB_ONLY) all.native = await onMac("raster",`import * as T from "three";
    import { measure } from "./tests/raster-scenes.js";
    ${grab}
    measure(T,"WebGLRenderer",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`);
  const fg = [204,128,77], bg = [51,102,153];
  const expected = {
    sameNever:bg, nearNever:bg, sameAlways:fg, nearAlways:fg, sameLess:bg, nearLess:fg,
    sameLessEqual:fg, nearLessEqual:fg, sameEqual:fg, nearEqual:bg, sameGreaterEqual:fg, nearGreaterEqual:bg,
    sameGreater:bg, nearGreater:bg, sameNotEqual:bg, nearNotEqual:fg,
    biased:fg, unbiased:bg, depthOnly:[0,0,0], hidden:bg,
    No:fg, Normal:[128,115,115], Additive:[153,166,191],
    premulNormal:[128,115,115], premulAdditive:[153,166,191],
    premulSubtractive:[31,77,130], premulMultiply:[46,77,99],
    Add:[255,230,230], Subtract:[153,26,0], ReverseSubtract:[0,0,77],
    Min:[51,102,77], Max:[204,128,153],
    colorA:[89,115,96], colorB:[166,108,115], alpha:[89,108,134], clear:[77,153,230],
  };
  if (process.env.PRINT_RASTER_PIXELS) console.log(JSON.stringify(all));
  for (const [backend,actual] of Object.entries(all)) {
    assert.deepEqual(Object.keys(actual),Object.keys(expected),backend);
    let maximum = 0;
    for (const [key,rgb] of Object.entries(backend === "r187" ? expected : all.r187 ?? expected)) {
      const diff = Math.max(...rgb.map((v,i)=>Math.abs(v-actual[key][i])));
      if (!Number.isFinite(diff) || diff>2) failures.push(backend+" "+key+" got "+actual[key]+" expected "+rgb);
      maximum = Math.max(maximum,diff);
    }
    console.log(backend,Object.keys(actual).length,"raster tests, maximum channel delta",maximum);
  }
  assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  server.close();
}
