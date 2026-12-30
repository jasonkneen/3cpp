---
name: port-threejs
description: Port an existing Three.js project (Vite, webpack, esbuild, Next.js, React Three Fiber, or plain import-map) to 3cpp, a C++/WASM implementation of supported Three.js APIs, with minimal build-config changes. Use when a project imports from "three" and the goal is to run it on 3cpp instead, or to find out what won't work before starting.
---

# Port a Three.js project to 3cpp

Keep the application’s scene code where compatible. Replace the upstream scene graph, materials, renderer, shader generation and addons throughout the delivered app. Establish a baseline for rendering, input, timing and visual effects before changing resolution.

## Order of operations

1. **Build and install the package.** Follow [the setup commands](references/switch.md) and use the locally installed CLI. Verify the installed version and keep a copy of the original lockfile.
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
   `onBeforeCompile` chunks, lighting or deformation differences) and what to change in the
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

- Inspect the production bundle graph, dynamic imports, embedded scripts, service workers and worker chunks. Check a clean browser session for fallback downloads and shader errors. Verify controls and motion in addition to fixed frames. Record any unverified paths.
- For captured builds, keep the original inputs private, record their hashes and save a replayable patch. Stop if the input hash or expected match count changes.
