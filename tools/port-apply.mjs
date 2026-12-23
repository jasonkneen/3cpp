// `3cpp port <dir>` (print by default; --apply to write; --undo to go back):
// detects the bundler from the project's own config files, and either
// prints the exact change it would make (and the checker's output) or
// writes it. Only ever touches one build-config file (or adds one new
// import map file + one <script> tag for a plain-HTML project) - never
// project source.
//
// Every edit is a pure insertion: an exact string spliced in at an AST
// offset, computed by parsing the real config with TypeScript (never a
// printer, which could reformat or reorder things the project's own author
// wrote on purpose) and never guessed. If the config's shape isn't one this
// recognises - a function, an already-merged config, an alias for "three"
// already pointing somewhere else - nothing is written: the exact lines to
// paste, and where, are printed instead.
//
// State for --undo is a JSON sidecar (<project>/.3cpp-port-state.json),
// holding the untouched original text and the exact strings that were
// inserted. --undo restores the original text outright if the config is
// still byte-identical to what --apply left; otherwise it removes each
// inserted string only if it still occurs in the file exactly once, or
// stops and prints a diff rather than guess which copy to remove. A second
// --apply while state exists and the inserts are already present is a
// no-op, and never overwrites the state file (so the first backup is never
// lost to a second run).
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { check, report, webpackMajor } from "./port-check.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const STATE_FILE = ".3cpp-port-state.json";

async function loadTS() {
  return (await import("typescript")).default;
}

function hash(text) {
  return createHash("sha256").update(text).digest("hex");
}

// Resolves "3cpp" the way the target *project* would, never this CLI's own
// location - a project with its own, differently-versioned 3cpp install
// must be checked against that copy, not this repo's.
function installedVersion(projectDir) {
  try {
    // createRequire needs an absolute path - a relative projectDir (e.g. the
    // "." a user would actually type) throws ERR_INVALID_ARG_VALUE otherwise.
    const require = createRequire(join(resolve(projectDir), "package.json"));
    const pkg = require("3cpp/package.json");
    return pkg.version;
  } catch {
    return null;
  }
}

