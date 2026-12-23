// `npx 3cpp check <project>`: parses a project (real TS/JS AST, not text
// search) and reports every three.js import, class and option use, against
// the support table generated from 3cpp's own exports. Exit code is nonzero
// if anything is "missing", so CI can gate on it.
import { readFileSync, existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  reservedShaderNames,
  onBeforeCompileChunks,
  behaviorGaps,
  colorAcceptingConstructors,
  colorAcceptingProperties,
  transformVectorProperties,
} from "./port-notes.mjs";

const HEX_COLOR = /^#?[0-9a-fA-F]{3}$|^#?[0-9a-fA-F]{6}$/;

const root = dirname(dirname(fileURLToPath(import.meta.url)));

// src/defaults-unhonoured.json (compat's, same convention as
// constants-unhonoured.json): a flat array of "Class.prop" strings for
// material/light/texture properties three accepts but 3cpp's renderer
// doesn't act on yet. Flattened to a property-name -> owning-class-names map,
// since the checker has no type info to confirm which class an object
// literal or property assignment actually belongs to (same limitation as
// colorAcceptingProperties above).
function loadDefaultsUnhonoured() {
  const path = join(root, "src/defaults-unhonoured.json");
  const map = new Map();
  if (!existsSync(path)) return map;
  for (const entry of JSON.parse(readFileSync(path, "utf8"))) {
    const [className, prop] = entry.split(".");
    if (!map.has(prop)) map.set(prop, []);
    map.get(prop).push(className);
  }
  return map;
}
const defaultsUnhonoured = loadDefaultsUnhonoured();
const IGNORE = new Set(["node_modules", "dist", "build", ".git", ".next", "out"]);
const CODE_EXT = new Set([".js", ".jsx", ".mjs", ".ts", ".tsx", ".mts", ".cts"]);

