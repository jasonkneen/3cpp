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
export function compare(reference, actual) {
  const names = Object.keys(reference).sort();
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
    for (const key of [...want].sort()) {
      if (have.has(key)) continue;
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
    console.log("Export presence and signatures only. Rendering is checked separately.");
    for (const [key,stats] of Object.entries(results.entries)) {
      console.log(key, stats.present + "/" + stats.total, "names present,",
        stats.matches, "matching types and scalar constants,",
        Object.keys(stats.missingMethods).length, "types with missing public prototype methods");
      if (stats.missing.length) console.log("  Missing",stats.missing.join(", "));
      for (const [name, [expected,actual]] of Object.entries({...stats.types,...stats.values}))
        console.log("  Mismatch",name,expected,actual);
    }
  }
}
