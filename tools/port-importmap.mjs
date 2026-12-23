// Generates a browser import map that sends "three" and every addon path to
// 3cpp, for projects with no bundler (plain <script type="module">, or an
// existing import map to merge). There is no build-time guard for this path:
// run `npx --no-install 3cpp check` to confirm nothing still references real
// three.
//
//   node tools/port-importmap.mjs --base /node_modules/3cpp/dist > importmap.json
//
// Inline the generated JSON directly in a <script type="importmap"> tag - a
// browser does not load an import map from an external file via `src=`
// (confirmed: a real, current Chromium fails every module specifier the map
// would have covered when loaded that way, with no error naming the map
// itself as the cause).
import { readFileSync } from "node:fs";
import { addonMap, knownMissingAddons, vendorLibs } from "./port-notes.mjs";

export function build(base = "/node_modules/3cpp/dist") {
  const imports = {
    three: `${base}/3cpp.js`,
    "three/webgpu": `${base}/3cpp.js`,
    "three/tsl": `${base}/3cpp-tsl.js`,
  };
  for (const path of [...Object.keys(addonMap), ...Object.keys(vendorLibs), ...knownMissingAddons]) {
    imports[`three/addons/${path}.js`] = `${base}/addons/${path}.js`;
    imports[`three/examples/jsm/${path}.js`] = `${base}/addons/${path}.js`;
  }
  return { imports };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = process.argv.indexOf("--base");
  const base = flag >= 0 ? process.argv[flag + 1] : "/node_modules/3cpp/dist";
  const mergeFlag = process.argv.indexOf("--merge");
  const map = build(base);
  if (mergeFlag >= 0) {
    const existing = JSON.parse(readFileSync(process.argv[mergeFlag + 1], "utf8"));
    for (const [k, v] of Object.entries(map.imports)) existing.imports[k] = v;
    console.log(JSON.stringify(existing, null, 2));
  } else {
    console.log(JSON.stringify(map, null, 2));
  }
}
