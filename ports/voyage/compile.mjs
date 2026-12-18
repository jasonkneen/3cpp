import { chromium } from "playwright-core";
import fs from "node:fs";
import { check } from "./flight.mjs";
let s = await (
  await fetch("http://127.0.0.1:4774/assets/index-B3tbtvxh.js")
).text();
check(s);
const ins =
  `let seenBW=new Set(),idsBW={}; for(let [name,wrap] of Object.entries({Q,rI,QF,$F,eI,Gy,Lr,Fw,zr,$a})){const tag=x=>{x.bw=name+(idsBW[name]=(idsBW[name]||0)+1);if(name==="Lr")x.textures.forEach((t,i)=>t.bw=x.bw+"."+i);return x};const W=new Proxy(wrap,{apply(f,t,a){return tag(Reflect.apply(f,t,a))},construct(f,a){return tag(Reflect.construct(f,a))}});switch(name){` +
  ["Q", "rI", "QF", "$F", "eI", "Gy", "Lr", "Fw", "zr", "$a"]
    .map((x) => 'case "' + x + '":' + x + "=W;break;")
    .join("") +
  "}};";
s = s.slice(0, 1407886) + ins + s.slice(1407886);
s =
  "window.captureBW={};" +
  fs.readFileSync(new URL("record.js", import.meta.url), "utf8") +
  s;
s = s
  .replace("}draw(e){let{object:", "}draw(e){recordBW(e);let{object:")
  .replace(
    "r.transformFeedbackVaryings(o,u,r.SEPARATE_ATTRIBS)",
    '(window.captureBW["kernel"+a.code.length]={vs:a.code,outputs:u},r.transformFeedbackVaryings(o,u,r.SEPARATE_ATTRIBS))',
  );
s = s
  .replace("if(T&&C&&h.backend===`webgpu`)", "if(T&&C)")
  .replace(
    "}_completeCompile(e,t){let",
    "}_completeCompile(e,t){if(e.material)recordBW(e);let",
  );
s = s.replace(
  "t.render(r,i)},over(e)",
  "r.traverse(o=>{o.visible=true;o.frustumCulled=false;if(o.isInstancedMesh&&!o.count)o.count=1});t.render(r,i)},over(e)",
);
s = s.replace(
  "return{draw:ge,chart:me,dispose:f}",
  "pe??=fe();m.setRenderTarget(null);await m.compileAsync(pe.quad,pe.quad.camera);return{draw:ge,chart:me,dispose:f}",
);
s = s.replace("prefilter(t){r.value<=c||", "prefilter(t){false||");
s = s.replace(
  "e.flash.value<1e-4||e.center.value.distanceToSquared(e.bolt.value)>2401||",
  "false||",
);
let b = await chromium.launch({ channel: "chrome" });
try {
  let p = await b.newPage({ viewport: { width: 800, height: 490 } });
  p.on("pageerror", (e) => console.log(e.stack.slice(0, 350)));
  p.on("console", (m) => {
    if (m.text().startsWith("PROBE")) console.log(m.text().slice(5));
  });
  await p.route("**/*", (r) =>
    r.request().url().endsWith("index-B3tbtvxh.js")
      ? r.fulfill({ contentType: "text/javascript", body: s })
      : r.request().url().startsWith("http://127.0.0.1:4774/")
        ? r.continue()
        : r.abort(),
  );
  await p.goto("http://127.0.0.1:4774/?backend=webgl&maxpixels=180000", {
    waitUntil: "domcontentloaded",
  });
  for (let i = 0; i < 140; i++) {
    await p.waitForTimeout(1000);
    const keys = await p.evaluate(() => Object.keys(window.captureBW || {}));
    if (i % 10 === 5)
      console.log(
        i,
        keys.length,
        Array.from({ length: 39 }, (_, i) => "Gy" + (i + 1)).filter(
          (k) => !keys.includes(k),
        ),
      );
    if (keys.length >= 42) break;
  }
  const data = await p.evaluate(() => window.captureBW);
  for (const k of [
    "kernel326852",
    "kernel226986",
    "present",
    ...Array.from({ length: 39 }, (_, i) => "Gy" + (i + 1)),
  ])
    if (!data[k]) throw Error("Missing program " + k);
  fs.mkdirSync(".local", { recursive: true });
  fs.writeFileSync(".local/voyage.json", JSON.stringify(data));
} finally {
  await b.close();
}
