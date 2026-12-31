// Copies the license notices every third-party binary in the npm package
// needs, and checks nothing shipped is missing one. tools/build.mjs already
// copies THREE-LICENSE, gl-matrix.LICENSE, earcut.LICENSE and draco.LICENSE
// (not this file's job to duplicate); this covers the one it doesn't: naga
// (dual Apache-2.0/MIT, gfx-rs), fetched verbatim from its own repo into
// tools/licenses/.
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

// Every third-party binary 3cpp ships, and the dist/*.LICENSE file that must
// exist alongside it. Add a line here whenever a new third-party binary is
// added to dist/ (tested by tests/port-check.mjs).
export const thirdPartyFiles = {
  "dist/webgpu.wasm": null, // 3cpp's own code; the third-party pieces linked
  // into it (earcut, gl-matrix) are covered below.
  "dist/3cpp.js": "dist/ltc.LICENSE",
  "dist/naga.wasm": "dist/naga.LICENSE",
  "dist/draco_decoder_gltf.wasm": "dist/draco.LICENSE",
  "dist/earcut.LICENSE": null,
  "dist/gl-matrix.LICENSE": null,
  "dist/THREE-LICENSE": null,
  "dist/addons/libs/stats.module.js": "dist/stats.js.LICENSE",
  "dist/addons/libs/lil-gui.module.min.js": "dist/lil-gui.LICENSE",
  "dist/addons/libs/tween.module.js": "dist/tween.js.LICENSE",
  "dist/addons/libs/meshopt_decoder.module.js": "dist/meshoptimizer.LICENSE",
  "dist/addons/libs/meshopt_clusterizer.module.js": "dist/meshoptimizer.LICENSE",
  "dist/addons/libs/meshopt_simplifier.module.js": "dist/meshoptimizer.LICENSE",
  "dist/addons/libs/fflate.module.js": "dist/fflate.LICENSE",
};

export function audit(root) {
  const missing = [];
  for (const [file, license] of Object.entries(thirdPartyFiles)) {
    if (!license) continue;
    if (!existsSync(join(root, file))) continue; // not built yet; not this script's problem
    if (!existsSync(join(root, license))) missing.push({ file, license });
  }
  return missing;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const name of readdirSync(join(root, "tools/licenses")))
    copyFileSync(join(root, "tools/licenses", name), join(root, "dist", name));
  const missing = audit(root);
  if (missing.length) {
    console.error("port-licenses: missing notices:");
    for (const m of missing) console.error(`  ${m.file} needs ${m.license}`);
    process.exit(1);
  }
  console.log("port-licenses: every shipped third-party binary has a notice");
}
