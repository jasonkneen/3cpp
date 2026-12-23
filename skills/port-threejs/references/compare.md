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

It prints two numbers: a whole-frame mean absolute RGB error (0-255) and percentage of
pixels differing by more than 12 levels in any channel, and the same two numbers again
restricted to the pixels that are actually part of the rendered object in either image
(detected against the median corner color of the "before" image). **Read the object-only
number, not the whole-frame one**: a scene that's mostly empty background can show a tiny
whole-frame mean even when the object itself looks noticeably wrong — always look at the
pictures (or the diff PNG) as well as the numbers before calling a result close. There is
no fixed pass threshold here: a few percent is normal for anti-aliasing differences; tens
of percent, or a wildly different mean, means something didn't switch over, or the scene
is using a feature the checker should have flagged as missing, or (see the version-compat
section in ported-projects.md) the project is on an old three.js version whose default
colours/lighting differ from current three.js regardless of 3cpp.

Time is frozen for both captures (`requestAnimationFrame`'s timestamp, `performance.now()`
and `Date.now()` all pinned to the same instant), so a project that rotates or bounces an
object by elapsed time — whether via the rAF timestamp directly or via `THREE.Clock`,
which reads `performance.now()` internally — lands on the same frame in both builds
instead of two different points of the same animation. `Math.random()` gives the same
sequence in both, so randomly placed objects match as long as both builds call it the same
number of times.

The script waits for a frame counter rather than a fixed delay, to stay deterministic. It
looks for `renderer.info.render.frame` on a few common globals
(`window.renderer`, `window.app.renderer`); if the project doesn't expose one of those,
add `window.__3cppFrame = () => renderer.info.render.frame` (or a function returning any
monotonic frame count) to the scene before capturing, or pass `--frames 0` to skip the
wait and just add a fixed settle time.

If the diff is large, capture both with `--out` and open the two PNGs and the diff image
side by side — the bright regions in the diff point at exactly where to look next.
