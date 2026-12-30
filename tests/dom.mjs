import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";

const server = serve();
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const failures = [], r = [255,0,0], g = [0,255,0];
  for (const backend of ["WebGLRenderer","WebGPURenderer"]) {
    const result = await inPage(browser,server,failures,"dom-scenes","measure",backend);
    console.log(backend,JSON.stringify(result));
    assert.deepEqual(failures,[]);
    if (result.video) assert.deepEqual(result.video,[r,g]);
    delete result.video;
    assert.deepEqual(result,{before:[r,r],after:[g,g],detached:true,regular:[r,g],reversed:[g,r],image:[r,g],leaked:0});
  }
} finally {
  await browser?.close();
  server.close();
}
