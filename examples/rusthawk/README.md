# Rusthawk

Jason Kneen’s Cape Furnace interceptor game. The supplied HTML used raw WebGL 2. The 3cpp port compiles the rendering passes in renderer.cpp against cpp/web.cpp. The original flight simulation, procedural world worker, audio, controls and HUD run as JavaScript. No Three.js runtime is needed.

From the 3cpp repository root with Emscripten, Node and the project dependencies installed, run

```sh
bash examples/rusthawk/build.sh
python3 -m http.server 5875 --bind 127.0.0.1 --directory dist/rusthawk
```

Open http://127.0.0.1:5875/ or open dist/Rusthawk.html directly for offline play. Serve the hosted WASM file as application/wasm. Both variants package the layout and minified game module in WASM custom sections. These are readable client assets. Never put secrets into the package.

In another terminal, compare the original, offline and hosted builds with Chrome.

```sh
node examples/rusthawk/test.mjs /path/to/Rusthawk.html http://127.0.0.1:5875/
```

The reference HTML has SHA-256 c9b39b802e30a648bc931e0e364860a1c9efc41b15ba1f2bf1a15958805c2aa2. On updates, merge gameplay changes into main.js, shader changes into shaders.h and any new render passes into renderer.cpp. Rebuild and compare all six seeded views against the updated reference before replacing the hosted pair. Preserve the last validated pair for rollback.
