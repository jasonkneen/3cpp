// Keeps the generated support table honest: every addonMap entry must point
// at a real export in the built bundle, and the committed JSON/markdown must
// match a fresh regeneration, so the table can't silently drift from 3cpp.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../tools/port-support-table.mjs";
import { addonMap } from "../tools/port-notes.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("3cpp has been built", () => {
  assert.ok(existsSync(join(root, "dist/3cpp.js")), "run `npm run build` first");
});

test("every addonMap export exists in the real bundle", () => {
  const table = build(root);
  const coreNames = new Set(table.core.map((e) => e.name));
  const missing = table.addons.filter((a) => a.status === "missing");
  assert.deepEqual(missing, [], `addonMap entries with no matching export: ${missing.map((m) => m.path).join(", ")}`);
  assert.ok(Object.keys(addonMap).length > 0);
  assert.ok(coreNames.size > 50, "support table looks suspiciously small; did the build fail?");
});

test("generated JSON is not stale", () => {
  const path = join(root, "tools/port-support-table.json");
  assert.ok(existsSync(path), "run `npm run build:port` first");
  const committed = JSON.parse(readFileSync(path, "utf8"));
  // Round-trip through JSON so `undefined` caveat fields (dropped by
  // JSON.stringify) don't look like a mismatch against the parsed file.
  const fresh = JSON.parse(JSON.stringify(build(root)));
  assert.deepEqual(committed, fresh, "tools/port-support-table.json is stale: rerun `node tools/port-support-table.mjs`");
});
