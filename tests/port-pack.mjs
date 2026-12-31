// Catches the exact class of mistake a repo-local test can't see: something
// `3cpp check` or a switched build needs at runtime that package.json's
// `files` doesn't actually ship. Packs the real tarball, installs it into a
// brand new project (no shared node_modules, no repo-local shortcuts), and
// runs the checker and one esbuild build from there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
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
    const bundle = readFileSync(join(installDir, "out.js"), "utf8");
    assert.doesNotMatch(bundle, /no 3cpp equivalent/, "every import in entry.js should have resolved");

    // Installed under the name "three" (switch.md's first recipe), the same
    // imports must work in a bundler that has no plugin or alias at all, and a
    // dependency that insists on a real three.js version must get 3cpp too.
    const aliasDir = join(installDir, "as-three");
    mkdirSync(join(aliasDir, "needs-three"), { recursive: true });
    writeFileSync(
      join(aliasDir, "needs-three/package.json"),
      JSON.stringify({ name: "needs-three", version: "1.0.0", main: "index.js", peerDependencies: { three: ">=0.156" } }),
    );
    writeFileSync(join(aliasDir, "needs-three/index.js"), "export { Mesh } from 'three';");
    writeFileSync(
      join(aliasDir, "package.json"),
      JSON.stringify({
        name: "as-three",
        private: true,
        type: "module",
        dependencies: { three: `file:${tarball}`, "needs-three": "file:./needs-three" },
        overrides: { three: "$three" },
      }),
    );
    execFileSync("npm", ["install", ...npmArgs, "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: aliasDir, stdio: "pipe", env });
    assert.equal(JSON.parse(readFileSync(join(aliasDir, "node_modules/three/package.json"), "utf8")).name, "3cpp");
    writeFileSync(
      join(aliasDir, "entry.js"),
      [
        "import { Scene } from 'three';",
        "import { WebGPURenderer } from 'three/webgpu';",
        "import { color, NodeMaterial, QuadMesh, PMREMGenerator, CubeRenderTarget } from 'three/tsl';",
        "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
        "import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';",
        "import { Mesh } from 'needs-three';",
        "console.log(Scene, WebGPURenderer, color, NodeMaterial, QuadMesh, PMREMGenerator, CubeRenderTarget, OrbitControls, GLTFLoader, Mesh);",
      ].join("\n"),
    );
    writeFileSync(
      join(installDir, "build-as-three.mjs"),
      [
        "import * as esbuild from 'esbuild';",
        "const r = await esbuild.build({ entryPoints: ['as-three/entry.js'], bundle: true, outfile: 'as-three/out.js', format: 'esm', metafile: true });",
        "console.log(Object.keys(r.metafile.inputs).filter((f) => /3cpp\\.js$/.test(f)).length);",
      ].join("\n"),
    );
    const copies = execFileSync("node", ["build-as-three.mjs"], { cwd: installDir }).toString().trim();
    assert.equal(copies, "1", "everything shares one copy of 3cpp");

    // dist/3cpp-webpack4.js and dist/3cpp-tsl-webpack4.js must actually be in
    // `files` and resolve to real files from a clean install, not just exist
    // in the dev checkout. threeResolve() doesn't pick these (it's webpack 5+
    // only - see tools/port-webpack.mjs), so resolve them the same way
    // switch.md's webpack 4 recipe does: dirname(require.resolve("3cpp")).
    const distDirOut = execFileSync(
      "node",
      ["-e", "console.log(require.resolve('3cpp'))"],
      { cwd: installDir },
    ).toString().trim();
    const installedDistDir = dirname(distDirOut);
    assert.ok(existsSync(join(installedDistDir, "3cpp-tsl-graph.js")), "the standalone graph bundle shipped");
    assert.ok(existsSync(join(installedDistDir, "3cpp-webpack4.js")), "the webpack4 bundle actually shipped in the tarball");
    assert.ok(existsSync(join(installedDistDir, "3cpp-tsl-webpack4.js")), "the webpack4 tsl bundle actually shipped in the tarball");

    // 3cpp isn't on the public npm registry yet, so a bare `npx 3cpp` would
    // let anyone who registers that name first run arbitrary code against
    // whoever follows a doc that says it - every shipped file must say
    // `npx --no-install 3cpp` instead.
    const pkgRoot = join(installDir, "node_modules/3cpp");
    const shipped = execFileSync("find", [pkgRoot, "-type", "f", "-name", "*.md", "-o", "-name", "*.mjs"]).toString().trim().split("\n");
    const bareNpx = /\bnpx\s+(?!--no-install\b)3cpp\b/;
    for (const file of shipped) {
      if (!file) continue;
      const text = readFileSync(file, "utf8");
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (/\bbare\b/.test(line)) return; // explanatory prose naming the bare form as what *not* to run
        assert.doesNotMatch(
          line,
          bareNpx,
          `${file.slice(pkgRoot.length)}:${i + 1} has a bare "npx 3cpp" - use "npx --no-install 3cpp" instead`,
        );
      });
    }
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
});
