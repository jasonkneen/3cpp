import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { grab, onMac } from "./mac.mjs";

const w = [255,255,255], k = [0,0,0], r = [255,0,0], g = [0,255,0];
const lit = [219,219,219];
const shift = [[w,k],[k,w],[w,k],[w,k]];
const expected = {
  cameraDepth:{colors:[g,g],culled:2},
  multiView:{calls:2,frames:1,views:[k,r,g,k],restored:[w,w]},
  loaded:[r,g], relative:shift, absolute:shift,
  morphCopies: {result:[w,k,k,w],calls:1},
  animated: {rest:[w,k,k],morphed:[k,w,k],bent:[k,k,w],uploads:1},
  blocks:{levels:[r,g],...(process.env.REQUIRE_BC ? {direct:1} : {}),first:[r,[0,0,255]],changed:[r,g],faces:[[0,0,255],g],fallback:[g]},
  arrayLayers:{first:[r,g], changed:[r,[0,0,255]], dirty:0, graph:[r,[0,0,255]]},
  arrayTarget:[[0,0,255],g],
  patches:{partial:[g,r,g,r,g,g,g,g,r,r,r,g],pending:0,full:[g,g],uploads:3,rejected:1},
  patchVolume:[r,[0,0,255],[0,0,255],r],
  anisotropy:{output:[w],active:1},
  mrt:[r,g], volume:[r,g], lut:[r,[0,255,255]],
  samplerScope:[[255,255,0]],
  graph: {first:[[255,0,255],[0,255,255]],second:[[0,0,255],[0,0,255]],compiled:0},
  graphTexture:[r,g],
  textureTransforms:[[r,g],[g,g],[g,r],[r,r]],
  coverage:{stable:1,partial:1,dither:1},
  toneMapping:{srgb:[188,137,99],linear:[128,64,32],first:[85,51,28],second:[128,85,51],
    compiled:0,bypass:[128,64,32]},
  graphFunctions:[[102,26,102],[51,13,51]],
  graphMapping:[[64,191,0],[128,128,255]],
  graphMath:[[180,180,128],[128,64,128]],
  graphUV:[[128,191,255],[64,159,179]],
  graphBits:[[51,128,230],[64,191,127]],
  graphTypes:[[77,255,40],[26,51,102]],
  pipeline:{first:[r,[0,0,255]], second:[r,g], linear:[[255,255,0],[255,255,0]], width:48, restored:1},
  areaProbe:[[196,255,0],g,k],
  materials:{normal:[188,188,255],matcap:r,first:r,second:g},
  fxaa:{left:r,right:g,edge:1},
  cubeTarget:[r,g],
  cascadeNode:{near:[k,lit],far:[k,lit],open:[lit,lit]},
  cascade: {near:[k,lit],far:[k,lit],open:[lit,lit]},
};
const failures = [];
const server = serve();
await once(server,"listening");
let browser;
try {
  browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const run = backend => inPage(browser,server,failures,"renderer-parity-scenes","measure",backend);
  const [gl,gpu,native] = await Promise.all([run("WebGLRenderer"),run("WebGPURenderer"),
    onMac("renderer-parity",`import * as T from "three";
    import { measure } from "./tests/renderer-parity-scenes.js";
    ${grab}
    measure(T,"WebGLRenderer",grab).then(report);`),
  ]);
  function compare(label, want, have) {
    if (typeof want === "number") {
      if (!Number.isFinite(have) || Math.abs(want-have) > (want === 1 || !/\/\d+$/.test(label) ? 0 : 2))
        failures.push(label + " got " + have + " expected " + want);
    } else if (!have || typeof have !== "object") failures.push(label + " " + have);
    else for (const key of Object.keys(want)) compare(label + "/" + key, want[key], have[key]);
  }
  for (const [backend, results] of Object.entries({gl,gpu,native})) {
    if (backend === "native" && process.env.WEB_ONLY) continue;
    const before = failures.length;
    compare(backend,expected,results);
    console.log(backend, "BC1 storage", results?.blocks?.direct ? "compressed" : "expanded");
    console.log(backend, Object.keys(expected).length, "render cases,", failures.length-before, "differences");
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures,[]);
