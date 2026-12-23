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

// A LoadingManager tracks concurrent items and fires start/progress/load once.
{
  const events = [],
    manager = new LoadingManager(
      () => events.push("load"),
      (url, loaded, total) => events.push(`progress ${loaded}/${total}`),
    );
  manager.onStart = (url, loaded, total) => events.push(`start ${loaded}/${total}`);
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
  const [a, b] = await Promise.all([loader.loadAsync("x"), loader.loadAsync("x")]);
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

// ImageBitmapLoader: a failed fetch rejects every waiter and does not leave
// a poisoned success behind in Cache for the next load() of the same URL.
await (async () => {
  Cache.enabled = true;
  let attempts = 0;
  stubFetch(async () => {
    attempts++;
    throw Error("network down");
  });
  const loader = new ImageBitmapLoader();
  await assert.rejects(() => loader.loadAsync("pic.png"), /network down/);
  await assert.rejects(() => loader.loadAsync("pic.png"), /network down/);
  assert.equal(attempts, 2, "a failed fetch must not be cached as a success");
  Cache.clear();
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
        tracks: [{ name: ".position", times: [0, 1], values: [0, 0, 0, 1, 1, 1] }],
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

assert.equal(Loader.DEFAULT_MATERIAL_NAME, "__DEFAULT");
console.log("Loader family: manager, handlers, Cache, FileLoader and AnimationLoader checks passed");
