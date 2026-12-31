#!/usr/bin/env node
// Compare the built exports against a local, explicit Three.js build. No
// reference module is imported from 3cpp itself or copied to the output.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function methods(type) {
  const names = new Set();
  if (typeof type === "function") {
    for (let p = type.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
      for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(p)))
        if (name !== "constructor" && !name.startsWith("_") && typeof descriptor.value === "function")
          names.add(name);
  }
  return names;
}
// 3cpp resolves TSL swizzle modifiers on demand. Test each spelling against
// a real node instead of assuming that any method matching the pattern works.
// Keep this evidence separate from methods defined on the prototype itself.
function dynamicNodeMethods(reference,actual) {
  const found=new Set();
  if (typeof reference.Node!=="function" || typeof actual.Node!=="function") return found;
  const tsl=actual.TSL ?? actual;
  if (typeof tsl.vec4!=="function") return found;
  const sample=tsl.vec4(.25,.5,.75,1);
  if (!(sample instanceof actual.Node)) return found;
  for (const key of methods(reference.Node)) {
    if (!/^(?:set|flip)(?:[XYZW]{1,4}|[RGBA]{1,4}|[STPQ]{1,4})$/.test(key)) continue;
    if (key in actual.Node.prototype || typeof sample[key]!=="function") continue;
    try {
      const result=key.startsWith("flip") ? sample[key]() : sample[key](.5);
      if (result?.isNode && result!==sample && result.getNodeType()==="vec4") found.add(key);
    } catch { /* An unusable modifier must still be reported missing. */ }
  }
  return found;
}
export function compare(reference, actual) {
  const names = Object.keys(reference).sort();
  const dynamic=dynamicNodeMethods(reference,actual);
  const missing = [], types = {}, values = {}, missingMethods = {}, callableAccessors = {};
  let matches = 0;
  for (const name of names) {
    const original = reference[name], replacement = actual[name];
    if (!Object.hasOwn(actual, name)) {
      missing.push(name);
      continue;
    }
    if (typeof original !== typeof replacement)
      types[name] = [typeof original, typeof replacement];
    else if (name !== "REVISION" && ["boolean","number","string"].includes(typeof original) &&
      !Object.is(original, replacement)) values[name] = [original, replacement];
    else matches++;
    const want = methods(original), have = methods(replacement);
    // Matrix updates support per-instance hooks through prototype accessors.
    // Only probe a getter when the reference actually requires a method.
    // Keep them visible separately so the report distinguishes the two APIs.
    const absent = [], getters = [];
    const node=dynamic.size && (replacement===actual.Node || replacement?.prototype instanceof actual.Node);
    for (const key of [...want].sort()) {
      if (have.has(key)) continue;
      if (node && dynamic.has(key) && !(key in replacement.prototype)) continue;
      let callable = false;
      try { callable = typeof replacement?.prototype?.[key] === "function"; }
      catch { /* A property that requires an instance cannot prove a method. */ }
      (callable ? getters : absent).push(key);
    }
    if (getters.length) callableAccessors[name] = getters;
    if (absent.length) missingMethods[name] = absent;
  }
  return {
    total:names.length, present:names.length-missing.length, matches,
    missing, types, values, missingMethods, callableAccessors,
    instanceMethods:dynamic.size ? {Node:[...dynamic].sort()} : {},
  };
}

export async function report(directory) {
  const root = existsSync(join(directory, "build/three.module.js")) ? join(directory,"build") : directory;
  const reference = file => import(pathToFileURL(resolve(root,"three."+file+".js")).href);
  const [core,gpu,tsl,lib,nodes] = await Promise.all([
    reference("module"), reference("webgpu"), reference("tsl"),
    import("../dist/3cpp.js"), import("../dist/3cpp-tsl.js"),
  ]);
  if (!core.REVISION || gpu.REVISION !== core.REVISION)
    throw Error("Use one matching reference build for all entries");
  return {
    reference:core.REVISION, engine:lib.REVISION,
    entries:{
      three:compare(core,lib), "three/webgpu":compare(gpu,lib), "three/tsl":compare(tsl,nodes),
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory,...args] = process.argv.slice(2);
  if (!directory || directory.startsWith("-"))
    throw Error("Usage: node tools/parity-report.mjs /path/to/three/build [--json]");
  const results = await report(directory);
  if (args.includes("--json")) console.log(JSON.stringify(results,null,2));
  else {
    console.log("Three.js r" + results.reference + " against " + results.engine);
    console.log("Export and method availability. Rendering is checked separately.");
    for (const [key,stats] of Object.entries(results.entries)) {
      console.log(key, stats.present + "/" + stats.total, "names present,",
        stats.matches, "matching types and scalar constants,",
        Object.keys(stats.missingMethods).length, "types with missing public methods");
      if (stats.instanceMethods.Node)
        console.log("  Invoked",stats.instanceMethods.Node.length,"dynamic Node swizzle methods");
      if (stats.missing.length) console.log("  Missing",stats.missing.join(", "));
      for (const [name, [expected,actual]] of Object.entries({...stats.types,...stats.values}))
        console.log("  Mismatch",name,expected,actual);
    }
  }
}