function findConfig(dir, names) {
  for (const name of names) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

export function detectProject(dir) {
  const vite = findConfig(dir, ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"]);
  if (vite) return { type: "vite", configPath: vite };
  const webpack = findConfig(dir, ["webpack.config.js", "webpack.config.cjs", "webpack.config.mjs"]);
  if (webpack) return { type: "webpack", configPath: webpack };
  const next = findConfig(dir, ["next.config.ts", "next.config.js", "next.config.mjs"]);
  if (next) return { type: "next", configPath: next };
  return { type: "html" };
}

const PASTE_HINT = 'import { threePlugin } from "3cpp/tools/port-vite.mjs";\n// add threePlugin() to your config\'s plugins array';

// Finds a plain-identifier property (`plugins: ...`, not `"plugins": ...`,
// `[x]: ...`, or a bare `plugins,` shorthand - those aren't assumed to mean
// the same thing, and a splice-only editor can't safely rewrite them).
function namedProperty(ts, objectLit, name) {
  return objectLit.properties.find((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name);
}

// A property's key as plain text, in any form - identifier, quoted string,
// computed (`["plugins"]: ...`), or shorthand - or null for a spread.
function keyText(ts, p) {
  if (ts.isShorthandPropertyAssignment(p)) return p.name.text;
  if (!p.name) return null;
  if ("text" in p.name) return p.name.text;
  if (ts.isComputedPropertyName(p.name) && p.name.expression && "text" in p.name.expression) return p.name.expression.text;
  return null;
}

// True if *any* property looks like it's named `name`, in any form. Used to
// catch a form namedProperty() can't see, rather than silently treating it
// as absent and inserting a second, competing property.
function anyKeyNamed(ts, objectLit, name) {
  return objectLit.properties.some((p) => keyText(ts, p) === name);
}

// True if any property's key matches `regex` - used for the "does this
// already alias three.js" check, which has to catch webpack's exact-match
// suffix form ("three$") and subpath form ("three/addons") too, not just a
// plain "three" key.
function anyKeyMatching(ts, objectLit, regex) {
  return objectLit.properties.some((p) => {
    const t = keyText(ts, p);
    return t != null && regex.test(t);
  });
}

const THREE_ALIAS_KEY = /^three(\$|\/|$)/;

// Returns one of:
//   { ok: true, edits: [{ at, insert }] }  - a concrete set of insertions
//   { ok: "noop" }                         - already applied
//   { ok: false, reason, paste }           - refuse; paste is what to add by hand
function planVite(ts, text, file) {
  const kind = /\.m?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";

  if (text.includes("3cpp/tools/port-vite.mjs")) return { ok: "noop" };

  let defaultExport = null;
  for (const stmt of sf.statements) if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) defaultExport = stmt.expression;
  if (!defaultExport) {
    return { ok: false, reason: "no `export default` found in this config", paste: PASTE_HINT };
  }

  let objectLit = null;
  if (ts.isCallExpression(defaultExport)) {
    const callee = defaultExport.expression;
    const calleeName = ts.isIdentifier(callee) ? callee.text : null;
    if (calleeName !== "defineConfig") {
      return { ok: false, reason: `default export calls "${calleeName ?? "<expression>"}", not defineConfig()`, paste: PASTE_HINT };
    }
    const arg = defaultExport.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) {
      return {
        ok: false,
        reason: arg ? "defineConfig()'s argument isn't a plain object literal (a function config isn't handled)" : "defineConfig() is called with no argument",
        paste: PASTE_HINT,
      };
    }
    objectLit = arg;
  } else if (ts.isObjectLiteralExpression(defaultExport)) {
    objectLit = defaultExport;
  } else {
    return { ok: false, reason: "default export is neither defineConfig({...}) nor a plain object literal", paste: PASTE_HINT };
  }

  // A spread could be hiding a "plugins" or "resolve" key this scan can't
  // see - inserting a second, competing key would be silently wrong (the
  // spread could win, or TS could reject the duplicate), so refuse outright
  // rather than guess which wins.
  if (objectLit.properties.some((p) => ts.isSpreadAssignment(p))) {
    return { ok: false, reason: "the config object contains a spread (`...x`) - can't tell whether it already defines plugins/resolve without evaluating it", paste: PASTE_HINT };
  }

  const pluginsProp = namedProperty(ts, objectLit, "plugins");
  // Catch a "plugins" written in a form the scan above doesn't match
  // (quoted key, computed key, or shorthand) rather than silently treating
  // it as absent and inserting a second, competing "plugins:" property.
  if (!pluginsProp && anyKeyNamed(ts, objectLit, "plugins")) {
    return { ok: false, reason: '"plugins" is written in a form this tool doesn\'t edit (quoted key, computed key, or shorthand)', paste: PASTE_HINT };
  }
  if (pluginsProp && !ts.isArrayLiteralExpression(pluginsProp.initializer)) {
    return { ok: false, reason: '"plugins" exists but isn\'t a plain array literal', paste: PASTE_HINT };
  }

  // An existing alias for "three" (hand-rolled, or from an earlier port
  // attempt using a different recipe) means this project already decided
  // where "three" resolves - don't silently add a second plugin on top.
  // Vite's alias keys can use the same "three$"/"three/..." forms webpack
  // does, so this has to catch those too, not just an exact "three" key -
  // and refuse, rather than silently ignore, a resolve/alias that exists
  // but isn't a plain object this tool can actually read.
  const resolveProp = namedProperty(ts, objectLit, "resolve");
  if (resolveProp) {
    if (!ts.isObjectLiteralExpression(resolveProp.initializer)) {
      return { ok: false, reason: '"resolve" exists but isn\'t a plain object literal', paste: PASTE_HINT };
    }
    const aliasProp = namedProperty(ts, resolveProp.initializer, "alias");
    if (aliasProp) {
      if (!ts.isObjectLiteralExpression(aliasProp.initializer)) {
        return { ok: false, reason: '"resolve.alias" exists but isn\'t a plain object literal', paste: PASTE_HINT };
      }
      if (anyKeyMatching(ts, aliasProp.initializer, THREE_ALIAS_KEY)) {
        return { ok: false, reason: '"resolve.alias" already has a "three" entry - this project already redirects three.js by hand', paste: PASTE_HINT };
      }
    }
  }

  const imports = sf.statements.filter(ts.isImportDeclaration);
  const importLine = `import { threePlugin } from "3cpp/tools/port-vite.mjs";`;
  const edits = imports.length
    ? [{ at: imports[imports.length - 1].getEnd(), insert: nl + importLine }]
    : [{ at: 0, insert: importLine + nl }];

  if (pluginsProp) {
    const arr = pluginsProp.initializer;
    if (arr.elements.length === 0) edits.push({ at: arr.getStart() + 1, insert: "threePlugin()" });
    else edits.push({ at: arr.elements[arr.elements.length - 1].getEnd(), insert: ", threePlugin()" });
  } else {
    edits.push({ at: objectLit.getStart() + 1, insert: `${nl}  plugins: [threePlugin()],` });
  }

  return { ok: true, edits };
}

// The exact recipe depends on webpack's major version and module kind -
// different enough (webpack 4 can't even load the ESM helper at all, so it
// gets a completely different plain-require() recipe) that a single hint
// string would mislead someone trying to paste it in.
function webpackPasteHint(esm, major) {
  if (major !== null && major < 5) {
    return [
      'const { dirname, join } = require("path");',
      'const distDir = dirname(require.resolve("3cpp"));',
      "module.exports = {",
      "  // ...your existing config",
      "  resolve: {",
      "    alias: {",
      '      "three/webgpu$": join(distDir, "3cpp-webpack4.js"),',
      '      "three/tsl$": join(distDir, "3cpp-tsl-webpack4.js"),',
      '      "three$": join(distDir, "3cpp-webpack4.js"),',
      '      "three/addons": join(distDir, "addons"),',
      '      "three/examples/jsm": join(distDir, "addons"),',
      "    },",
      "  },",
      "};",
    ].join("\n");
  }
  if (esm) {
    return 'import { threeResolve } from "3cpp/tools/port-webpack.mjs";\n// merge threeResolve() into your config\'s resolve.alias';
  }
  return [
    "module.exports = (async () => {",
    '  const { threeResolve } = await import("3cpp/tools/port-webpack.mjs");',
    "  return {",
    "    // ...your existing config",
    "    resolve: threeResolve(),",
    "  };",
    "})();",
  ].join("\n");
}

function isESMFile(file, dir) {
  if (file.endsWith(".mjs")) return true;
  if (file.endsWith(".cjs")) return false;
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).type === "module";
  } catch {
    return false;
  }
}

