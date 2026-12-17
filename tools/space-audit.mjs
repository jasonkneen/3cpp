// Static discovery across the entire game, including routes outside the rover example.
import ts from "../../space/node_modules/typescript/lib/typescript.js";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as engine from "../src/metal.js";
const root = "../space/src/";
const files = readdirSync(root, { recursive: true })
  .filter((x) => /\.[cm]?[jt]sx?$/.test(x))
  .sort();
const report = {
  revision: execFileSync("git", ["-C", "../space", "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  files: files.length,
  symbols: {},
  methods: {},
  addons: {},
  hooks: [],
};
for (const file of files) {
  const ast = ts.createSourceFile(
    file,
    readFileSync(root + file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const namespaces = new Set();
  function record(map, key, node) {
    const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
    (map[key] ??= []).push(file + ":" + line);
  }
  for (const node of ast.statements) {
    if (!ts.isImportDeclaration(node)) continue;
    const spec = node.moduleSpecifier.text;
    if (spec.startsWith("three/")) record(report.addons, spec, node);
    if (spec !== "three") continue;
    const bindings = node.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    else
      for (const item of bindings.elements)
        record(report.symbols, (item.propertyName ?? item.name).text, item);
  }
  function walk(n) {
    if (ts.isPropertyAccessExpression(n)) {
      if (ts.isIdentifier(n.expression) && namespaces.has(n.expression.text))
        record(report.symbols, n.name.text, n);
      if (
        n.name.text === "onBeforeCompile" &&
        ts.isBinaryExpression(n.parent) &&
        n.parent.left === n &&
        n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      )
        record(report, "hooks", n);
      if (
        n.expression.getText(ast) === "renderer" &&
        ts.isCallExpression(n.parent) &&
        n.parent.expression === n
      )
        record(report.methods, n.name.text, n);
    }
    ts.forEachChild(n, walk);
  }
  walk(ast);
}
report.missingExports = Object.keys(report.symbols)
  .filter((k) => !(k in engine))
  .sort();
report.missingMethods = Object.keys(report.methods)
  .filter((k) => typeof engine.WebGLRenderer.prototype[k] !== "function")
  .sort();
mkdirSync("dist/space", { recursive: true });
writeFileSync("dist/space/audit.json", JSON.stringify(report, null, 2));
console.log({
  files: files.length,
  symbols: Object.keys(report.symbols).length,
  methods: Object.keys(report.methods).length,
  addons: Object.keys(report.addons).length,
  hooks: report.hooks.length,
  missingExports: report.missingExports,
  missingMethods: report.missingMethods,
});
