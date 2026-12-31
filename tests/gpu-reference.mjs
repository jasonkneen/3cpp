import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { grab, onMac } from "./mac.mjs";

// Expected bytes are always checked, even on machines with no external
// reference installation. Optional comparisons load r187 in a separate page.
export async function compareScenes(name, expected, {measure="measure",
  reference="WebGLRenderer", tolerance=2, print=false, compute=false, webgpuOnly=false, glExpected}={}) {
  const server = serve(), failures = [];
  await once(server,"listening");
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
    const run = (backend,ref) => inPage(browser,server,failures,name+"-scenes",measure,backend,ref);
    const all = {};
    if (process.env.THREE_BUILD && reference) all.r187 = await run(reference,process.env.THREE_BUILD);
    if (process.env.THREE_BUILD && glExpected && reference==="WebGPURenderer")
      all.r187GL=await run("WebGLRenderer",process.env.THREE_BUILD);
    if (!compute && !webgpuOnly) all.gl = await run("WebGLRenderer");
    all.gpu = await run("WebGPURenderer");
    if (!process.env.WEB_ONLY && !webgpuOnly) all.native = await onMac(name+"-"+measure,`import * as T from "three";
      import { ${measure} as measure } from "./tests/${name}-scenes.js";
      ${grab}
      measure(T,"${compute ? "WebGPURenderer" : "WebGLRenderer"}",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`);
    if (print) console.log(JSON.stringify(all));
    for (const [backend,actual] of Object.entries(all)) {
      if (typeof actual === "string") throw new Error(backend+" "+actual);
      assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(),backend);
      let maximum = 0;
      const classic=backend==="gl" || backend==="r187GL" || (backend==="native" && !compute);
      let baseline=backend==="r187" ? expected : all.r187 ?? expected;
      if (classic && glExpected) {
        baseline={...expected,...glExpected};
        if (backend!=="r187GL" && all.r187GL) baseline=all.r187GL;
      }
      for (const [key,bytes] of Object.entries(baseline)) {
        const values = actual[key];
        assert.equal(values.length,bytes.length,backend+" "+key);
        const diff = Math.max(...bytes.map((v,i)=>Math.abs(v-values[i])));
        if (!Number.isFinite(diff) || diff>tolerance)
          failures.push(backend+" "+key+" got "+values+" expected "+bytes);
        maximum = Math.max(maximum,diff);
      }
      console.log(backend,Object.keys(actual).length,name,measure,"tests, maximum channel delta",maximum);
    }
    assert.deepEqual(failures,[]);
  } finally {
    await browser?.close();
    server.close();
  }
}
