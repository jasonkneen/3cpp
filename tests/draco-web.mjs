import {once} from "node:events";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import {chromium} from "playwright-core";
import {serve} from "../tools/serve.mjs";
import {dracoModel,glb} from "./glb.mjs";

// Six separate views in a single file. Transferring the original backing
// store for the first primitive would detach the remaining five views.
const src=await dracoModel([-1,-1,0,1,-1,0,0,1,0],[0,1,2],{
  COLOR_0:{data:[255,64,16,255,64,16,255,64,16],size:3,type:5121,normalized:true},
});
const length=new DataView(src).getUint32(12,true);
const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(src,20,length)));
const data=new Uint8Array(src,28+length,doc.bufferViews[0].byteLength);
const parts=Array.from({length:6},(_,i)=>{
  const p=structuredClone(doc.meshes[0].primitives[0]);
  p.material=0;
  p.extensions.KHR_draco_mesh_compression.bufferView=i;
  return p;
});
const batch=glb({extensionsRequired:doc.extensionsRequired,accessors:doc.accessors,
  nodes:doc.nodes,scenes:doc.scenes,meshes:[{primitives:parts}],
  materials:[{extensions:{KHR_materials_unlit:{}}}],
},parts.map(()=>({data})));

const server=serve();
await once(server,"listening");
let browser;
try {
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  const origin="http://127.0.0.1:"+server.address().port;
  for (const blocked of [false,true]) {
    const page=await browser.newPage();
    const failures=[],requests=[];
    page.on("pageerror",e=>failures.push(e.message));
    page.on("console",m=>{if (m.type()==="error") failures.push(m.text());});
    page.on("request",r=>requests.push(r.url()));
    await page.route("**/batch.glb",route=>route.fulfill({body:Buffer.from(batch)}));
    await page.route("**/mesh.drc",route=>route.fulfill({path:resolve("node_modules/draco3dgltf/bunny.drc")}));
    await page.route("**/addons/loaders/*.js",route=>route.fulfill({
      contentType:"text/javascript",path:resolve("dist"+new URL(route.request().url()).pathname),
    }));
    await page.goto(origin+"/gl-matrix.LICENSE");
    const out=await page.evaluate(async blocked=>{
      const T=await import("/3cpp.js");
      const {DRACOLoader,DRACO_GLTF_CONFIG}=await import("/addons/loaders/DRACOLoader.js");
      const {GLTFLoader}=await import("/addons/loaders/GLTFLoader.js");
      const Original=globalThis.Worker;
      let spawned=0,active=0,peak=0,ran=0;
      globalThis.Worker=class extends Original {
        constructor(url,options) {
          if (blocked) throw Error("workers disabled for this page");
          super(url,options);
          if (options?.name==="3cpp Draco") {
            spawned++;
            peak=Math.max(peak,++active);
            this.addEventListener("message",()=>ran++);
          }
        }
        terminate(){ active--;super.terminate(); }
      };
      const d=new DRACOLoader().setWorkerLimit(2).setDecoderPath(DRACO_GLTF_CONFIG)
        .setPath("/assets/").setDecoderPath("https://unused.invalid/libs/draco/").preload();
      const g=new GLTFLoader().setDRACOLoader(d);
      const {scene}=await g.loadAsync("/assets/batch.glb");
      const meshes=[];
      scene.traverse(o=>{if(o.isMesh) meshes.push(o.geometry.index.count);});
      const n=32,pixels=[];
      for (const Renderer of [T.WebGLRenderer,T.WebGPURenderer]) {
        const r=new Renderer({antialias:false,preserveDrawingBuffer:true});
        await r.init?.();
        r.setSize(n,n);
        r.outputColorSpace=T.LinearSRGBColorSpace;
        const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
        camera.position.z=2;
        r.render(scene,camera);
        const copy=document.createElement("canvas");
        copy.width=copy.height=n;
        const ctx=copy.getContext("2d");
        ctx.drawImage(r.domElement,0,0);
        pixels.push(Array.from(ctx.getImageData(16,16,1,1).data));
        r.dispose();
      }
      const corrupt=await d.parse(new Uint8Array([0,1,2])).then(()=>false,e=>/Draco/.test(e.message));
      d.setWorkerLimit(1);
      const sample=await d.loadAsync("mesh.drc");
      const used=active;
      const buf=await (await fetch("/assets/mesh.drc")).arrayBuffer();
      const pending=[d.parse(buf),d.parse(buf)].map(p=>p.then(()=>false,e=>/disposed/.test(e.message)));
      d.dispose();
      const disposed=await Promise.all(pending);
      globalThis.Worker=Original;
      return {meshes,pixels,corrupt,vertices:sample.attributes.position.count,spawned,peak,
        ran,active,used,disposed,retained:buf.byteLength};
    },blocked);
    assert.deepEqual(failures,[]);
    assert.deepEqual(out.meshes,[3,3,3,3,3,3]);
    assert.deepEqual(out.pixels,[[255,64,16,255],[255,64,16,255]]);
    assert.equal(out.vertices,34834);
    assert.equal(out.corrupt,true);
    assert.equal(out.retained,120867);
    assert.equal(out.peak,blocked ? 0 : 2);
    assert.equal(out.spawned,out.peak);
    assert.equal(out.used,blocked ? 0 : 1);
    assert.equal(out.ran,blocked ? 0 : 8);
    if (!blocked) assert.deepEqual(out.disposed,[true,true]);
    assert.equal(out.active,0);
    assert.equal(requests.filter(x=>x.endsWith("/draco_decoder_gltf.wasm")).length,1);
    assert.deepEqual(requests.filter(x=>!x.startsWith(origin+"/") && !x.startsWith("blob:"+origin+"/")),[]);
    console.log(blocked ? "Workers blocked" : "Worker pool",out);
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
}