// "typescript" is a declared dependency: anywhere this is actually installed
// (npm install'd by a user, or this repo's own node_modules) it resolves
// normally. No fallback search path here on purpose: a package's installed
// copy should never need to go looking outside its own node_modules.
async function loadTypescript() {
  return (await import("typescript")).default;
}

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (IGNORE.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (CODE_EXT.has(extname(entry.name))) out.push(full);
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

function loadSupportTable() {
  const path = join(root, "tools/port-support-table.json");
  if (!existsSync(path)) throw new Error("Run `npm run build:port` first to generate tools/port-support-table.json");
  return JSON.parse(readFileSync(path, "utf8"));
}

function classifyImport(spec, table, exportName) {
  if (spec === "three" || spec === "three/webgpu") {
    if (!exportName) return { status: "supported", detail: "core (namespace)" };
    const core = table.core.find((e) => e.name === exportName);
    return core ? { status: core.status, detail: exportName, caveat: core.caveat } : { status: "missing", detail: exportName };
  }
  if (spec === "three/tsl") {
    if (!exportName) return { status: "supported", detail: "tsl (namespace)" };
    return table.tsl.includes(exportName) ? { status: "supported", detail: exportName } : { status: "missing", detail: exportName };
  }
  const addon = spec.match(/^three\/(?:addons|examples\/jsm)\/(.+?)(?:\.js)?$/);
  if (addon) {
    const path = addon[1];
    if (table.addons.some((a) => a.path === path && a.status === "supported")) return { status: "supported", detail: path };
    if (table.missingAddons.some((a) => a.path === path)) return { status: "missing", detail: path };
    return { status: "unknown", detail: path };
  }
  return { status: "unknown", detail: spec };
}

function checkFile(ts, file, table, findings) {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".html")) {
    checkHtml(file, text, findings);
    return;
  }
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".jsx") ? ts.ScriptKind.JSX : file.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const line = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const threeNames = new Map(); // local identifier -> three export/spec info
  let hasThree = false;

  // A named import is checked against the real export list right away. A
  // namespace import ("import * as THREE") can't be checked until we see
  // which property the code actually reads off it, so it's checked lazily at
  // each THREE.Something use instead (see the PropertyAccessExpression case
  // below), and the import line itself is recorded as "supported (namespace)".
  function record(spec, localName, line_, exportName, isNamespace) {
    hasThree = true;
    const isCore = spec === "three" || spec === "three/webgpu" || spec === "three/tsl";
    const c = classifyImport(spec, table, isCore ? exportName : null);
    findings.push({ file, line: line_, kind: "import", spec: isCore && exportName ? `${spec}:${exportName}` : spec, ...c });
    if (localName) threeNames.set(localName, { spec, isNamespace });
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /^three(\/|$)/.test(node.moduleSpecifier.text)) {
      const spec = node.moduleSpecifier.text.replace(/\.js$/, "");
      const ln = line(node.getStart(sf));
      const clause = node.importClause;
      if (clause?.name) record(spec, clause.name.text, ln);
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) record(spec, clause.namedBindings.name.text, ln, null, true);
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const el of clause.namedBindings.elements) record(spec, el.name.text, ln, (el.propertyName ?? el.name).text);
      if (!clause) record(spec, null, ln);
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isRequireOrImport = (ts.isIdentifier(callee) && callee.text === "require") || callee.kind === ts.SyntaxKind.ImportKeyword;
      if (isRequireOrImport && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && /^three(\/|$)/.test(node.arguments[0].text))
        record(node.arguments[0].text.replace(/\.js$/, ""), null, line(node.getStart(sf)));
    }
    // A property read off a namespace import (THREE.AxesHelper) is the first
    // point a namespace import can actually be checked against the real
    // export list; only check the outermost access of a chain.
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && threeNames.get(node.expression.text)?.isNamespace) {
      const info = threeNames.get(node.expression.text);
      const c = classifyImport(info.spec, table, node.name.text);
      findings.push({ file, line: line(node.getStart(sf)), kind: "namespace-use", spec: `${info.spec}:${node.name.text}`, ...c });
    }
    // ShaderMaterial / RawShaderMaterial construction with a reserved name,
    // and any color-accepting constructor given a non-hex string, whether
    // imported by name (`new ShaderMaterial(...)`) or off a namespace import
    // (`new THREE.ShaderMaterial(...)`).
    if (ts.isNewExpression(node)) {
      let ctorName = null;
      if (ts.isIdentifier(node.expression)) ctorName = node.expression.text;
      else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && threeNames.has(node.expression.expression.text))
        ctorName = node.expression.name.text;
      if ((ctorName === "ShaderMaterial" || ctorName === "RawShaderMaterial") && node.arguments?.[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
        for (const prop of node.arguments[0].properties) {
          const name = prop.name && ts.isIdentifier(prop.name) ? prop.name.text : null;
          if (name === "uniforms" && ts.isPropertyAssignment(prop) && ts.isObjectLiteralExpression(prop.initializer))
            for (const u of prop.initializer.properties) {
              const uname = u.name && ts.isIdentifier(u.name) ? u.name.text : null;
              if (uname && reservedShaderNames.includes(uname))
                findings.push({ file, line: line(prop.getStart(sf)), kind: "shader-uniform", status: "partial", detail: `uniform "${uname}" collides with 3cpp's built-in shader block` });
            }
        }
      }
      if (ctorName && colorAcceptingConstructors.includes(ctorName))
        for (const arg of node.arguments ?? [])
          if (ts.isStringLiteral(arg) && !HEX_COLOR.test(arg.text)) colorFindings.push({ line: line(arg.getStart(sf)), value: arg.text });
    }
    // The checker can't see behavior, only names, so a few known behavior
    // gaps (not missing exports) are checked by pattern instead: here, a
    // non-hex string given anywhere three expects a color.
    if (ts.isPropertyAssignment(node) && node.name && ts.isIdentifier(node.name) && colorAcceptingProperties.includes(node.name.text) && ts.isStringLiteral(node.initializer) && !HEX_COLOR.test(node.initializer.text))
      colorFindings.push({ line: line(node.initializer.getStart(sf)), value: node.initializer.text });
    // onBeforeCompile hooks: supported only for a fixed set of chunks, which
    // this cannot verify statically, so it is always reported as partial.
    if (ts.isPropertyAccessExpression(node) && node.name.text === "onBeforeCompile")
      findings.push({ file, line: line(node.getStart(sf)), kind: "onBeforeCompile", status: "partial", detail: `only rewrites these chunks: ${onBeforeCompileChunks.join(", ")}` });
    // position/scale/rotation/quaternion are native-memory vectors: spread or
    // Object.keys()/values()/entries() on one won't see x/y/z/w the way a
    // plain vector would (JSON.stringify works, via a dedicated toJSON hook).
    // Soft flag only - this can't tell a real Vector3 from an unrelated
    // object with the same property name.
    if (ts.isSpreadAssignment(node) && ts.isPropertyAccessExpression(node.expression) && transformVectorProperties.includes(node.expression.name.text))
      findings.push({ file, line: line(node.getStart(sf)), kind: "transform-vector-reflection", status: "partial", detail: `{...${node.expression.getText(sf)}}: spreading a native-memory vector/quaternion won't copy x/y/z/w; use .clone() or read them by name instead` });
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Object" && ["keys", "values", "entries"].includes(node.expression.name.text)) {
      const arg = node.arguments[0];
      if (arg && ts.isPropertyAccessExpression(arg) && transformVectorProperties.includes(arg.name.text))
        findings.push({ file, line: line(node.getStart(sf)), kind: "transform-vector-reflection", status: "partial", detail: `Object.${node.expression.name.text}(${arg.getText(sf)}): won't see x/y/z/w on a native-memory vector/quaternion; use .clone() or read them by name instead` });
    }
    // defaults-unhonoured.json (compat's): a property three accepts but
    // 3cpp's renderer doesn't act on yet - accepted, silently not drawn, not
    // a missing export. Checked wherever the name is set, whether as an
    // object-literal property (material constructor options) or a plain
    // property assignment (e.g. light.power = ...). No type info, so this
    // can't confirm the object is really one of the owning classes.
    if (ts.isPropertyAssignment(node) && node.name && ts.isIdentifier(node.name) && defaultsUnhonoured.has(node.name.text)) {
      const classes = defaultsUnhonoured.get(node.name.text);
      findings.push({ file, line: line(node.getStart(sf)), kind: "default-unhonoured", status: "partial", detail: `${node.name.text}: accepted on ${classes.join("/")} but not yet drawn by the renderer` });
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && defaultsUnhonoured.has(node.left.name.text)) {
      const classes = defaultsUnhonoured.get(node.left.name.text);
      findings.push({ file, line: line(node.getStart(sf)), kind: "default-unhonoured", status: "partial", detail: `${node.left.name.text}: accepted on ${classes.join("/")} but not yet drawn by the renderer` });
    }
    ts.forEachChild(node, visit);
  }
  const colorFindings = [];
  visit(sf);
  // Only report these once the file is confirmed to actually reference
  // three.js, so an unrelated `{ color: 'name' }` elsewhere isn't flagged.
  if (hasThree) {
    const gap = behaviorGaps.cssColorString;
    if (gap.status !== "fixed")
      for (const c of colorFindings)
        findings.push({ file, line: c.line, kind: "css-color-string", status: gap.status, detail: `"${c.value}": ${gap.description}` });
  }
  return hasThree;
}

