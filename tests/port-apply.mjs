// `3cpp port`'s core: apply/undo/idempotence/refusal, pure file operations
// (no bundler, no browser - those legs belong in a build-and-picture test
// run where a browser is available). A fake, minimally-shaped node_modules/
// 3cpp stands in for a real install, since detectProject()/installedVersion()
// only need package.json to resolve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portCommand } from "../tools/port-apply.mjs";

function fakeProject(viteConfig) {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-port-apply-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true }));
  mkdirSync(join(dir, "node_modules/3cpp"), { recursive: true });
  writeFileSync(join(dir, "node_modules/3cpp/package.json"), JSON.stringify({ name: "3cpp", version: "0.1.0" }));
  writeFileSync(join(dir, "vite.config.ts"), viteConfig);
  return dir;
}

function fakeWebpackProject(configFile, config, pkgExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-port-apply-webpack-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true, ...pkgExtra }));
  mkdirSync(join(dir, "node_modules/3cpp"), { recursive: true });
  writeFileSync(join(dir, "node_modules/3cpp/package.json"), JSON.stringify({ name: "3cpp", version: "0.1.0" }));
  writeFileSync(join(dir, configFile), config);
  return dir;
}

const SIMPLE = `import { defineConfig } from "vite";\n\nexport default defineConfig({\n  server: { port: 3000 },\n});\n`;
const EMPTY_PLUGINS = `import { defineConfig } from "vite";\n\nexport default defineConfig({\n  plugins: [],\n});\n`;
const EXISTING_PLUGINS = `import { defineConfig } from "vite";\nimport legacy from "@vitejs/plugin-legacy";\n\nexport default defineConfig({\n  plugins: [legacy()],\n});\n`;
const BARE_OBJECT = `export default {\n  server: { port: 3000 },\n};\n`;
const FUNCTION_CONFIG = `import { defineConfig } from "vite";\n\nexport default defineConfig(({ mode }) => ({\n  server: { port: 3000 },\n}));\n`;
const SPREAD_CONFIG = `import { defineConfig } from "vite";\nimport base from "./base.config.js";\n\nexport default defineConfig({\n  ...base,\n  server: { port: 3000 },\n});\n`;
const QUOTED_PLUGINS = `import { defineConfig } from "vite";\n\nexport default defineConfig({\n  "plugins": [],\n});\n`;
const SHORTHAND_PLUGINS = `import { defineConfig } from "vite";\n\nconst plugins = [];\n\nexport default defineConfig({\n  plugins,\n});\n`;
const EXISTING_THREE_ALIAS = `import { defineConfig } from "vite";\n\nexport default defineConfig({\n  resolve: { alias: { three: "./my-three-shim.js" } },\n});\n`;
const CRLF = `import { defineConfig } from "vite";\r\n\r\nexport default defineConfig({\r\n  server: { port: 3000 },\r\n});\r\n`;

async function run(dir, opts) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  try {
    const code = await portCommand(dir, opts);
    return { code, output: lines.join("\n") };
  } finally {
    console.log = orig;
  }
}

