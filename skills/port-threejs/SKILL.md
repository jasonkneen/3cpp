---
name: port-threejs
description: Port an existing Three.js project (Vite, webpack, esbuild, Next.js, React Three Fiber, or plain import-map) to 3cpp, a C++/WASM-backed drop-in replacement, with minimal build-config changes. Use when a project imports from "three" and the goal is to run it on 3cpp instead, or to find out what won't work before starting.
---

# Port a Three.js project to 3cpp

3cpp is a drop-in replacement for `three`: same `Scene`/`Mesh`/`Vector3`-style API, but the
frame is rendered by a C++/WASM engine instead of JavaScript. Porting a project means
pointing the bundler's `three` resolution at 3cpp, not rewriting the project's own code.

## Order of operations

1. **Install 3cpp first.** 3cpp isn't on the public npm registry yet, so `npm install 3cpp`
   won't work — install from the tarball or git URL you were given instead (see
   [references/switch.md](references/switch.md)'s top line for the exact command). From then
   on, always invoke the CLI as `npx --no-install 3cpp ...`, never a bare `npx 3cpp`: before
   the name is published, nothing stops someone else from registering it, and a bare `npx`
   would fetch and run whatever that registered package turns out to be. Once 3cpp is
   published this is the one line across these docs that changes.
2. **Check first.** Run the checker before changing anything, so you know what you're
   dealing with: `npx --no-install 3cpp check <project-dir>`. It parses the project's real
   AST (not a text search) and reports every `three` import, `ShaderMaterial`/
   `onBeforeCompile` use, and addon, each as supported, partial, or missing, with file and
   line. Read [references/support-table.md](references/support-table.md) for the full,
   generated list — it is produced straight from 3cpp's own exports and cannot go stale.
   The checker reads the project's own files only, not its dependencies. If the project
   uses React Three Fiber, drei, or anything else that imports `three` itself, read
   [references/react.md](references/react.md) before you go on.
3. **Tell the person up front what won't work**, from the checker's MISSING and PARTIAL
   output, before doing anything else. Don't discover it halfway through.
4. **Switch the build.** See [references/switch.md](references/switch.md) for the exact
   change. Either install 3cpp under the name `three`, which needs no config in any
   bundler, or add one plugin or alias block (Vite, esbuild, webpack, Next.js, or a plain
   import map). It is a few lines, not a rewrite.
5. **Run it.** See [references/run.md](references/run.md) — build, serve, and the two most
   common first-run failures (wasm MIME type, dependency pre-bundling).
6. **Compare pictures.** Before touching any project code, capture the same frame from the
   original `three` build and the ported 3cpp build and diff them — see
   [references/compare.md](references/compare.md) and `scripts/capture-diff.mjs`. A close
   match means the switch alone worked; a bad diff narrows down what to fix next.
7. **Fix the known differences.** [references/fix.md](references/fix.md) lists the specific
   patterns the checker flags as partial (reserved shader uniform names, limited
   `onBeforeCompile` chunks, approximate Phong, no morph targets) and what to change in the
   project, not in 3cpp.
8. **Optional: desktop build.** If the project should also run natively (Mac today), see
   the main README's desktop section; out of scope for this skill beyond noting it exists.
9. **Remove real three.js at the end.** Once pictures match, delete the `three` dependency
   from `package.json` and run the checker again: a clean "MISSING (0)" is one half of the
   exit criterion. The other half is `npm ls three`: it must show nothing, or only
   `three@npm:3cpp`. If a package asks for `three` as a peer dependency (React Three Fiber
   does), npm puts real three.js straight back, so install 3cpp under the name `three`
   instead. A port that still ships real three.js alongside 3cpp is not finished.

## Hard rules

- Never let real `three` keep resolving anywhere in the final build, including through a
  third-party dependency's own copy. The switch configs in `references/switch.md` fail the
  build if that happens; don't work around that failure, fix the import.
- Don't guess what's supported from memory or three.js docs. Use the checker and the
  generated support table — they read 3cpp's real exports.
- 3cpp's wasm files (`webgpu.wasm`, `naga.wasm`, `draco_decoder_gltf.wasm` — the WebGL2
  engine itself starts synchronously with no separate `.wasm` file) must ship as siblings
  of the JS that loads them, with their exact filenames, in both dev and production.
  `references/run.md` explains why and how each bundler handles it.
