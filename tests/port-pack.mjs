// Catches the exact class of mistake a repo-local test can't see: something
// `3cpp check` or a switched build needs at runtime that package.json's
// `files` doesn't actually ship. Packs the real tarball, installs it into a
// brand new project (no shared node_modules, no repo-local shortcuts), and
// runs the checker and one esbuild build from there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = join(import.meta.dirname, "..");

test("the packed tarball works from a clean install: check and one build", { timeout: 180_000 }, () => {
  const packDir = mkdtempSync(join(tmpdir(), "3cpp-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "3cpp-install-"));
  // An empty, isolated npmrc, AND a stripped env: this is a shared machine,
  // and another agent's own global ~/.npmrc entry (unrelated to 3cpp,
  // allow-scripts=scriptc) has been seen to make a nested `npm install` here
  // fail with EALLOWSCRIPTS - but only when this test itself runs under
  // `npm run` (test:port/test), because npm injects its own resolved config
  // as npm_config_* env vars into whatever it runs, and those outrank
  // --userconfig in npm's own config precedence. Both are needed: the env
  // var leaks straight through --userconfig, and could reappear as some
  // other npm_config_* var on this shared machine later.
  const npmrc = join(packDir, "empty.npmrc");
  writeFileSync(npmrc, "");
  const npmArgs = ["--userconfig", npmrc];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_config_/i.test(k)));
  try {
    const packOut = execFileSync("npm", ["pack", ...npmArgs, "--silent", "--pack-destination", packDir], { cwd: root, env }).toString().trim();
    const tarball = join(packDir, packOut.split("\n").pop());
    assert.ok(existsSync(tarball), "npm pack produced a tarball");

    writeFileSync(join(installDir, "package.json"), JSON.stringify({ name: "clean-test", private: true, type: "module" }));
    execFileSync("npm", ["install", ...npmArgs, "--ignore-scripts", "--no-audit", "--no-fund", tarball, "esbuild", "typescript"], {
      cwd: installDir,
      stdio: "pipe",
      env,
    });

    writeFileSync(
      join(installDir, "entry.js"),
      [
        "import { Scene, PerspectiveCamera, WebGLRenderer } from 'three';",
        "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
        "console.log(typeof Scene, typeof PerspectiveCamera, typeof WebGLRenderer, typeof OrbitControls);",
      ].join("\n"),
    );

    // `3cpp check` must not crash on a clean install (this is the bug the
    // lead found: tools/port-support-table.json was missing from `files`).
    const checkOut = execFileSync("node", [join(installDir, "node_modules/3cpp/tools/port-cli.mjs"), "check", installDir], {
      cwd: installDir,
    }).toString();
    assert.match(checkOut, /3cpp check:/);
    assert.doesNotMatch(checkOut, /MISSING \([1-9]/, "entry.js only uses supported exports");

    writeFileSync(
      join(installDir, "build.mjs"),
      [
        "import * as esbuild from 'esbuild';",
        "import { threePlugin } from '3cpp/tools/port-esbuild.mjs';",
        "await esbuild.build({ entryPoints: ['entry.js'], bundle: true, outfile: 'out.js', format: 'iife', plugins: [threePlugin()] });",
      ].join("\n"),
    );
    execFileSync("node", ["build.mjs"], { cwd: installDir });
    assert.ok(existsSync(join(installDir, "out.js")), "esbuild wrote the bundle");
    assert.ok(existsSync(join(installDir, "webgpu.wasm")), "the WebGPU engine was copied next to the bundle");
    const bundle = execFileSync("cat", [join(installDir, "out.js")]).toString();
    assert.doesNotMatch(bundle, /no 3cpp equivalent/, "every import in entry.js should have resolved");

    // dist/3cpp-webpack4.js and dist/3cpp-tsl-webpack4.js must actually be in
    // `files` and resolve to real files from a clean install, not just exist
    // in the dev checkout - a fake webpack 4 install is enough to prove it,
    // threeResolve() detects the version itself and picks the right path.
    mkdirSync(join(installDir, "node_modules/webpack"), { recursive: true });
    writeFileSync(join(installDir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "4.41.6" }));
    const aliasOut = execFileSync(
      "node",
      ["-e", "import('3cpp/tools/port-webpack.mjs').then(m => console.log(JSON.stringify(m.threeResolve())))"],
      { cwd: installDir },
    ).toString();
    const alias = JSON.parse(aliasOut).alias;
    assert.match(alias["three$"], /3cpp-webpack4\.js$/);
    assert.ok(existsSync(alias["three$"]), "the webpack4 alias target actually shipped in the tarball");
    assert.ok(existsSync(alias["three/tsl$"]), "the webpack4 tsl alias target actually shipped in the tarball");
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
});