test("--apply inserts the import and threePlugin() into an empty plugins array", async () => {
  const dir = fakeProject(SIMPLE);
  const { code } = await run(dir, { apply: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.match(text, /import \{ threePlugin \} from "3cpp\/tools\/port-vite\.mjs";/);
  assert.match(text, /plugins: \[threePlugin\(\)\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("--apply appends to an existing plugins array without disturbing other plugins", async () => {
  const dir = fakeProject(EXISTING_PLUGINS);
  await run(dir, { apply: true });
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.match(text, /plugins: \[legacy\(\), threePlugin\(\)\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("--apply handles an empty plugins array", async () => {
  const dir = fakeProject(EMPTY_PLUGINS);
  await run(dir, { apply: true });
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.match(text, /plugins: \[threePlugin\(\)\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("--apply handles a bare `export default {...}` (no defineConfig wrapper), with no leading blank line", async () => {
  const dir = fakeProject(BARE_OBJECT);
  const { code } = await run(dir, { apply: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(
    text,
    'import { threePlugin } from "3cpp/tools/port-vite.mjs";\nexport default {\n  plugins: [threePlugin()],\n  server: { port: 3000 },\n};\n',
  );
  rmSync(dir, { recursive: true, force: true });
});

test("--apply preserves CRLF line endings, and --undo restores byte-identical", async () => {
  const dir = fakeProject(CRLF);
  await run(dir, { apply: true });
  const applied = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.doesNotMatch(applied, /[^\r]\n/, "every newline in a CRLF file must stay \\r\\n, including the one 3cpp inserts");
  await run(dir, { undo: true });
  const restored = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(restored, CRLF);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses a config object containing a spread, since a spread could hide a plugins/resolve key", async () => {
  const dir = fakeProject(SPREAD_CONFIG);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /spread/);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses a quoted \"plugins\" key rather than inserting a second, competing plugins property", async () => {
  const dir = fakeProject(QUOTED_PLUGINS);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses a shorthand `plugins,` property rather than inserting a second, competing plugins property", async () => {
  const dir = fakeProject(SHORTHAND_PLUGINS);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses when resolve.alias already has a \"three\" entry", async () => {
  const dir = fakeProject(EXISTING_THREE_ALIAS);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /resolve\.alias/);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("--apply recovers from a stale state file left by an external revert (e.g. git checkout) instead of refusing forever", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  // Simulate `git checkout` reverting the config but leaving the state file.
  writeFileSync(join(dir, "vite.config.ts"), SIMPLE);
  const { code } = await run(dir, { apply: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.match(text, /plugins: \[threePlugin\(\)\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("--undo cleans up a stale state file when the config already matches the pre-apply version", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  // Simulate `git checkout` reverting the config but leaving the state file.
  writeFileSync(join(dir, "vite.config.ts"), SIMPLE);
  const { code } = await run(dir, { undo: true });
  assert.equal(code, 0);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), SIMPLE);
  assert.ok(!existsSync(join(dir, ".3cpp-port-state.json")));
  rmSync(dir, { recursive: true, force: true });
});

test("--apply then --undo works when invoked from a different relative path than --apply used", async () => {
  const dir = fakeProject(SIMPLE);
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await run(".", { apply: true });
  } finally {
    process.chdir(cwd);
  }
  // Undo from the absolute path this time - the state file must not have
  // locked in a path that only resolves from the directory --apply ran in.
  const { code } = await run(dir, { undo: true });
  assert.equal(code, 0);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), SIMPLE);
  rmSync(dir, { recursive: true, force: true });
});

test("a second --apply is a no-op and never rewrites the backup", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  const stateAfterFirst = readFileSync(join(dir, ".3cpp-port-state.json"), "utf8");
  const { output } = await run(dir, { apply: true });
  assert.match(output, /already points at 3cpp|nothing to do/);
  const stateAfterSecond = readFileSync(join(dir, ".3cpp-port-state.json"), "utf8");
  assert.equal(stateAfterFirst, stateAfterSecond, "the backup must not change on a second --apply");
  rmSync(dir, { recursive: true, force: true });
});

test("--undo restores the file byte-identical when nothing else changed it", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  const { code } = await run(dir, { undo: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(text, SIMPLE);
  assert.ok(!existsSync(join(dir, ".3cpp-port-state.json")), "undo must remove its own state file");
  rmSync(dir, { recursive: true, force: true });
});

test("--undo removes only 3cpp's own inserted lines when the file changed since --apply, keeping the rest", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  const applied = readFileSync(join(dir, "vite.config.ts"), "utf8");
  writeFileSync(join(dir, "vite.config.ts"), applied + "// a later edit\n");
  const { code } = await run(dir, { undo: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.doesNotMatch(text, /threePlugin/);
  assert.match(text, /a later edit/);
  rmSync(dir, { recursive: true, force: true });
});

test("--undo refuses, and changes nothing, if its own inserted text no longer matches exactly once", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  const applied = readFileSync(join(dir, "vite.config.ts"), "utf8");
  // Duplicate the inserted import line - now it occurs twice, not once.
  writeFileSync(join(dir, "vite.config.ts"), applied.replace(
    'import { threePlugin } from "3cpp/tools/port-vite.mjs";',
    'import { threePlugin } from "3cpp/tools/port-vite.mjs";\nimport { threePlugin } from "3cpp/tools/port-vite.mjs";',
  ));
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { undo: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  // The refusal must actually show the lines it couldn't remove, not just say "refused".
  assert.match(output, /threePlugin/);
  const after = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(after, before, "a refused undo must not touch the file");
  rmSync(dir, { recursive: true, force: true });
});

test("print mode (no --apply) on an already-applied config says so, not 'this was a dry run'", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  const { code, output } = await run(dir, {});
  assert.equal(code, 0);
  assert.match(output, /already points at 3cpp/);
  assert.doesNotMatch(output, /this was a dry run/);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses a function-returning defineConfig outright, changing nothing", async () => {
  const dir = fakeProject(FUNCTION_CONFIG);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /Paste this in by hand/);
  const after = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(after, before, "a refusal must not touch the file");
  assert.ok(!existsSync(join(dir, ".3cpp-port-state.json")));
  rmSync(dir, { recursive: true, force: true });
});

test("print mode (no --apply) never writes anything", async () => {
  const dir = fakeProject(SIMPLE);
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  await run(dir, {});
  const after = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(after, before);
  assert.ok(!existsSync(join(dir, ".3cpp-port-state.json")));
  rmSync(dir, { recursive: true, force: true });
});

test("works with a relative project dir, not just an absolute one (createRequire needs absolute)", async () => {
  const dir = fakeProject(SIMPLE);
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const { code } = await run(".", { apply: true });
    assert.equal(code, 0);
  } finally {
    process.chdir(cwd);
  }
  const text = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.match(text, /plugins: \[threePlugin\(\)\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("refuses cleanly, with a bare `npx --no-install 3cpp` install message, when 3cpp isn't installed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-port-apply-noinstall-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "t", private: true }));
  writeFileSync(join(dir, "vite.config.ts"), SIMPLE);
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /not installed/);
  assert.match(output, /npx --no-install 3cpp/);
  assert.doesNotMatch(output, /\bnpx\s+(?!--no-install\b)3cpp\b/, "must never suggest a bare npx 3cpp");
  const after = readFileSync(join(dir, "vite.config.ts"), "utf8");
  assert.equal(after, SIMPLE);
  rmSync(dir, { recursive: true, force: true });
});

// --- webpack ---------------------------------------------------------

const WEBPACK_CJS_SIMPLE = `module.exports = {\n  entry: "./src/index.js",\n  mode: "development",\n};\n`;
const WEBPACK_CJS_WITH_RESOLVE = `module.exports = {\n  entry: "./src/index.js",\n  resolve: {\n    extensions: [".js"],\n  },\n};\n`;
const WEBPACK_ESM_SIMPLE = `import path from "node:path";\n\nexport default {\n  entry: "./src/index.js",\n};\n`;
const WEBPACK_CJS_FUNCTION = `module.exports = (env, argv) => ({\n  entry: "./src/index.js",\n});\n`;
const WEBPACK_CJS_EXISTING_ALIAS = `module.exports = {\n  resolve: {\n    alias: { three: "./my-three-shim.js" },\n  },\n};\n`;
const WEBPACK_CJS_SPREAD = `const base = require("./base.webpack.js");\n\nmodule.exports = {\n  ...base,\n  entry: "./src/index.js",\n};\n`;

test("webpack: --apply on a plain CommonJS config wraps it in the async-IIFE dynamic-import recipe", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_SIMPLE);
  const { code } = await run(dir, { apply: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "webpack.config.js"), "utf8");
  assert.equal(
    text,
    'module.exports = (async () => {\n  const { threeResolve } = await import("3cpp/tools/port-webpack.mjs");\n  return {\n  resolve: threeResolve(),\n  entry: "./src/index.js",\n  mode: "development",\n};\n})();\n',
  );
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: --undo restores a CommonJS config byte-identical", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_SIMPLE);
  await run(dir, { apply: true });
  await run(dir, { undo: true });
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), WEBPACK_CJS_SIMPLE);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: --apply merges alias into an existing resolve object without disturbing other resolve keys", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_WITH_RESOLVE);
  await run(dir, { apply: true });
  const text = readFileSync(join(dir, "webpack.config.js"), "utf8");
  assert.match(text, /alias: threeResolve\(\)\.alias,\s*\n\s*extensions: \[".js"\]/);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: --apply on an ESM config (.mjs) uses a plain top-level import, no IIFE wrapper", async () => {
  const dir = fakeWebpackProject("webpack.config.mjs", WEBPACK_ESM_SIMPLE);
  const { code } = await run(dir, { apply: true });
  assert.equal(code, 0);
  const text = readFileSync(join(dir, "webpack.config.mjs"), "utf8");
  assert.equal(
    text,
    'import path from "node:path";\nimport { threeResolve } from "3cpp/tools/port-webpack.mjs";\n\nexport default {\n  resolve: threeResolve(),\n  entry: "./src/index.js",\n};\n',
  );
  assert.doesNotMatch(text, /async \(\) =>/, "an ESM config must not get the CommonJS IIFE wrapper");
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: --apply on a .js config in a \"type\": \"module\" project is treated as ESM, not CommonJS", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_ESM_SIMPLE, { type: "module" });
  await run(dir, { apply: true });
  const text = readFileSync(join(dir, "webpack.config.js"), "utf8");
  assert.match(text, /^import \{ threeResolve \}/m);
  assert.doesNotMatch(text, /async \(\) =>/);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses a function-returning config outright, changing nothing", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_FUNCTION);
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses when resolve.alias already has a \"three\" entry", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_EXISTING_ALIAS);
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /resolve\.alias/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses a config object containing a spread", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_SPREAD);
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /spread/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: a second --apply is a no-op and never rewrites the backup", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_SIMPLE);
  await run(dir, { apply: true });
  const stateAfterFirst = readFileSync(join(dir, ".3cpp-port-state.json"), "utf8");
  const { output } = await run(dir, { apply: true });
  assert.match(output, /already points at 3cpp|nothing to do/);
  assert.equal(readFileSync(join(dir, ".3cpp-port-state.json"), "utf8"), stateAfterFirst);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses outright on webpack 4, which can't load the async-IIFE/dynamic-import recipe at all", async () => {
  const dir = fakeWebpackProject("webpack.config.js", WEBPACK_CJS_SIMPLE);
  mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
  writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "4.46.0" }));
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /webpack is version 4/);
  // The webpack 4 recipe is plain require(), not the async-IIFE this tool
  // writes for webpack 5+ - the paste text must match what webpack 4 can
  // actually load, not the unusable one.
  assert.match(output, /require\.resolve\("3cpp"\)/);
  assert.doesNotMatch(output, /await import/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses when module.exports is referenced more than once", async () => {
  const dir = fakeWebpackProject(
    "webpack.config.js",
    `module.exports = {\n  entry: "./src/index.js",\n};\nmodule.exports.devServer = { port: 3000 };\n`,
  );
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /module\.exports/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("webpack: refuses an alias keyed with webpack's exact-match suffix (\"three$\"), not just a plain \"three\" key", async () => {
  const dir = fakeWebpackProject(
    "webpack.config.js",
    `module.exports = {\n  resolve: {\n    alias: { "three$": "./my-three-shim.js" },\n  },\n};\n`,
  );
  const before = readFileSync(join(dir, "webpack.config.js"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.equal(readFileSync(join(dir, "webpack.config.js"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("vite: refuses an alias keyed with the exact-match suffix (\"three$\"), not just a plain \"three\" key", async () => {
  const dir = fakeProject(
    `import { defineConfig } from "vite";\n\nexport default defineConfig({\n  resolve: { alias: { "three$": "./my-three-shim.js" } },\n});\n`,
  );
  const before = readFileSync(join(dir, "vite.config.ts"), "utf8");
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), before);
  rmSync(dir, { recursive: true, force: true });
});

test("--apply refuses, changing nothing, when a stale state file exists but the config matches neither the applied version nor the backup", async () => {
  const dir = fakeProject(SIMPLE);
  await run(dir, { apply: true });
  // Neither the applied text nor the original SIMPLE text - some third edit.
  const thirdState = SIMPLE.replace("server: { port: 3000 }", "server: { port: 4000 }");
  writeFileSync(join(dir, "vite.config.ts"), thirdState);
  const { code, output } = await run(dir, { apply: true });
  assert.equal(code, 1);
  assert.match(output, /refused/);
  assert.match(output, /\.3cpp-port-state\.json/);
  // Must not touch the file, and must not claim it's already applied.
  assert.equal(readFileSync(join(dir, "vite.config.ts"), "utf8"), thirdState);
  assert.doesNotMatch(output, /already points at 3cpp/);
  rmSync(dir, { recursive: true, force: true });
});
