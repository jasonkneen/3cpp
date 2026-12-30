// Generates dist/addons/<path>.js: one small re-export file per three addon
// path 3cpp supports, plus one file per known-missing addon that throws a
// named error instead of a bare "module not found". Together they are what
// "three/addons/*" and "three/examples/jsm/*" resolve to after switching.
// Run after `npm run build` (it reads dist/3cpp.js's own export list).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addonMap, defaultAddonExports, knownMissingAddons } from "./port-notes.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bundlePath = join(root, "dist/3cpp.js");
if (!existsSync(bundlePath)) {
  console.error("Build 3cpp first: npm run build");
  process.exit(1);
}

// Real export names, read from the built bundle's own `export {...}` and
// `export const/class/function NAME` statements. This is what keeps the addon
// map from going stale: an addonMap entry whose export no longer exists fails
// tests/port-support-table.mjs.
export function bundleExports(source) {
  const names = new Set();
  for (const m of source.matchAll(/export\s+(?:const|class|function\*?)\s+([A-Za-z_$][\w$]*)/g))
    names.add(m[1]);
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g))
    for (const part of m[1].split(","))
      names.add(part.trim().split(/\s+as\s+/).pop().trim());
  return names;
}

function writeShim(relPath, lines) {
  const outPath = join(root, "dist/addons", relPath + ".js");
  mkdirSync(dirname(outPath), { recursive: true });
  const depth = relPath.split("/").length;
  const toBundle = "../".repeat(depth) + "3cpp.js";
  writeFileSync(outPath, lines.join("\n").replace("__BUNDLE__", toBundle) + "\n");
}

export function generate(root) {
  const source = readFileSync(join(root, "dist/3cpp.js"), "utf8");
  const exported = bundleExports(source);
  const missing = [];
  for (const [addonPath, exportName] of Object.entries(addonMap)) {
    // addonMap's value is usually one export name, but a few addon paths
    // (e.g. utils/BufferGeometryUtils.js) are a real namespace of several -
    // a value can be an array of names instead, all re-exported from one
    // shim, each checked individually so a stale name still shows up here.
    const names = Array.isArray(exportName) ? exportName : [exportName];
    const bad = names.filter((n) => !exported.has(n));
    if (bad.length) {
      missing.push(`${addonPath} -> ${bad.join(", ")}`);
      continue;
    }
    const bindings = [...names];
    if (defaultAddonExports[addonPath])
      bindings.push(defaultAddonExports[addonPath] + " as default");
    writeShim(addonPath, [
      `// Generated from tools/port-notes.mjs. Do not edit by hand.`,
      `export { ${bindings.join(", ")} } from "__BUNDLE__";`,
    ]);
  }
  for (const addonPath of knownMissingAddons) {
    const name = addonPath.split("/").pop();
    writeShim(addonPath, [
      `// Generated from tools/port-notes.mjs. Do not edit by hand.`,
      `throw new Error(`,
      `  "3cpp has no ${name} yet (three/addons/${addonPath}.js). " +`,
      `  "See the 3cpp porting skill's support table for what is supported."`,
      `);`,
    ]);
  }
  return { count: Object.keys(addonMap).length + knownMissingAddons.length, missing };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { missing } = generate(root);
  if (missing.length) {
    console.error("port-addons: addonMap entries with no matching export in dist/3cpp.js:");
    for (const m of missing) console.error("  " + m);
    process.exit(1);
  }
  console.log(`port-addons: wrote dist/addons for ${Object.keys(addonMap).length} supported and ${knownMissingAddons.length} known-missing addon paths`);
}
