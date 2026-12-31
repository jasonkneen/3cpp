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
        'import { FBXLoader } from "three/addons/loaders/FBXLoader.js";',
        'import { DRACOLoader, DRACO_GLTF_CONFIG } from "three/addons/loaders/DRACOLoader.js";',
        'import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";',
        "new GLTFLoader().setDRACOLoader(new DRACOLoader());",
        "new THREE.RawShaderMaterial({ uniforms: { fog: {}, lights: {}, sun: {}, direction: {} } });",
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
    assert.ok(byKind("import").some((f) => f.spec === "three/addons/loaders/FBXLoader" && f.status === "missing"));
    const draco = byKind("import").filter((f) => f.spec === "three/addons/loaders/DRACOLoader");
    assert.equal(draco.length, 2);
    assert.ok(draco.every((f) => f.status === "supported" && f.caveat.includes("draco_decoder_gltf.wasm")));
    const gltf = byKind("import").find((f) => f.spec === "three/examples/jsm/loaders/GLTFLoader");
    assert.equal(gltf.status, "partial");
    assert.match(gltf.caveat, /setDRACOLoader/);
    assert.deepEqual(byKind("shader-uniform"), []);
    assert.ok(byKind("onBeforeCompile").some((f) => f.status === "partial"));
    // CSS named color strings are fixed now (confirmed directly: new
    // Color("white"/"red"/"cornflowerblue"/"rebeccapurple") all give correct
    // rgb), so behaviorGaps.cssColorString.status is "fixed" and the checker
    // must not flag them as a gap any more.
    assert.deepEqual(byKind("css-color-string"), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("notes (not blocks) when the project's installed webpack is version 4", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-webpack4-"));
  try {
    mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
    writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "4.41.6" }));
    const result = await check(dir);
    assert.match(result.bundlerNote, /webpack is version 4/);
    assert.match(result.bundlerNote, /3cpp-webpack4\.js/);
    assert.match(result.bundlerNote, /NODE_OPTIONS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no bundler note for webpack 5", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-webpack5-"));
  try {
    mkdirSync(join(dir, "node_modules/webpack"), { recursive: true });
    writeFileSync(join(dir, "node_modules/webpack/package.json"), JSON.stringify({ name: "webpack", version: "5.75.0" }));
    const result = await check(dir);
    assert.equal(result.bundlerNote, null);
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

test("flags spread/Object.keys on a native-memory transform vector, not a plain property", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-vecspread-"));
  try {
    writeFileSync(
      join(dir, "main.js"),
      [
        'import * as THREE from "three";',
        "const mesh = new THREE.Mesh();",
        "const copy1 = { ...mesh.position };",
        "const keys = Object.keys(mesh.scale);",
        "const values = Object.values(mesh.rotation);",
        "const entries = Object.entries(mesh.quaternion);",
        "const fine = { ...mesh.userData };",
        "const fineKeys = Object.keys(mesh.userData);",
      ].join("\n"),
    );
    const result = await check(dir);
    const findings = result.findings.filter((f) => f.kind === "transform-vector-reflection");
    assert.equal(findings.length, 4);
    assert.ok(findings.every((f) => f.status === "partial"));
    assert.ok(!result.findings.some((f) => f.kind === "transform-vector-reflection" && f.detail.includes("userData")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("flags a defaults-unhonoured property set as an object-literal option or a plain assignment", async () => {
  const dir = mkdtempSync(join(tmpdir(), "3cpp-check-defaults-"));
  try {
    writeFileSync(
      join(dir, "main.js"),
      [
        'import * as THREE from "three";',
        "const mat = new THREE.MeshPhongMaterial({ reflectivity: 0.5 });",
        "const line = new THREE.LineBasicMaterial({ linewidth: 2 });",
        "const light = new THREE.PointLight(0xffffff, 1);",
        "light.power = 800;",
        "mat.precision = 'lowp';",
        "const points = new THREE.PointsMaterial({ sizeAttenuation: true });",
      ].join("\n"),
    );
    const result = await check(dir);
    const findings = result.findings.filter((f) => f.kind === "default-unhonoured");
    assert.ok(findings.some((f) => f.detail.startsWith("linewidth:") && f.status === "partial"));
    assert.ok(findings.some((f) => f.detail.startsWith("precision:") && f.status === "partial"));
    assert.ok(!findings.some((f) => /^(power|reflectivity|sizeAttenuation):/.test(f.detail)));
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
