#!/usr/bin/env node
// `3cpp check <project>` / `3cpp importmap [--base x] [--merge file]` /
// `3cpp port <project> [--apply|--undo]`
import { check } from "./port-check.mjs";
import { build as buildImportmap } from "./port-importmap.mjs";
import { portCommand } from "./port-apply.mjs";

const [cmd, ...rest] = process.argv.slice(2);

if (cmd === "check") {
  const dir = rest[0];
  if (!dir) {
    console.error("usage: 3cpp check <project-dir>");
    process.exit(1);
  }
  const result = await check(dir);
  const byStatus = { supported: [], partial: [], missing: [], unknown: [] };
  for (const f of result.findings) (byStatus[f.status] ?? byStatus.unknown).push(f);
  console.log(`3cpp check: ${result.filesWithThree} of ${result.files} files reference three.js\n`);
  for (const status of ["missing", "partial", "unknown", "supported"]) {
    if (!byStatus[status].length) continue;
    console.log(`${status.toUpperCase()} (${byStatus[status].length})`);
    for (const f of byStatus[status]) console.log(`  ${f.file}:${f.line}  ${f.kind}  ${f.spec ?? ""}  ${f.detail ?? ""}`);
    console.log();
  }
  process.exit(byStatus.missing.length === 0 ? 0 : 1);
} else if (cmd === "importmap") {
  const baseFlag = rest.indexOf("--base");
  const base = baseFlag >= 0 ? rest[baseFlag + 1] : undefined;
  console.log(JSON.stringify(buildImportmap(base), null, 2));
} else if (cmd === "port") {
  const dir = rest.find((a) => !a.startsWith("--"));
  if (!dir) {
    console.error("usage: 3cpp port <project-dir> [--apply|--undo]");
    process.exit(1);
  }
  const code = await portCommand(dir, { apply: rest.includes("--apply"), undo: rest.includes("--undo") });
  process.exit(code);
} else {
  console.error("usage: 3cpp check <project-dir>\n       3cpp importmap [--base /path/to/3cpp/dist]\n       3cpp port <project-dir> [--apply|--undo]");
  process.exit(1);
}
