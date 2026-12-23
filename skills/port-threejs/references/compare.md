# Comparing pictures

Run the project's original three.js build and the switched 3cpp build on two different
ports, then diff a captured frame from each:

```sh
# terminal 1: original, unmodified project
npm run dev   # e.g. http://localhost:5173

# terminal 2: same project, switched to 3cpp (a git branch or a copy)
npm run dev   # e.g. http://localhost:5174

node skills/port-threejs/scripts/capture-diff.mjs \
  --before http://localhost:5173 --after http://localhost:5174 \
  --path /  --out /tmp/diff.png
```

It prints a mean absolute RGB error (0-255) and the percentage of pixels differing by
more than 12 levels in any channel — the same metric 3cpp's own test suite uses. There is
no fixed pass threshold here: a few percent is normal for anti-aliasing differences; tens
of percent, or a wildly different mean, means something didn't switch over, or the scene
is using a feature the checker should have flagged as missing.

The script waits for a frame counter rather than a fixed delay, to stay deterministic. It
looks for `renderer.info.render.frame` on a few common globals
(`window.renderer`, `window.app.renderer`); if the project doesn't expose one of those,
add `window.__3cppFrame = () => renderer.info.render.frame` (or a function returning any
monotonic frame count) to the scene before capturing, or pass `--frames 0` to skip the
wait and just add a fixed settle time.

If the diff is large, capture both with `--out` and open the two PNGs and the diff image
side by side — the bright regions in the diff point at exactly where to look next.
