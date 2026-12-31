// Real browser loading from a nested, minified esbuild application. A
// compiled file existing on disk does not prove its relative WASM URLs work.
import assert from "node:assert/strict";
import {once} from "node:events";
import {access,mkdtemp,rm,symlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {build} from "esbuild";
import {chromium} from "playwright-core";
import {serve} from "../tools/serve.mjs";
import {threePlugin} from "../tools/port-esbuild.mjs";
import {dracoModel} from "./glb.mjs";

const source=`
import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";
import {DRACOLoader,DRACO_GLTF_CONFIG} from "three/examples/jsm/loaders/DRACOLoader.js";
import {WebGPURenderer} from "three/webgpu";
globalThis.result=(async()=>{
  await Promise.resolve();
  const decoder=new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG);
  const renderer=new WebGPURenderer();
  try {
    const {scene}=await new GLTFLoader().setDRACOLoader(decoder).loadAsync("/test.glb");
    await renderer.init();
    return {count:scene.children[0].geometry.index.count,webgpu:renderer.backend.isWebGPUBackend};
  } finally {
    decoder.dispose();
    renderer.dispose();
  }
})().catch(e=>String(e)+"\\n"+e.stack);
`;
const glb=await dracoModel([0,0,0,1,0,0,0,1,0],[0,1,2]);
const dir=await mkdtemp(join(tmpdir(),"3cpp-loader-build-"));
const server=serve();
await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try {
  browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || "chrome"});
  // Exercise a linked worktree with a different directory depth. The
  // metafile's relative paths originate from the real project directory.
  const linked=join(dir,"linked");
  await symlink(process.cwd(),linked,"junction");
  for (const format of ["esm","iife"]) {
    const output=format==="esm" ? {outfile:"esm/scene.js"} :
      {absWorkingDir:linked,outdir:join(dir,"assets"),entryNames:"iife/scene"};
    const folder=format==="esm" ? join(dir,"esm") : join(dir,"assets","iife");
    const bundle=await build({stdin:{contents:source,resolveDir:process.cwd()},absWorkingDir:dir,
      format,bundle:true,minify:true,keepNames:format==="esm",plugins:[threePlugin()],metafile:true,logLevel:"silent",
      ...output});
    assert.ok(Object.keys(bundle.metafile.inputs).every(x=>!x.includes("node_modules/three/")));
    for (const asset of ["draco_decoder_gltf.wasm","webgpu.mjs","webgpu.wasm","naga.wasm"])
      await access(join(folder,asset));
    const page=await browser.newPage();
    const requests=[],failures=[];
    page.on("pageerror",e=>failures.push(e.message));
    page.on("request",request=>requests.push(request.url()));
    await page.route(origin+"/",route=>route.fulfill({contentType:"text/html",
      body:'<script '+(format==="esm" ? 'type="module"' : "")+' src="/nested/scene.js"></script>'}));
    await page.route(origin+"/test.glb",route=>route.fulfill({body:Buffer.from(glb)}));
    await page.route(origin+"/nested/*",route=>{
      const name=new URL(route.request().url()).pathname.split("/").at(-1);
      if (!["scene.js","draco_decoder_gltf.wasm","webgpu.wasm","naga.wasm"].includes(name)) return route.abort();
      return route.fulfill({path:join(folder,name),contentType:name.endsWith(".wasm") ?
        "application/wasm" : "text/javascript"});
    });
    await page.goto(origin+"/");
    const result=await page.evaluate(()=>globalThis.result);
    assert.deepEqual(failures,[],format);
    assert.deepEqual(result,{count:3,webgpu:true},format+" "+JSON.stringify(result));
    assert.deepEqual(requests.filter(x=>x.endsWith(".wasm")).sort(),[
      origin+"/nested/draco_decoder_gltf.wasm",origin+"/nested/naga.wasm",origin+"/nested/webgpu.wasm",
    ]);
    await page.close();
    console.log(format,"compressed geometry and WebGPU loaded from the bundle directory");
  }
} finally {
  await browser?.close();
  server.close();
  await rm(dir,{recursive:true,force:true});
}