// Finds `module.exports = <expr>;` at the top level and returns <expr>, or
// null if there's no such assignment (destructured exports, exports.foo =,
// a webpack-merge call, etc. - all refused, not guessed at).
function findCjsExports(ts, sf) {
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt)) continue;
    const expr = stmt.expression;
    if (!ts.isBinaryExpression(expr) || expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
    const left = expr.left;
    if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && left.expression.text === "module" && left.name.text === "exports") {
      return expr.right;
    }
  }
  return null;
}

// Counts every top-level-reachable `module.exports` reference, not just the
// one being edited - a later `module.exports.devServer = ...` would land on
// the Promise this wraps the config in, silently breaking the build. Refuse
// rather than only handle the single-assignment case and miss that.
function countModuleExportsRefs(ts, sf) {
  let count = 0;
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "module" && node.name.text === "exports") {
      count++;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return count;
}

// Same shape as planVite - never guesses, only ever inserts. Unlike Vite's
// plugin, webpack's recipe (switch.md's "webpack" section) is a resolve.alias
// merge, so the edit targets resolve.alias instead of a plugins array. A
// CommonJS config additionally can't just `require()` port-webpack.mjs (it's
// ESM, and webpack-cli's own require shim can't load ESM even where Node's
// own require(esm) would) - switch.md's own recipe wraps the whole config in
// an async IIFE with a dynamic import instead, which this mirrors exactly as
// a pair of insertions around the existing object literal, changing nothing
// inside it. webpack 4 can't load that recipe at all (its own config loader
// doesn't accept a promise, and webpack-cli's require shim can't load the
// ESM helper either) - switch.md's webpack 4 section has a completely
// different plain-require() recipe instead, which this refuses to and
// prints rather than try to write.
function planWebpack(ts, text, file, dir) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const esm = isESMFile(file, dir);
  const major = webpackMajor(dir);
  const pasteHint = webpackPasteHint(esm, major);

  if (text.includes("3cpp/tools/port-webpack.mjs")) return { ok: "noop" };

  if (major !== null && major < 5) {
    return { ok: false, reason: `installed webpack is version ${major}: it can't load the async-IIFE/dynamic-import recipe this tool writes for webpack 5+ at all - see the plain require() recipe for webpack 4 instead`, paste: pasteHint };
  }

  let objectLit;
  if (esm) {
    let defaultExport = null;
    for (const stmt of sf.statements) if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) defaultExport = stmt.expression;
    if (!defaultExport) return { ok: false, reason: "no `export default` found in this ESM webpack config", paste: pasteHint };
    if (!ts.isObjectLiteralExpression(defaultExport)) {
      return { ok: false, reason: "default export isn't a plain object literal (a function, array, or promise-returning config isn't handled)", paste: pasteHint };
    }
    objectLit = defaultExport;
  } else {
    if (countModuleExportsRefs(ts, sf) > 1) {
      return { ok: false, reason: "`module.exports` is referenced more than once (e.g. a later `module.exports.devServer = ...`) - wrapping the single assignment in a promise would break those", paste: pasteHint };
    }
    const exportsValue = findCjsExports(ts, sf);
    if (!exportsValue) return { ok: false, reason: "no `module.exports = {...}` assignment found in this CommonJS config", paste: pasteHint };
    if (!ts.isObjectLiteralExpression(exportsValue)) {
      return { ok: false, reason: "module.exports isn't a plain object literal (a function, array, or promise-returning config isn't handled)", paste: pasteHint };
    }
    objectLit = exportsValue;
  }

  if (objectLit.properties.some((p) => ts.isSpreadAssignment(p))) {
    return { ok: false, reason: "the config object contains a spread (`...x`) - can't tell whether it already defines resolve/alias without evaluating it", paste: pasteHint };
  }

  const edits = [];
  const resolveProp = namedProperty(ts, objectLit, "resolve");
  if (!resolveProp && anyKeyNamed(ts, objectLit, "resolve")) {
    return { ok: false, reason: '"resolve" is written in a form this tool doesn\'t edit (quoted key, computed key, or shorthand)', paste: pasteHint };
  }

  if (!resolveProp) {
    edits.push({ at: objectLit.getStart() + 1, insert: `${nl}  resolve: threeResolve(),` });
  } else {
    if (!ts.isObjectLiteralExpression(resolveProp.initializer)) {
      return { ok: false, reason: '"resolve" exists but isn\'t a plain object literal', paste: pasteHint };
    }
    const resolveObj = resolveProp.initializer;
    const aliasProp = namedProperty(ts, resolveObj, "alias");
    if (!aliasProp && anyKeyNamed(ts, resolveObj, "alias")) {
      return { ok: false, reason: '"resolve.alias" is written in a form this tool doesn\'t edit (quoted key, computed key, or shorthand)', paste: pasteHint };
    }
    if (!aliasProp) {
      edits.push({ at: resolveObj.getStart() + 1, insert: `${nl}    alias: threeResolve().alias,` });
    } else {
      if (!ts.isObjectLiteralExpression(aliasProp.initializer)) {
        return { ok: false, reason: '"resolve.alias" exists but isn\'t a plain object literal', paste: pasteHint };
      }
      const aliasObj = aliasProp.initializer;
      if (anyKeyMatching(ts, aliasObj, THREE_ALIAS_KEY) || aliasObj.properties.some((p) => ts.isSpreadAssignment(p))) {
        return { ok: false, reason: '"resolve.alias" already has a "three" entry (or a spread that might) - this project already redirects three.js by hand', paste: pasteHint };
      }
      edits.push(
        aliasObj.properties.length === 0
          ? { at: aliasObj.getStart() + 1, insert: "...threeResolve().alias" }
          : { at: aliasObj.properties[aliasObj.properties.length - 1].getEnd(), insert: ", ...threeResolve().alias" },
      );
    }
  }

  if (esm) {
    const imports = sf.statements.filter(ts.isImportDeclaration);
    const importLine = `import { threeResolve } from "3cpp/tools/port-webpack.mjs";`;
    edits.push(
      imports.length ? { at: imports[imports.length - 1].getEnd(), insert: nl + importLine } : { at: 0, insert: importLine + nl },
    );
  } else {
    edits.push({ at: objectLit.getStart(), insert: `(async () => {${nl}  const { threeResolve } = await import("3cpp/tools/port-webpack.mjs");${nl}  return ` });
    edits.push({ at: objectLit.getEnd(), insert: `;${nl}})()` });
  }

  return { ok: true, edits };
}