function checkHtml(file, text, findings) {
  const importMapMatch = text.match(/<script[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (importMapMatch) {
    try {
      const map = JSON.parse(importMapMatch[1]);
      for (const [spec, target] of Object.entries(map.imports ?? {}))
        if (spec === "three" || spec.startsWith("three/"))
          findings.push({ file, line: 1, kind: "importmap", spec, status: /3cpp/.test(target) ? "supported" : "missing", detail: target });
    } catch {
      findings.push({ file, line: 1, kind: "importmap", status: "unknown", detail: "could not parse import map JSON" });
    }
  }
  for (const m of text.matchAll(/<script[^>]*src=["']([^"']*three[^"']*)["']/gi))
    findings.push({ file, line: 1, kind: "script-tag", status: "missing", detail: `${m[1]} loads three.js directly; remove it and switch to 3cpp` });
}

// webpack 4 and earlier can't parse 3cpp's normal bundle: Emscripten's own
// glue code emits `import.meta.url` and optional chaining
// (`globalThis.process?.versions?.node`), confirmed by parsing dist/3cpp.js
// directly with webpack 4's bundled acorn (7.1.1, predates optional-chaining
// support, added in 7.4.0). This is NOT a block, though: tools/port-webpack.mjs
// detects the installed webpack version itself and aliases to a downleveled
// copy (dist/3cpp-webpack4.js) automatically - confirmed by a real webpack
// 4.47.0 build + render in Chrome. See "webpack 4" in
// skills/port-threejs/references/ported-projects.md for the full writeup.
// Detected from the project's own installed webpack, so this is a real
// finding, not a guess from a version range in package.json.
function webpackMajor(projectDir) {
  const pkgPath = join(projectDir, "node_modules/webpack/package.json");
  if (!existsSync(pkgPath)) return null;
  const { version } = JSON.parse(readFileSync(pkgPath, "utf8"));
  return Number(version.split(".")[0]);
}

// three.js versions as 0.MAJOR.0: MAJOR is its "revision" (r-number). These
// are two separate steps, not one (confirmed by installing every published
// patch from 0.150.0 through 0.155.0 and diffing three's own source, not
// from memory - see "three version defaults" in
// skills/port-threejs/references/ported-projects.md):
//   r152: ColorManagement.enabled and the output colour space default flip
//         (useLegacyLights is still true/legacy at this point).
//   r155: useLegacyLights flips to false (physically-correct becomes the
//         default); removed entirely by r165.
// A project pinned before either sees visibly different colours and/or
// lighting on an otherwise perfect port, through no fault of 3cpp (which
// matches current three).
const THREE_COLOR_MANAGEMENT_BREAK = 152;
const THREE_LEGACY_LIGHTS_BREAK = 155;

function threeRevision(projectDir) {
  const pkgPath = join(projectDir, "node_modules/three/package.json");
  if (!existsSync(pkgPath)) return null;
  const { version } = JSON.parse(readFileSync(pkgPath, "utf8"));
  const parts = version.split(".").map(Number);
  return parts[1] ?? parts[0];
}

export async function check(projectDir) {
  const ts = await loadTypescript();
  const table = loadSupportTable();
  const files = await walk(projectDir);
  const findings = [];
  let filesWithThree = 0;
  for (const file of files) if (checkFile(ts, file, table, findings)) filesWithThree++;
  const major = webpackMajor(projectDir);
  const bundlerNote =
    major !== null && major < 5
      ? `installed webpack is version ${major}: tools/port-webpack.mjs's threeResolve() detects this and aliases to dist/3cpp-webpack4.js automatically (a downleveled copy - webpack ${major}'s own parser doesn't support import.meta or optional chaining, both used by Emscripten's generated glue code). No action needed beyond using threeResolve() as documented. On Node 17+, also set NODE_OPTIONS=--openssl-legacy-provider for webpack ${major}'s own MD4-based hashing (unrelated to 3cpp).`
      : null;
  const rev = threeRevision(projectDir);
  const needsColorStep = rev !== null && rev < THREE_COLOR_MANAGEMENT_BREAK;
  const needsLightsStep = rev !== null && rev < THREE_LEGACY_LIGHTS_BREAK;
  const versionWarning = needsColorStep
    ? `project is on three r${rev}, before r${THREE_COLOR_MANAGEMENT_BREAK} changed ColorManagement.enabled and the output colour space default, and before r${THREE_LEGACY_LIGHTS_BREAK} changed the light intensity/falloff formula. 3cpp matches current three, so colours and lighting will look visibly different from this project's usual look (not a missing feature). See "three version defaults" in skills/port-threejs/references/ported-projects.md.`
    : needsLightsStep
      ? `project is on three r${rev}, before r${THREE_LEGACY_LIGHTS_BREAK} changed the light intensity/falloff formula (colour management already matches, since r${THREE_COLOR_MANAGEMENT_BREAK}). 3cpp matches current three, so lighting will look visibly different from this project's usual look (not a missing feature). See "three version defaults" in skills/port-threejs/references/ported-projects.md.`
      : null;
  return {
    files: files.length,
    filesWithThree,
    bundlerNote,
    versionWarning,
    findings: findings.map((f) => ({ ...f, file: relative(projectDir, f.file) })),
  };
}

function report(result) {
  const byStatus = { supported: [], partial: [], missing: [], unknown: [] };
  for (const f of result.findings) (byStatus[f.status] ?? byStatus.unknown).push(f);
  if (result.bundlerNote) console.log(`NOTE: ${result.bundlerNote}\n`);
  if (result.versionWarning) console.log(`NOTE: ${result.versionWarning}\n`);
  console.log(`3cpp check: ${result.filesWithThree} of ${result.files} files reference three.js\n`);
  for (const status of ["missing", "partial", "unknown", "supported"]) {
    if (!byStatus[status].length) continue;
    console.log(`${status.toUpperCase()} (${byStatus[status].length})`);
    for (const f of byStatus[status]) console.log(`  ${f.file}:${f.line}  ${f.kind}  ${f.spec ?? f.detail ?? ""}${f.spec && f.detail ? "  " + f.detail : ""}`);
    console.log();
  }
  return byStatus.missing.length === 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: 3cpp check <project-dir>");
    process.exit(1);
  }
  const result = await check(dir);
  const ok = report(result);
  process.exit(ok ? 0 : 1);
}
