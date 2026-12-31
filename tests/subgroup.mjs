import assert from "node:assert/strict";
import {once} from "node:events";
import {chromium} from "playwright-core";
import {serve} from "../tools/serve.mjs";
import {grab,onMac} from "./mac.mjs";
import {inPage} from "./page.mjs";

const server=serve(), failures=[];
await once(server,"listening");
let browser;
async function check(name,run) {
  const values=await run("measure");
  if (values.unsupported) {
    assert.ok(!process.env.REQUIRE_SUBGROUPS,name+" has no subgroup feature");
    console.log(name+" has no subgroup feature, skipping hardware checks");
    return;
  }
  assert.equal(typeof values,"object",String(values).slice(0,400));
  assert.deepEqual(values.wrong,[],name);
  const {size,count,groups,guard}=values;
  assert.ok(size>=4 && size<=128 && !(size&(size-1)));
  assert.equal(count,140);
  assert.equal(groups,Math.ceil(128/size)+Math.ceil(12/size));
  assert.equal(guard,0xdeadbeef);
  const white=[255,255,255];
  assert.deepEqual(await run("pixels"),{left:white,center:white,right:white},name);
  console.log(name,size,"lanes,",groups,"subgroups,",count,"invocations, guard and fragment tests passed");
}
try {
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  await check("WebGPU",method=>inPage(browser,server,failures,"subgroup-scenes",method,"WebGPURenderer"));
  assert.deepEqual(failures,[]);
  if (process.platform==="darwin" && !process.env.WEB_ONLY)
    await check("Metal",method=>onMac("subgroup-"+method,`import * as T from "three";
      import {${method} as measure} from "./tests/subgroup-scenes.js";
      ${grab}
      measure(T,"WebGPURenderer",grab).then(report,e=>report(String(e)+"\\n"+e.stack));`));
} finally {
  await browser?.close();
  server.close();
}
