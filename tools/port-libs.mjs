// Builds dist/addons/libs/*.js from the real, independent npm packages three's
// own examples re-export under those paths (see "vendorLibs" in
// tools/port-notes.mjs) - not a 3cpp reimplementation, since there's no
// three.js API here, just two unrelated libraries people commonly import
// alongside three.js. Ships their license next to the engine's other
// third-party notices. Run after `npm install` (needs stats.js/lil-gui in
// node_modules) and before tools/port-licenses.mjs.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const esbuild = join(root, "node_modules/.bin/esbuild");

// Both packages are plain devDependencies of 3cpp itself (not resolved on
// behalf of some other installed project), so their directory is simply
// node_modules/<pkg> under 3cpp's own root - deliberately not
// require.resolve(`${pkg}/package.json`): both packages' own "exports" map
// doesn't expose "./package.json" as a subpath, so that resolution fails
// even when the package is installed.
function need(pkg) {
  const dir = join(root, "node_modules", pkg);
  if (!existsSync(dir)) {
    console.error(`port-libs: ${pkg} isn't installed - npm install ${pkg} first`);
    process.exit(1);
  }
  return dir;
}

export function generate(root) {
  const libsDir = join(root, "dist/addons/libs");
  mkdirSync(libsDir, { recursive: true });

  // stats.js only ships an ESM source file (src/Stats.js, "export default
  // Stats") and a minified UMD build - no minified ESM build to copy
  // verbatim, so bundle its real ESM source through esbuild instead (no
  // minify, matching how three's own copy of this file isn't minified
  // either, unlike lil-gui's path below).
  const statsDir = need("stats.js");
  execFileSync(esbuild, [
    join(statsDir, "src/Stats.js"),
    "--bundle",
    "--format=esm",
    `--outfile=${join(libsDir, "stats.module.js")}`,
  ]);
  copyFileSync(join(statsDir, "LICENSE"), join(root, "dist/stats.js.LICENSE"));

  // lil-gui publishes a real minified ESM build already - copy it verbatim.
  const guiDir = need("lil-gui");
  copyFileSync(join(guiDir, "dist/lil-gui.esm.min.js"), join(libsDir, "lil-gui.module.min.js"));
  copyFileSync(join(guiDir, "LICENSE.md"), join(root, "dist/lil-gui.LICENSE"));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync(join(root, "dist/3cpp.js"))) {
    console.error("Build 3cpp first: npm run build");
    process.exit(1);
  }
  generate(root);
  console.log("port-libs: wrote dist/addons/libs/stats.module.js and lil-gui.module.min.js");
}
