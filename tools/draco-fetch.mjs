#!/usr/bin/env node
// Fetches Google's Draco source (Apache-2.0) at the exact version
// draco3dgltf wraps, checks its hash, and unpacks it under .local/draco-src
// (gitignored, like .local/emsdk) for cpp/draco.hpp to build against
// natively instead of the separate draco3dgltf WebAssembly module.
// Plain node, no npm dependency, so it runs the same on Windows.
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const VERSION = "1.5.9"; // pinned to match node_modules/draco3dgltf's package.json version
const SHA256 =
  "5b84e0e212ccc7b03ace681760a65a66fe2481a5f54df65154cfc8f0cbb87148";
const URL = `https://github.com/google/draco/archive/refs/tags/${VERSION}.tar.gz`;

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dest = join(root, ".local", "draco-src");

if (existsSync(dest)) {
  console.log(`${dest} already present; remove it to re-fetch.`);
  process.exit(0);
}

console.log(`Fetching Draco ${VERSION}...`);
const response = await fetch(URL);
if (!response.ok) throw Error(`Draco fetch HTTP ${response.status}`);
const bytes = new Uint8Array(await response.arrayBuffer());
const digest = createHash("sha256").update(bytes).digest("hex");
if (digest !== SHA256)
  throw Error(`Draco ${VERSION} hash mismatch: got ${digest}, expected ${SHA256}`);

const tmp = mkdtempSync(join(tmpdir(), "draco-"));
const tarball = join(tmp, "draco.tar.gz");
writeFileSync(tarball, bytes);
execFileSync("tar", ["xzf", tarball, "-C", tmp]);
mkdirSync(dirname(dest), { recursive: true });
execFileSync(process.platform === "win32" ? "move" : "mv", [
  join(tmp, `draco-${VERSION}`),
  dest,
], { shell: process.platform === "win32" });
rmSync(tmp, { recursive: true, force: true });
console.log(`Draco ${VERSION} source verified and unpacked into ${dest}`);
