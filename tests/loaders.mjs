// Exercises the parts of src/loaders.js a GLB-loading test never reaches:
// manager counts/handlers, Cache, FileLoader's responseTypes/coalescing/
// error path, ImageBitmapLoader's cache-on-failure behaviour, and the
// AnimationLoader/AnimationClip.parse round trip.
import "./engine.mjs";
import assert from "node:assert/strict";
import {
  Cache,
  Loader,
  LoadingManager,
  FileLoader,
  ImageBitmapLoader,
  AnimationLoader,
} from "../src/loaders.js";
import { InterpolateDiscrete } from "../src/constants.js";

// A LoadingManager tracks concurrent items and fires start/progress/load once.
{
  const events = [],
    manager = new LoadingManager(
      () => events.push("load"),
      (url, loaded, total) => events.push(`progress ${loaded}/${total}`),
    );
  manager.onStart = (url, loaded, total) =>
    events.push(`start ${loaded}/${total}`);
  manager.itemStart("a");
  manager.itemStart("b");
  manager.itemEnd("a");
  assert.deepEqual(events, ["start 0/1", "progress 1/2"]);
  manager.itemEnd("b");
  assert.deepEqual(events.at(-1), "load");
}

// addHandler/getHandler/removeHandler, and resolveURL's NFC + urlModifier.
{
  const manager = new LoadingManager(),
    loader = {},
    pattern = /\.foo$/;
  manager.addHandler(pattern, loader);
  assert.equal(manager.getHandler("x.foo"), loader);
  assert.equal(manager.getHandler("x.bar"), null);
  manager.removeHandler(pattern);
  assert.equal(manager.getHandler("x.foo"), null);
  manager.setURLModifier((url) => "mod:" + url);
  assert.equal(manager.resolveURL("plain"), "mod:plain");
}

// Cache stores under a key, and never stores (or returns) a blob: URL entry.
{
  Cache.enabled = true;
  Cache.add("file:a", 1);
  assert.equal(Cache.get("file:a"), 1);
  Cache.add("file:blob:nodedata:xyz", 1);
  assert.equal(Cache.get("file:blob:nodedata:xyz"), undefined);
  Cache.remove("file:a");
  assert.equal(Cache.get("file:a"), undefined);
  Cache.clear();
}

const realFetch = globalThis.fetch;
function stubFetch(handler) {
  globalThis.fetch = async (url, init) => handler(String(url), init);
}

// FileLoader: each responseType, and a second concurrent request for the
// same URL is coalesced rather than fetched twice.
await (async () => {
  let fetches = 0;
  stubFetch(async () => {
    fetches++;
    await new Promise((r) => setTimeout(r, 5));
    return {
      status: 200,
      headers: { get: () => null },
      json: async () => ({ ok: true }),
      text: async () => "hello",
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
  });
  const loader = new FileLoader().setResponseType("json");
  const [a, b] = await Promise.all([
    loader.loadAsync("x"),
    loader.loadAsync("x"),
  ]);
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, { ok: true });
  assert.equal(fetches, 1, "concurrent requests for the same URL coalesce");

  const bufLoader = new FileLoader().setResponseType("arraybuffer");
  const buf = await bufLoader.loadAsync("y");
  assert.deepEqual(new Uint8Array(buf), new Uint8Array([1, 2, 3]));

  const textLoader = new FileLoader();
  assert.equal(await textLoader.loadAsync("z"), "hello");
})();

// FileLoader: a non-200/0 status rejects, and itemEnd still fires.
await (async () => {
  stubFetch(async () => ({ status: 404 }));
  const manager = new LoadingManager(),
    ended = [];
  manager.onLoad = () => ended.push("load");
  const loader = new FileLoader(manager);
  await assert.rejects(() => loader.loadAsync("missing"));
  assert.deepEqual(ended, ["load"], "itemEnd must still run manager.onLoad");
})();

// FileLoader: an error thrown by onLoad is the caller's own, so it comes out
// as an unhandled one instead of going to onError as a failed download.
await (async () => {
  stubFetch(async () => ({ status: 200, text: async () => "hello" }));
  const manager = new LoadingManager(),
    seen = [];
  manager.onError = (url) => seen.push("manager " + url);
  const thrown = new Promise((resolve) =>
    process.once("unhandledRejection", resolve),
  );
  const ended = new Promise((resolve) => (manager.onLoad = resolve));
  new FileLoader(manager).load(
    "parsed",
    () => {
      throw Error("bad parse");
    },
    undefined,
    () => seen.push("onError"),
  );
  assert.equal((await thrown).message, "bad parse");
  await ended;
  assert.deepEqual(seen, ["manager parsed"]);
})();

