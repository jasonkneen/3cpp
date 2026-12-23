// Exercises the checker's real AST classification against a small fixture
// covering supported, missing, and partial cases, so a regression here is
// caught instead of only being noticed on a real project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../tools/port-check.mjs";

test("classifies supported, missing and partial three.js usage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-"));
  try {
    writeFileSync(
      join(dir, "main.js"),
      [
        'import * as THREE from "three";',
        'import { OrbitControls } from "three/addons/controls/OrbitControls.js";',
        'import { TransformControls } from "three/addons/controls/TransformControls.js";',
        "const mat = new THREE.ShaderMaterial({ uniforms: { tint: { value: 1 } } });",
        "mat.onBeforeCompile = () => {};",
        "const light = new THREE.AmbientLight('white', 0.4);",
        "const ok = new THREE.Color('#ff0000');",
      ].join("\n"),
    );
    const result = await check(dir);
    const byKind = (kind) => result.findings.filter((f) => f.kind === kind);
    assert.ok(byKind("import").some((f) => f.spec === "three" && f.status === "supported"));
    assert.ok(byKind("import").some((f) => f.spec === "three/addons/controls/OrbitControls" && f.status === "supported"));
    assert.ok(byKind("import").some((f) => f.spec === "three/addons/controls/TransformControls" && f.status === "missing"));
    assert.ok(byKind("shader-uniform").some((f) => f.status === "partial"));
    assert.ok(byKind("onBeforeCompile").some((f) => f.status === "partial"));
    const colorFindings = byKind("css-color-string");
    assert.ok(colorFindings.some((f) => f.detail.includes('"white"')), "named color string should be flagged");
    assert.ok(!colorFindings.some((f) => f.detail.includes("#ff0000")), "a real hex color should not be flagged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("warns up front when the project's installed webpack is version 4", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-webpack4-"));
  try {
    mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
    writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "4.41.6" }));
    const result = await check(dir);
    assert.match(result.bundlerWarning, /webpack is version 4/);
    assert.match(result.bundlerWarning, /import\.meta/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no bundler warning for webpack 5", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-webpack5-"));
  try {
    mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
    writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "5.75.0" }));
    const result = await check(dir);
    assert.equal(result.bundlerWarning, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("warns about both steps when the project's three.js predates r152", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-three147-"));
  try {
    mkdirSync(join(dir, "node_modules/three"), { recursive: true });
    writeFileSync(join(dir, "node_modules/three/package.json"), JSON.stringify({ name: "three", version: "0.147.0" }));
    const result = await check(dir);
    assert.match(result.versionWarning, /r147/);
    assert.match(result.versionWarning, /ColorManagement/);
    assert.match(result.versionWarning, /r152/);
    assert.match(result.versionWarning, /r155/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("warns about only the lighting step for a project between r152 and r154", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-three153-"));
  try {
    mkdirSync(join(dir, "node_modules/three"), { recursive: true });
    writeFileSync(join(dir, "node_modules/three/package.json"), JSON.stringify({ name: "three", version: "0.153.0" }));
    const result = await check(dir);
    assert.match(result.versionWarning, /r153/);
    assert.match(result.versionWarning, /r155/);
    assert.doesNotMatch(result.versionWarning, /ColorManagement/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no version warning for current three.js", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-three188-"));
  try {
    mkdirSync(join(dir, "node_modules/three"), { recursive: true });
    writeFileSync(join(dir, "node_modules/three/package.json"), JSON.stringify({ name: "three", version: "0.188.0" }));
    const result = await check(dir);
    assert.equal(result.versionWarning, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("flags a raw three.js <script> tag in HTML", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-html-"));
  try {
    writeFileSync(join(dir, "index.html"), '<script src="https://unpkg.com/three@0.169.0/build/three.module.js"></script>');
    const result = await check(dir);
    assert.ok(result.findings.some((f) => f.kind === "script-tag" && f.status === "missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
