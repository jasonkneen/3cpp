// threeResolve() must detect the calling project's own installed webpack
// version (by reading its node_modules/webpack/package.json from cwd) and
// alias to the downleveled dist/3cpp-webpack4.js pair only below webpack 5 -
// never guessing, and never aliasing to it when webpack is absent or modern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { threeResolve } from "../tools/port-webpack.mjs";

function withFakeWebpack(version, fn) {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-webpack-resolve-"));
  const prevCwd = process.cwd();
  try {
    if (version) {
      mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
      writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version }));
    }
    process.chdir(dir);
    fn();
  } finally {
    process.chdir(prevCwd);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("aliases to the downleveled bundle under webpack 4", () => {
  withFakeWebpack("4.41.6", () => {
    const { alias } = threeResolve();
    assert.match(alias["three$"], /3cpp-webpack4\.js$/);
    assert.match(alias["three/webgpu$"], /3cpp-webpack4\.js$/);
    assert.match(alias["three/tsl$"], /3cpp-tsl-webpack4\.js$/);
  });
});

test("aliases to the normal bundle under webpack 5", () => {
  withFakeWebpack("5.75.0", () => {
    const { alias } = threeResolve();
    assert.match(alias["three$"], /\/3cpp\.js$/);
    assert.match(alias["three/tsl$"], /\/3cpp-tsl\.js$/);
  });
});

test("aliases to the normal bundle when no webpack is installed at all (e.g. Rspack, or threeResolve used outside a webpack config)", () => {
  withFakeWebpack(null, () => {
    const { alias } = threeResolve();
    assert.match(alias["three$"], /\/3cpp\.js$/);
  });
});