// ImageBitmapLoader: two concurrent loaders for the same URL share the one
// in-flight fetch (the second must see the cached *promise*, not run its
// own), and when it fails both waiters reject rather than one of them
// getting onLoad(undefined) from a cache entry poisoned with a success.
await (async () => {
  Cache.enabled = true;
  let attempts = 0;
  stubFetch(async () => {
    attempts++;
    await new Promise((r) => setTimeout(r, 5));
    throw Error("network down");
  });
  const a = new ImageBitmapLoader().loadAsync("pic.png"),
    b = new ImageBitmapLoader().loadAsync("pic.png");
  await assert.rejects(() => a, /network down/);
  await assert.rejects(() => b, /network down/);
  assert.equal(
    attempts,
    1,
    "concurrent loaders for the same URL share one fetch",
  );
  // The failed attempt must not leave a poisoned cache entry behind.
  attempts = 0;
  await assert.rejects(() => new ImageBitmapLoader().loadAsync("pic.png"));
  assert.equal(attempts, 1, "a failed fetch must not be cached as a success");
  Cache.clear();
})();

// FileLoader: a streamed response reports progress as chunks arrive, and a
// stream that errors mid-download rejects the load without hanging, with
// itemEnd still firing.
await (async () => {
  const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
  stubFetch(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(c);
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Length": "4" } },
      ),
  );
  const progress = [];
  const loader = new FileLoader().setResponseType("arraybuffer");
  const buf = await loader.loadAsync("stream", (e) => progress.push(e.loaded));
  assert.deepEqual(new Uint8Array(buf), new Uint8Array([1, 2, 3, 4]));
  assert.deepEqual(progress, [2, 4]);

  stubFetch(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
            controller.error(Error("stream broke"));
          },
        }),
        { status: 200 },
      ),
  );
  const manager = new LoadingManager(),
    ended = [];
  manager.onLoad = () => ended.push("load");
  await assert.rejects(
    () => new FileLoader(manager).loadAsync("broken"),
    /stream broke/,
  );
  assert.deepEqual(
    ended,
    ["load"],
    "itemEnd must still run after a stream error",
  );
})();

globalThis.fetch = realFetch;

// AnimationLoader/AnimationClip.parse round trip, matching what AnimationClip
// itself would serialize (plain arrays, no typed arrays).
{
  const loader = new AnimationLoader(),
    clip = loader.parse([
      {
        name: "clip",
        duration: 2,
        tracks: [
          { name: ".position", times: [0, 1], values: [0, 0, 0, 1, 1, 1] },
        ],
      },
    ])[0];
  assert.equal(clip.name, "clip");
  assert.equal(clip.duration, 2);
  assert.deepEqual(Array.from(clip.tracks[0].times), [0, 1]);
  assert.deepEqual(Array.from(clip.tracks[0].values), [0, 0, 0, 1, 1, 1]);
}

// A missing times/values array parses to an empty track rather than throwing.
{
  const loader = new AnimationLoader(),
    clip = loader.parse([{ name: "c", tracks: [{ name: ".x" }] }])[0];
  assert.equal(clip.tracks[0].times.length, 0);
}

// A clip as real Three.js's AnimationClip.toJSON actually serializes one
// (captured once from the `three` package in scratch, not written by hand):
// a vector track, a quaternion track, and a discrete number track using
// Three's own numeric InterpolateDiscrete constant. Every track here
// carries a `type`, so AnimationClip.parse takes the real-KeyframeTrack
// path (see its own comment) and builds real NumberKeyframeTrack etc.
// instances, not the plain objects gltf.js's loader produces.
{
  const json = {
    name: "fixture",
    duration: 2,
    tracks: [
      {
        name: ".position",
        times: [0, 1, 2],
        values: [0, 0, 0, 1, 2, 3, 2, 4, 6],
        type: "vector",
      },
      {
        name: ".quaternion",
        times: [0, 1],
        values: [0, 0, 0, 1, 0, 0, 0.7071067690849304, 0.7071067690849304],
        type: "quaternion",
      },
      {
        name: ".visible",
        times: [0, 1, 2],
        values: [1, 0, 1],
        interpolation: 2300,
        type: "number",
      },
    ],
    blendMode: 2500,
  };
  const loader = new AnimationLoader(),
    clip = loader.parse([json])[0];
  assert.deepEqual(Array.from(clip.tracks[0].values), json.tracks[0].values);
  assert.deepEqual(Array.from(clip.tracks[1].values), json.tracks[1].values);
  assert.equal(
    clip.tracks[2].getInterpolation(),
    InterpolateDiscrete,
    "a real track reports its interpolation through getInterpolation(), not a string field",
  );
}

assert.equal(Loader.DEFAULT_MATERIAL_NAME, "__DEFAULT");
console.log(
  "Loader family: manager, handlers, Cache, FileLoader and AnimationLoader checks passed",
);
