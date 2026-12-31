import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serve } from "../tools/serve.mjs";
import { inPage } from "./page.mjs";
import { grab, onMac } from "./mac.mjs";

// Captured in a separate browser context with Three.js r187 WebGPURenderer.
const expected = {
  promotion:[64,128,191],
  chainedInt:[64,128,191],chainedUint:[191,64,0],chainedBool:[0,255,0],
  chainedColor:[64,128,191],chainedArray:[64,191,128],chainedRange:[64,96,191],
  chainedRefraction:[0,0,255],chainedAssign:[64,128,191],
  ordering:[79,0,51], edits:[229,64,178], normal:[180,180,0], euler:[0,0,128],
  uv:[128,191,159], equirect:[77,178,255], osc:[167,102,0], curve:[46,104,193],
  bytes:[26,77,179], bits:[96,247,48], pcg:[8,251,50], ortho:[128,128,255],
  overlay:[28,150,152], burn:[0,44,0], dodge:[66,255,248], screen:[109,211,203],
  over:[70,163,90], alpha:[46,107,186], oetf:[118,173,222], eotf:[7,38,125],
  hue:[62,83,193], vibrance:[28,97,186], saturation:[73,103,143], cdl:[58,91,139],
  linear:[24,138,255], reinhard:[22,89,174], cineon:[28,133,212], acesFilmic:[82,151,230],
  agx:[70,130,211], neutral:[42,86,246], exposure:[27,103,186], output:[119,155,176],
  localArray:[178,140,102], struct:[26,51,77], buffer:[102,26,140],
  switch:[0,153,0], loop:[153,153,153], override:[128,64,159],
  isolate:[64,32,96], nestedOverride:[32,16,64],
  explicitLevel:[75,65,55], derivatives:[75,65,55], texelOffset:[225,215,205],
  gather:[125,225,75], resample:[125,115,105], customUV:[25,15,5],
  mipCount:[128,128,128], bicubic:[145,135,125],
  volumeLevel:[125,115,105], volumeLoad:[225,215,205], volumeNormal:[0,0,255], bias:[75,65,55],
  mxRamp:[80,129,107], mxRotate:[119,116,182], mxPlace:[87,152,93], mxMath:[191,66,71],
  mxSelect:[178,178,10], mxHSV:[145,182,186], mxRGB:[161,186,89], mxNormal:[83,128,247],
  perlin2:[145,107,173], perlin3:[126,151,142], perlin4:[141,97,145], cell2:[207,162,133],
  cell3:[64,74,200], cells:[161,162,126], fbm2:[154,135,66], fbm3:[135,142,66],
  worley2:[12,172,236], worley3:[78,203,240], worleyMetric:[18,209,255], worleyStyle:[64,74,200],
  worleyFloat:[8,162,163], unified2:[152,161,37], unified3:[126,162,163], unifiedFractal:[149,126,185],
  lambert:[21,42,58], ggxFactors:[114,124,197], anisotropicVisibility:[130,130,130],
  fresnel:[80,107,143], inverseFresnel:[55,126,177], ggx:[4,14,27], eon:[64,134,188],
  eonSmooth:[63,127,173], eonAlbedo:[61,126,176], dfg:[212,2,65], environmentBRDF:[15,47,89],
  attenuation:[168,41,0], pointDirection:[179,36,179], pointColor:[29,58,80],
  roughnessFloor:[11,0,138], harmonics:[41,52,44],
  ltcUV:[138,68,0],ltcPanel:[119,119,119],ltcSkew:[80,80,80],
  ltcClipped:[92,92,92],ltcVolume:[119,119,119],ltcBack:[0,0,0],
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
  // A failed pipeline may leave a perfectly plausible previous frame.
  assert.deepEqual(failures,[]);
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
