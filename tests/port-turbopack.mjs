// turbopackResolveAlias() exists because Next.js's Turbopack (confirmed on
// 16.5.3, production builds) rejects two resolveAlias shapes that look
// reasonable but silently never work: an absolute filesystem path as a
// target (fails with "Module not found" even though the path is real), and
// a wildcard whose substituted value gets re-resolved through the target
// package's own exports map (doubling three addons' ".js" extension against
// 3cpp's own "./addons/*": "./dist/addons/*.js" pattern). This test can't
// drive Turbopack itself, but it can verify the two properties that recipe
// depends on: every value is a bare package specifier (no absolute path, no
// wildcard "*"), and every one actually resolves to a real file with no
// double extension, using Node's own package-exports resolution against a
// clean install of the real tarball - the same resolution Turbopack's
// "bare specifier" path performs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { turbopackResolveAlias } from "../tools/port-turbopack.mjs";
import { addonMap, vendorLibs, knownMissingAddons } from "../tools/port-notes.mjs";

const root = join(import.meta.dirname, "..");

test("turbopackResolveAlias() targets are bare package specifiers, never absolute paths or wildcards", () => {
  const alias = turbopackResolveAlias();
  assert.ok(Object.keys(alias).length > 0);
  for (const [key, value] of Object.entries(alias)) {
    assert.ok(!key.includes("*"), `key "${key}" must not be a wildcard`);
    assert.ok(!value.includes("*"), `value "${value}" for "${key}" must not be a wildcard`);
    assert.ok(!value.startsWith("/"), `value "${value}" for "${key}" must not be an absolute path`);
    assert.match(value, /^3cpp(\/|$)/, `value "${value}" for "${key}" must be a 3cpp package specifier`);
  }
});

test("turbopackResolveAlias() covers every known addon and vendor lib path, with and without .js", () => {
  const alias = turbopackResolveAlias();
  for (const path of [...Object.keys(addonMap), ...Object.keys(vendorLibs), ...knownMissingAddons]) {
    assert.ok(`three/addons/${path}.js` in alias, `missing three/addons/${path}.js`);
    assert.ok(`three/addons/${path}` in alias, `missing three/addons/${path}`);
    assert.ok(`three/examples/jsm/${path}.js` in alias, `missing three/examples/jsm/${path}.js`);
    assert.ok(`three/examples/jsm/${path}` in alias, `missing three/examples/jsm/${path}`);
  }
});

test(
  "every alias target resolves, via 3cpp's real exports map, to exactly one real file with no doubled extension",
  { timeout: 180_000 },
  () => {
    const packDir = mkdtempSync(join(tmpdir(), "3cpp-turbopack-pack-"));
    const installDir = mkdtempSync(join(tmpdir(), "3cpp-turbopack-install-"));
    const npmrc = join(packDir, "empty.npmrc");
    writeFileSync(npmrc, "");
    const npmArgs = ["--userconfig", npmrc];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_config_/i.test(k)));

    const packOut = execFileSync("npm", ["pack", ...npmArgs, "--silent", "--pack-destination", packDir], { cwd: root, env })
      .toString()
      .trim();
    const tarball = join(packDir, packOut.split("\n").pop());
    assert.ok(existsSync(tarball));

    writeFileSync(join(installDir, "package.json"), JSON.stringify({ name: "clean-test", private: true, type: "module" }));
    execFileSync("npm", ["install", ...npmArgs, "--ignore-scripts", "--no-audit", "--no-fund", tarball], {
      cwd: installDir,
      stdio: "pipe",
      env,
    });

    const require = createRequire(join(installDir, "package.json"));
    const alias = require(join(installDir, "node_modules/3cpp/tools/port-turbopack.mjs")).turbopackResolveAlias();

    for (const [key, target] of Object.entries(alias)) {
      const resolved = require.resolve(target);
      assert.ok(existsSync(resolved), `"${key}" -> "${target}" -> ${resolved} does not exist`);
      assert.ok(!resolved.endsWith(".js.js"), `"${key}" -> "${target}" resolved with a doubled extension: ${resolved}`);
    }
  },
);