const PLANNERS = { vite: planVite, webpack: planWebpack };

function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.at - a.at);
  let out = text;
  for (const { at, insert } of sorted) out = out.slice(0, at) + insert + out.slice(at);
  return out;
}

function countOccurrences(text, needle) {
  let count = 0,
    at = 0;
  while ((at = text.indexOf(needle, at)) !== -1) {
    count++;
    at += needle.length;
  }
  return count;
}

export async function plan(dir) {
  const project = detectProject(dir);
  if (project.type === "html") return { project, ok: false, reason: "no vite/webpack/next config found - see the plain import map recipe in skills/port-threejs/references/switch.md" };
  const planner = PLANNERS[project.type];
  if (!planner) return { project, ok: false, reason: `${project.type} config detected, but --apply only edits Vite configs so far - see switch.md for the ${project.type} recipe to add by hand` };
  const ts = await loadTS();
  const text = readFileSync(project.configPath, "utf8");
  const result = planner(ts, text, project.configPath, dir);
  return { project, text, ...result };
}

export async function portApply(dir) {
  const result = await plan(dir);
  if (!result.ok) return result;

  const statePath = join(dir, STATE_FILE);
  if (existsSync(statePath)) {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    if (result.ok === "noop") {
      return { ok: "noop", project: result.project, message: `${result.project.configPath} already points at 3cpp - nothing to do` };
    }
    // State exists, but the plan found no plugin: the config must have been
    // reverted some other way (git checkout, an editor undo, a fresh clone
    // of a branch from before --apply ran) rather than through our own
    // --undo. If it's back to exactly what was backed up, the state is just
    // stale - clear it and apply fresh rather than refuse forever.
    if (result.text === state.before) {
      rmSync(statePath);
    } else {
      // The plan found no 3cpp marker (so apply hasn't actually happened),
      // but the file also isn't back to the exact pre-apply backup either -
      // something else changed it into a third state this can't reconcile.
      // Refuse rather than guess "already applied" (false) or silently
      // apply on top of an unknown edit.
      return {
        ok: false,
        project: result.project,
        reason: `${statePath} exists from an earlier --apply, but ${result.project.configPath} now matches neither the applied version nor the original backup - delete ${STATE_FILE} by hand once you've confirmed the config is what you want, then try again`,
      };
    }
  } else if (result.ok === "noop") {
    return { ok: "noop", project: result.project, message: `${result.project.configPath} already points at 3cpp - nothing to do` };
  }

  const newText = applyEdits(result.text, result.edits);
  writeFileSync(result.project.configPath, newText);
  writeFileSync(
    statePath,
    JSON.stringify(
      // Only the config's own file name is stored, not a path - --undo
      // joins it with whatever dir it's given, so apply-from-here and
      // undo-from-there (both naming the same project) still agree on the
      // one real file instead of one of them resolving it against the
      // wrong cwd or throwing on a relative path.
      { configFile: basename(result.project.configPath), before: result.text, inserted: result.edits.map((e) => e.insert), afterHash: hash(newText) },
      null,
      2,
    ),
  );
  return { ok: true, project: result.project, message: `wrote ${result.project.configPath}` };
}

