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
import { check, report } from "./port-check.mjs";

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
  for (const p of objectLit.properties) {
    const isPlainPlugins = ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "plugins";
    if (isPlainPlugins) continue;
    const keyText = p.name && "text" in p.name ? p.name.text : p.name && p.name.expression && "text" in p.name.expression ? p.name.expression.text : null;
    if (keyText === "plugins") {
      return { ok: false, reason: '"plugins" is written in a form this tool doesn\'t edit (quoted key, computed key, or shorthand)', paste: PASTE_HINT };
    }
  }
  if (pluginsProp && !ts.isArrayLiteralExpression(pluginsProp.initializer)) {
    return { ok: false, reason: '"plugins" exists but isn\'t a plain array literal', paste: PASTE_HINT };
  }

  // An existing alias for "three" (hand-rolled, or from an earlier port
  // attempt using a different recipe) means this project already decided
  // where "three" resolves - don't silently add a second plugin on top.
  const resolveProp = namedProperty(ts, objectLit, "resolve");
  if (resolveProp && ts.isObjectLiteralExpression(resolveProp.initializer)) {
    const aliasProp = namedProperty(ts, resolveProp.initializer, "alias");
    if (aliasProp && ts.isObjectLiteralExpression(aliasProp.initializer) && namedProperty(ts, aliasProp.initializer, "three")) {
      return { ok: false, reason: '"resolve.alias" already has a "three" entry - this project already redirects three.js by hand', paste: PASTE_HINT };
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

const PLANNERS = { vite: planVite };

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
  const result = planner(ts, text, project.configPath);
  return { project, text, ...result };
}

export async function portApply(dir) {
  const result = await plan(dir);
  if (!result.ok) return result;

  const statePath = join(dir, STATE_FILE);
  if (existsSync(statePath)) {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    if (result.ok === "noop") {
      return { ok: "noop", project: result.project, message: `${result.project.configPath} already has 3cpp's plugin - nothing to do` };
    }
    // State exists, but the plan found no plugin: the config must have been
    // reverted some other way (git checkout, an editor undo, a fresh clone
    // of a branch from before --apply ran) rather than through our own
    // --undo. If it's back to exactly what was backed up, the state is just
    // stale - clear it and apply fresh rather than refuse forever.
    if (result.text === state.before) {
      rmSync(statePath);
    } else {
      return { ok: "noop", project: result.project, message: `${STATE_FILE} already exists - already applied, run --undo first to reapply (the first backup is never overwritten)` };
    }
  } else if (result.ok === "noop") {
    return { ok: "noop", project: result.project, message: `${result.project.configPath} already has 3cpp's plugin - nothing to do` };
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
    console.log(result.message ?? `${result.project.configPath} already has 3cpp's plugin - nothing to do`);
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
      ? "What works: 3cpp's plugin is already in the config. What's missing: see MISSING above. Next: port those, or accept the gap, then rebuild."
      : "What works: 3cpp's plugin is already in the config and the checker found nothing missing. Next: build and look at it.";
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
