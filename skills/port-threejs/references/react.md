# React Three Fiber, drei and Next.js

React Three Fiber (R3F) imports `three` itself, and so does nearly everything used with
it: drei, postprocessing, three-stdlib, troika, three-mesh-bvh. Most of a project's use of
three is therefore in `node_modules`, not in its own files. That changes three things.

## 1. Install 3cpp under the name `three`

Use "Install it as `three`" in [switch.md](switch.md). It needs no bundler config, and it
is the only way that gets real three.js out of `node_modules`:

- R3F lists `three` as a peer dependency, so npm installs real three.js again whenever it
  is missing. Deleting it from `package.json`, as SKILL.md step 9 says for other
  projects, does nothing here.
- Some packages bring their own copy. `stats-gl`, which drei uses, installs a second,
  older three.js. The `overrides` entry replaces that one too.

Check it with `npm ls three`: every line should say `three@npm:3cpp`.

Keep `@types/three`. 3cpp has no type definitions of its own yet, and TypeScript goes on
using these.

## 2. The checker sees only the project's own files

`3cpp check` doesn't look inside `node_modules`, and it doesn't read JSX elements such as
`<meshPhongMaterial>`. "MISSING (0)" says nothing about drei or postprocessing. Build the
project before you promise anything: a class that a dependency needs and 3cpp lacks stops
the build with "X is not exported by three". Tell the person which packages need which
names. Don't add empty stand-ins to get past it: the build then passes and the page
breaks when it runs.

## 3. drei brings copies of three.js code

`three-stdlib`, which drei uses, contains its own versions of three.js's controls, loaders
and passes. They import `three`, so they run on 3cpp, but they are three.js code in the
finished bundle, and `npm ls three` doesn't show them. SKILL.md says a port that still
ships three.js code isn't finished, so a project that uses drei can't be finished today.
Say so, and name `three-stdlib` as the reason.

## Taking comparison pictures

`scripts/capture-diff.mjs` waits for a frame counter. In an R3F project, expose the
renderer for the time you compare, in both builds:

```jsx
<Canvas onCreated={({ gl }) => { window.renderer = gl; }}>
```

Three things look like faults but aren't:

- R3F uses ACES tone mapping unless the canvas has `flat`. Compare once with `flat` too:
  if only the version without it differs, the cause is tone mapping.
- Anything that moves by a fixed step per frame, such as `OrbitControls autoRotate`,
  stands somewhere else in each picture. Turn it off while you compare.
- `Math.random()` is seeded, but drei's `Float` and `Sparkles` still differ if the two
  builds call it a different number of times.

## Next.js

With 3cpp installed as `three`, neither webpack nor Turbopack needs any config.
Otherwise use the Next.js part of [switch.md](switch.md).
