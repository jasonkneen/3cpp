# Voyage on 3cpp

This port keeps the captured game's JavaScript simulation, controls, authored assets and shaders. The renderer binds WebGL 2 resources in JavaScript and compiles, links, dispatches transform feedback and submits draws through C++/WASM. Ship clusters use conservative CPU frustum culling in 64-triangle batches. The belt uses analytic disc impostors for subpixel rocks. This is not a WebGPU backend.

## Rebuild from a private capture

Keep the original Battleworld capture reachable at http://127.0.0.1:4774/. Run these commands at the 3cpp root with Chrome and Emscripten installed.

```sh
WEB_ONLY=1 npm run build
node ports/voyage/compile.mjs
node ports/voyage/serve.mjs
```

The offline compiler instruments the **original** in an isolated Chrome page. It collects shader source and resource layouts for the map, weather, boost, ship, terrain and effects. Only loopback capture requests are allowed. The playable page at http://127.0.0.1:5874/ uses the rewritten entry and forest worker. Keep generated game data under .local and out of Git.

In a second terminal run the following checks sequentially.

```sh
node ports/voyage/test-worker.mjs
node ports/voyage/test-flight.mjs
node ports/voyage/test-tour.mjs
node ports/voyage/benchmark.mjs --retina
node ports/voyage/package.mjs
```

The worker comparison checks generated landscapes. The manual test checks input, GL calls, shader links and tour resume. The tour test requires all five destinations, an asteroid crossing and a return to Aster. The benchmark samples frames with GL draws. It does not measure display presentation or input latency.

## Replay

Battleworld's patches/voyage.json pins SHA-256 for both input bundles and the four private release files in .local/voyage-release. Reuse the approved package for unchanged inputs. Never serve the directory itself. A new source digest, filename, shader layout or engine build requires review. Recheck the removal boundaries in flight.mjs and worker.mjs, constructor aliases, shader identifiers and uniform slots before regenerating. Compare speed, rendering and gameplay at matching sizes. Replace the pinned receipt only after checking the output. Run the scoped Battleworld dry run with node cloud/snapshots.js "Voyage Gamma Seven". Roll back by restoring the previously approved receipt, release directory and corresponding capture together.
