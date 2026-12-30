// Builds dist/addons/libs/*.js from the real, independent npm packages three's
// own examples re-export under those paths (see "vendorLibs" in
// tools/port-notes.mjs) - not a 3cpp reimplementation, since there's no
// three.js API here, just libraries people commonly import alongside
// three.js. Ships their licenses next to the engine's other third-party
// notices. Run after `npm install` (needs stats.js, lil-gui, @tweenjs/tween.js
// and meshoptimizer in node_modules) and before tools/port-licenses.mjs.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const esbuild = join(root, "node_modules/.bin/esbuild");

// By folder: lil-gui's "exports" hides its package.json from require.resolve.
function packageDir(pkg) {
  const dir = join(root, "node_modules", pkg);
  if (existsSync(dir)) return dir;
  console.error(`port-libs: ${pkg} isn't installed - run npm install first`);
  process.exit(1);
}

export function generate(root) {
  const libsDir = join(root, "dist/addons/libs");
  mkdirSync(libsDir, { recursive: true });

  // stats.js only ships an ESM source file (src/Stats.js, "export default
  // Stats") and a minified UMD build - no minified ESM build to copy
  // verbatim, so bundle its real ESM source through esbuild instead (no
  // minify, matching how three's own copy of this file isn't minified
  // either, unlike lil-gui's path below).
  const statsPkg = packageDir("stats.js");
  execFileSync(esbuild, [
    join(statsPkg, "src/Stats.js"),
    "--bundle",
    "--format=esm",
    `--outfile=${join(libsDir, "stats.module.js")}`,
  ]);
  copyFileSync(join(statsPkg, "LICENSE"), join(root, "dist/stats.js.LICENSE"));

  // lil-gui publishes a real minified ESM build already - copy it verbatim.
  const guiPkg = packageDir("lil-gui");
  copyFileSync(join(guiPkg, "dist/lil-gui.esm.min.js"), join(libsDir, "lil-gui.module.min.js"));
  copyFileSync(join(guiPkg, "LICENSE.md"), join(root, "dist/lil-gui.LICENSE"));

  // @tweenjs/tween.js publishes a real ESM build already - copy it verbatim
  // (same named + default exports as three's own copy of this file).
  const tweenPkg = packageDir("@tweenjs/tween.js");
  copyFileSync(join(tweenPkg, "dist/tween.esm.js"), join(libsDir, "tween.module.js"));
  copyFileSync(join(tweenPkg, "LICENSE"), join(root, "dist/tween.js.LICENSE"));

  // meshoptimizer's own meshopt_decoder.mjs *is* three's meshopt_decoder.module.js
  // (byte-identical but for one stripped comment line) - copy it verbatim.
  const meshoptPkg = packageDir("meshoptimizer");
  for (const name of ["meshopt_clusterizer", "meshopt_simplifier"])
    copyFileSync(join(meshoptPkg, name + ".js"), join(libsDir, name + ".module.js"));
  const fflatePkg = packageDir("fflate");
  copyFileSync(join(fflatePkg, "esm/browser.js"), join(libsDir, "fflate.module.js"));
  copyFileSync(join(fflatePkg, "LICENSE"), join(root, "dist/fflate.LICENSE"));
  copyFileSync(join(meshoptPkg, "meshopt_decoder.mjs"), join(libsDir, "meshopt_decoder.module.js"));
  copyFileSync(join(meshoptPkg, "LICENSE.md"), join(root, "dist/meshoptimizer.LICENSE"));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync(join(root, "dist/3cpp.js"))) {
    console.error("Build 3cpp first: npm run build");
    process.exit(1);
  }
  generate(root);
  console.log(
    "port-libs: wrote dist/addons/libs/stats.module.js, lil-gui.module.min.js, tween.module.js, meshopt_decoder.module.js",
  );
}
