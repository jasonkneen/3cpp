import { writeFileSync } from "node:fs";
import * as runtime from "../dist/3cpp.js";

// The public entry includes scene-backed constructors. A second, independently
// bundled copy would allocate its Object3D handles in a different WASM heap.
// Share every identifier (including node IDs, stacks and shader caches) with
// the renderer. Pure graph users can still import 3cpp/tsl/graph on its own.
const constructors = ["CubeRenderTarget","NodeMaterial","PMREMGenerator","QuadMesh"];
for (const name of constructors) {
  if (typeof runtime[name] !== "function" || name in runtime.TSL)
    throw Error("Unexpected TSL constructor export: " + name);
}
const names = Object.keys(runtime.TSL).sort();
const bindings = names.map((name,i)=>name+": n"+i).join(",\n  ");
const exports = names.map((name,i)=>"n"+i+" as "+name).join(",\n  ");
for (const suffix of ["","-webpack4"]) {
  const source = [
    'import { TSL } from "./3cpp'+suffix+'.js";',
    'export { '+constructors.join(", ")+' } from "./3cpp'+suffix+'.js";',
    "const {\n  "+bindings+"\n} = TSL;",
    "export {\n  "+exports+"\n};",
    "",
  ].join("\n");
  writeFileSync(new URL("../dist/3cpp-tsl"+suffix+".js",import.meta.url),source);
}
