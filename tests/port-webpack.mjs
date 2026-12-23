// threeResolve() (webpack 5+) aliases to the normal bundle, never the
// downleveled webpack 4 pair - there's no version detection to test, since
// threeResolve() can't be called from a webpack 4 config at all (ESM, and
// webpack-cli's own require shim can't load it - see switch.md's "webpack"
// section). webpack 4's own literal CommonJS alias recipe lives only in
// switch.md's docs, so this test extracts that exact code block and runs it
// (as CommonJS, with a fake require.resolve("3cpp"), the same substitution
// switch.md's own text describes) to catch the docs drifting from a recipe
// that still actually works - rather than hand-duplicating the recipe here,
// where the two could quietly diverge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { threeResolve } from "../tools/port-webpack.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("threeResolve() (webpack 5+) aliases to the normal bundle", () => {
  const { alias } = threeResolve();
  assert.match(alias["three$"], /\/3cpp\.js$/);
  assert.match(alias["three/tsl$"], /\/3cpp-tsl\.js$/);
  assert.match(alias["three/addons"], /\/addons$/);
});

test("switch.md's webpack 4 recipe, run exactly as printed, aliases to the downleveled bundle", () => {
  const switchMd = readFileSync(join(root, "skills/port-threejs/references/switch.md"), "utf8");
  const section = switchMd.split("## webpack")[1].split("## Plain import map")[0];
  const blocks = [...section.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
  const webpack4Recipe = blocks.find((b) => b.includes("3cpp-webpack4.js"));
  assert.ok(webpack4Recipe, "expected a code block mentioning 3cpp-webpack4.js in switch.md's webpack section");

  const dir = mkdtempSync(join(tmpdir(), "3cpp-webpack4-recipe-"));
  try {
    const configPath = join(dir, "webpack.config.js");
    writeFileSync(configPath, webpack4Recipe.replace('// webpack.config.js\n', ''));
    const configRequire = createRequire(join(dir, "package.json"));
    // Give require.resolve("3cpp") the same answer it'd get in a real
    // project with 3cpp installed, without actually installing it.
    const realResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
      if (request === "3cpp") return join(root, "dist/3cpp.js");
      return realResolve.call(this, request, ...rest);
    };
    let config;
    try {
      delete configRequire.cache?.[configPath];
      config = configRequire(configPath);
    } finally {
      Module._resolveFilename = realResolve;
    }
    const { alias } = config.resolve;
    assert.equal(alias["three$"], join(root, "dist/3cpp-webpack4.js"));
    assert.equal(alias["three/tsl$"], join(root, "dist/3cpp-tsl-webpack4.js"));
    assert.equal(alias["three/addons"], join(root, "dist/addons"));
    assert.ok(existsSync(alias["three$"]), "dist/3cpp-webpack4.js should exist (npm run build:port)");
    assert.ok(existsSync(alias["three/tsl$"]), "dist/3cpp-tsl-webpack4.js should exist (npm run build:port)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