export function portUndo(dir) {
  const statePath = join(dir, STATE_FILE);
  if (!existsSync(statePath)) return { ok: false, reason: `no ${STATE_FILE} found - nothing to undo` };
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const configPath = join(dir, state.configFile);
  const current = readFileSync(configPath, "utf8");

  if (hash(current) === state.afterHash) {
    writeFileSync(configPath, state.before);
    rmSync(statePath);
    return { ok: true, message: `restored ${configPath}` };
  }

  // Already back to the pre-apply text by some other means (git checkout,
  // an editor undo) - nothing left for us to remove, just drop the stale
  // state rather than refuse an undo that has, in effect, already happened.
  if (current === state.before) {
    rmSync(statePath);
    return { ok: true, message: `${configPath} already matches the pre-apply version - removed the stale ${STATE_FILE}` };
  }

  // The file changed since --apply in some other way: only remove our own
  // inserted lines, and only if each still appears exactly once - never
  // guess which copy, and never touch the file if any insert's count is
  // anything but 1.
  const counts = state.inserted.map((s) => countOccurrences(current, s));
  const bad = state.inserted.filter((s, i) => counts[i] !== 1);
  if (bad.length) {
    return {
      ok: false,
      reason: `${configPath} changed since --apply, and 3cpp's own inserted text can no longer be found cleanly (expected exactly one copy of each of these below; found counts: ${counts.join(", ")}) - edit it by hand instead`,
      diff: state.inserted,
    };
  }
  let out = current;
  for (const s of state.inserted) out = out.replace(s, "");
  writeFileSync(configPath, out);
  rmSync(statePath);
  return { ok: true, message: `removed 3cpp's own lines from ${configPath} (the rest of your later edits were kept)` };
}

