import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { bundling } from "./mac.mjs";
import { addonMap, defaultAddonExports } from "../tools/port-notes.mjs";

const bundle=contents=>build({
  ...bundling,write:false,metafile:true,logLevel:"silent",
  stdin:{resolveDir:process.cwd(),contents},
});

test("all mapped scene addons resolve to the native engine",async()=>{
  const lines=[];
  for (const [i,[path,exports]] of Object.entries(addonMap).entries()) {
    const names=[exports].flat();
    if (defaultAddonExports[path]) names.push("default");
    const imports=names.map((name,j)=>name+" as value"+i+"_"+j);
    lines.push(`import { ${imports.join(", ")} } from "three/addons/${path}.js";`);
    lines.push("console.log("+names.map((_,j)=>"value"+i+"_"+j).join(", ")+");");
  }
  const {metafile}=await bundle(lines.join("\n"));
  const inputs=Object.keys(metafile.inputs);
  assert.equal(inputs.filter(p=>p.startsWith("3cpp-addon:")).length,Object.keys(addonMap).length);
  assert.ok(inputs.includes("src/mac.js"));
  assert.equal(inputs.filter(p=>p.endsWith("/index.js") && p.startsWith("src/")).length,1);
  assert.deepEqual(inputs.filter(p=>/^(?:dist\/|node_modules\/three\/|src\/(?:wasm|webgpu)\.js$)/.test(p)),[]);
  assert.ok(Object.values(metafile.outputs).every(output=>output.imports.every(i=>!i.path.startsWith("three"))));
});

test("unmapped native imports fail at build time even if upstream is installed",async()=>{
  await assert.rejects(bundle('import "three/examples/jsm/missing.js";'),/No native 3cpp module/);
});
