// Catches the exact class of mistake a repo-local test can't see: something
// `3cpp check` or a switched build needs at runtime that package.json's
// `files` doesn't actually ship. Packs the real tarball, installs it into a
// brand new project (no shared node_modules, no repo-local shortcuts), and
// runs the checker and one esbuild build from there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = join(import.meta.dirname, "..");

test("the packed tarball works from a clean install: check and one build", { timeout: 180_000 }, () => {
  const packDir = mkdtempSync(join(tmpdir(), "3cpp-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "3cpp-install-"));
  try {
    const packOut = execFileSync("npm", ["pack", "--silent", "--pack-destination", packDir], { cwd: root }).toString().trim();
    const tarball = join(packDir, packOut.split("\n").pop());
    assert.ok(existsSync(tarball), "npm pack produced a tarball");

    writeFileSync(join(installDir, "package.json"), JSON.stringify({ name: "clean-test", private: true, type: "module" }));
    execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", tarball, "esbuild", "typescript"], {
      cwd: installDir,
      stdio: "pipe",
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
        "await esbuild.build({ entryPoints: ['entry.js'], bundle: true, outfile: 'out.js', format: 'esm', plugins: [threePlugin()] });",
      ].join("\n"),
    );
    execFileSync("node", ["build.mjs"], { cwd: installDir });
    assert.ok(existsSync(join(installDir, "out.js")), "esbuild wrote the bundle");
    assert.ok(existsSync(join(installDir, "engine.wasm")), "the .wasm: copy loader copied 3cpp's engine.wasm next to the bundle");
    const bundle = execFileSync("cat", [join(installDir, "out.js")]).toString();
    assert.doesNotMatch(bundle, /no 3cpp equivalent/, "every import in entry.js should have resolved");
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
});