export async function portCommand(dir, { apply, undo } = {}) {
  if (undo) {
    const result = portUndo(dir);
    console.log(result.ok ? result.message : `refused: ${result.reason}`);
    if (!result.ok && result.diff) {
      console.log("\n3cpp's own lines, which it couldn't remove cleanly - look for these yourself:\n");
      for (const line of result.diff) console.log(`  ${JSON.stringify(line)}`);
    }
    return result.ok ? 0 : 1;
  }

  const version = installedVersion(dir);
  if (!version) {
    console.log("3cpp is not installed in this project yet.");
    console.log("Install it from the tarball or git URL you were given, e.g.:");
    console.log("  npm install ./3cpp-0.1.0.tgz");
    console.log("Then run this again:");
    console.log(`  npx --no-install 3cpp port ${dir}${apply ? " --apply" : ""}`);
    return 1;
  }

  const result = apply ? await portApply(dir) : await plan(dir);

  if (result.ok === "noop") {
    console.log(result.message ?? `${result.project.configPath} already points at 3cpp - nothing to do`);
  } else if (!result.ok) {
    console.log(`${apply ? "refused" : "would refuse"}: ${result.reason}`);
    if (result.paste) {
      console.log("\nPaste this in by hand:\n");
      console.log(result.paste);
    }
  } else if (apply) {
    console.log(result.message);
  } else {
    console.log(`${result.project.configPath} (${result.project.type}) - would insert:\n`);
    for (const e of result.edits) console.log(`  ${JSON.stringify(e.insert)}`);
    console.log("\nRun again with --apply to write this.");
  }

  const refused = !result.ok && result.ok !== "noop";
  const alreadyApplied = result.ok === "noop";
  let missing = true;
  if (!refused) {
    const checkResult = await check(dir);
    missing = !report(checkResult);
  }

  let closing;
  if (refused) {
    closing = "What works: nothing changed yet - paste the lines above, then run `npx --no-install 3cpp check` yourself.";
  } else if (alreadyApplied) {
    closing = missing
      ? "What works: the config already points at 3cpp. What's missing: see MISSING above. Next: port those, or accept the gap, then rebuild."
      : "What works: the config already points at 3cpp and the checker found nothing missing. Next: build and look at it.";
  } else if (apply) {
    closing = missing
      ? "What works: the build is switched to 3cpp. What's missing: see MISSING above. Next: port those, or accept the gap, then rebuild."
      : "What works: the build is switched to 3cpp and the checker found nothing missing. Next: build and look at it.";
  } else {
    closing = missing
      ? "What works: nothing yet - this was a dry run, and the checker found the gaps above already. Next: rerun with --apply, then port those (or accept the gap)."
      : "What works: nothing yet - this was a dry run, but the checker found nothing missing already. Next: rerun with --apply.";
  }
  console.log(closing);

  return refused || missing ? 1 : 0;
}
