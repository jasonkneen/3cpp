import { Events } from "./geometry.js";
import { engine } from "./engine.js";
import { LoopOnce, LoopRepeat } from "./constants.js";

export class Timer {
  elapsed = 0;
  delta = 0;
  scale = 1;
  previous = performance.now();
  reset() {
    this.previous = performance.now();
    this.delta = 0;
    return this;
  }
  update(now = performance.now()) {
    this.delta = this.document?.hidden
      ? 0
      : Math.max(0, now - this.previous) * 0.001 * this.scale;
    this.elapsed += this.delta;
    this.previous = now;
    return this;
  }
  getDelta() {
    return this.delta;
  }
  getElapsed() {
    return this.elapsed;
  }
  setTimescale(s) {
    this.scale = s;
    return this;
  }
  getTimescale() {
    return this.scale;
  }
  change = () => this.reset();
  connect(doc) {
    this.disconnect();
    this.document = doc;
    doc.addEventListener("visibilitychange", this.change);
    this.reset();
  }
  disconnect() {
    this.document?.removeEventListener("visibilitychange", this.change);
    this.document = null;
  }
  dispose() {
    this.disconnect();
  }
}
export class AnimationClip {
  constructor(name = "", duration = -1, tracks = [], blendMode = 2500) {
    Object.assign(this, { name, duration, tracks, blendMode });
    if (duration < 0) this.resetDuration();
  }
  resetDuration() {
    this.duration = Math.max(0, ...this.tracks.map((t) => t.times.at(-1) ?? 0));
    return this;
  }
  static findByName(root, name) {
    return (root.animations ?? root).find((c) => c.name === name) ?? null;
  }
  // AnimationLoader's counterpart to the plain objects gltf.js builds tracks
  // as: no per-type KeyframeTrack classes here, just typed arrays. A track's
  // `interpolation` is the glTF-style string "STEP"/"LINEAR"/"CUBICSPLINE"
  // (see kind() below), not Three.js's own numeric InterpolateDiscrete=2300
  // etc.; a JSON file exported by stock Three.js tooling uses the number, so
  // translate the one value that actually changes playback.
  static parse(json) {
    return new AnimationClip(
      json.name,
      json.duration,
      (json.tracks ?? []).map((t) => ({
        name: t.name,
        times: Float32Array.from(t.times ?? []),
        values: Float32Array.from(t.values ?? []),
        interpolation: t.interpolation === 2300 ? "STEP" : t.interpolation,
      })),
      json.blendMode,
    );
  }
  clone() {
    return new AnimationClip(
      this.name,
      this.duration,
      this.tracks.map(
        (t) =>
          t.clone?.() ?? {
            ...t,
            times: t.times.slice(),
            values: t.values.slice(),
          },
      ),
      this.blendMode,
    );
  }
}
export class PropertyBinding {
  static parseTrackName(path) {
    const m = /^(.*)\.([\w-]+)(?:\[([^\]]+)\])?$/.exec(path);
    if (!m) throw Error("Invalid animation track " + path);
    const [, , propertyName, propertyIndex] = m;
    const [_, nodeName, objectName, objectIndex] =
      /^(.*?)(?:\.(bones|material|materials|map)(?:\[([^\]]+)\])?)?$/.exec(
        m[1].split("/").at(-1),
      );
    return {
      nodeName: nodeName || undefined,
      objectName,
      objectIndex,
      propertyName,
      propertyIndex,
    };
  }
  static findNode(root, name) {
    if (!name || name === "." || root.name === name || root.uuid === name)
      return root;
    let match;
    root.traverse((o) => {
      if (!match && (o.name === name || o.uuid === name)) match = o;
    });
    return match;
  }
  constructor(root, path) {
    const p = PropertyBinding.parseTrackName(path);
    let o = PropertyBinding.findNode(root, p.nodeName);
    if (p.objectName === "bones") o = o?.skeleton?.getBoneByName(p.objectIndex);
    else if (p.objectName) {
      o = o?.[p.objectName];
      if (p.objectIndex != null) o = o?.[p.objectIndex];
    }
    let k = p.propertyName;
    if (p.propertyIndex != null) {
      const index =
        o?.morphTargetDictionary?.[p.propertyIndex] ?? p.propertyIndex;
      o = o?.[k];
      k = index;
    }
    if (o?.[k] === undefined) throw Error("Missing animation target " + path);
    this.target = o;
    this.key = k;
  }
  getValue(a, i = 0) {
    const v = this.target[this.key];
    if (v.toArray) {
      const values = v.toArray();
      for (let j = 0; j < values.length; j++) a[i + j] = values[j];
    } else a[i] = v;
  }
  setValue(a, i = 0) {
    const v = this.target[this.key];
    if (v.fromArray) v.fromArray(a, i);
    else if (v.toArray && v.set) v.set(...a.slice(i, i + v.toArray().length));
    else this.target[this.key] = a[i];
  }
}
// How a track's values run between its keys, as numbered in cpp/maths.hpp.
const kind = (track, width) =>
  track.interpolation === "STEP"
    ? 1
    : width === 4 && track.name.endsWith(".quaternion")
      ? 2
      : 0;
// Some tracks sample themselves, or hold names or switches the engine cannot.
function sampler(track) {
  const { times, values } = track;
  if (track.createInterpolant) {
    const own = track.createInterpolant();
    return (t) => own.evaluate(t);
  }
  const n = values.length / times.length;
  if (!times.length || !Number.isInteger(n))
    throw Error("Invalid animation track");
  if (typeof values[0] === "number") return null;
  return (t) => {
    const i = Math.max(
      0,
      times.findLastIndex((time) => time <= t),
    );
    return values.slice(i * n, (i + 1) * n);
  };
}
const dropped = new FinalizationRegistry((id) => engine.dropClip(id));
class Action {
  loop = LoopRepeat;
  repetitions = Infinity;
  timeScale = 1;
  clampWhenFinished = false;
  scheduled = false;
  constructor(mixer, clip, root) {
    Object.assign(this, { mixer, clip, root });
    this.reset();
    this.tracks = clip.tracks.map((t) => ({
      binding: new PropertyBinding(root, t.name),
      sample: sampler(t),
    }));
  }
  getClip() {
    return this.clip;
  }
  reset() {
    this.time = 0;
    this.cycles = 0;
    this.enabled = true;
    this.paused = false;
    return this;
  }
  setLoop(loop, repetitions) {
    Object.assign(this, { loop, repetitions });
    return this;
  }
  setEffectiveTimeScale(n) {
    this.timeScale = n;
    return this;
  }
  isRunning() {
    return (
      this.scheduled && this.enabled && !this.paused && this.timeScale !== 0
    );
  }
  isScheduled() {
    return this.scheduled;
  }
  // Hands the engine the tracks it samples.
  _load() {
    const tracks = this.clip.tracks.filter((_, i) => !this.tracks[i].sample),
      widths = tracks.map((t) => t.values.length / t.times.length);
    const joined = (key) =>
      Float64Array.from(tracks.flatMap((t) => [...t[key]]));
    this._unload();
    this.id = engine.keepClip(
      joined("times"),
      joined("values"),
      Uint32Array.from(
        tracks.flatMap((t, i) => [
          t.times.length,
          widths[i],
          kind(t, widths[i]),
        ]),
      ),
      tracks.length,
    );
    dropped.register(this, this.id, this);
    this.values = new Float64Array(widths.reduce((sum, n) => sum + n, 0));
    let at = 0;
    for (const t of this.tracks)
      if (!t.sample) {
        t.at = at;
        at += widths.shift();
      }
  }
  _unload() {
    if (!this.id) return;
    dropped.unregister(this);
    engine.dropClip(this.id);
    this.id = 0;
  }
  play() {
    if (!this.scheduled) {
      this._load();
      for (const t of this.tracks) {
        t.rest = [];
        t.binding.getValue(t.rest);
      }
    }
    this.scheduled = true;
    return this;
  }
  stop() {
    if (this.scheduled) for (const t of this.tracks) t.binding.setValue(t.rest);
    this.scheduled = false;
    this._unload();
    return this.reset();
  }
  advance(dt) {
    if (!this.isRunning()) return;
    const d = this.clip.duration,
      step = dt * this.timeScale;
    this.time += step;
    const end = d === 0 || (step >= 0 ? this.time >= d : this.time <= 0);
    let finished = false;
    if (end) {
      const loops = d ? Math.max(1, Math.abs(Math.floor(this.time / d))) : 1;
      this.cycles += loops;
      finished =
        !d || this.loop === LoopOnce || this.cycles >= this.repetitions;
      this.time = finished ? (step < 0 ? 0 : d) : ((this.time % d) + d) % d;
    }
    engine.sampleClip(this.id, this.time, this.values);
    for (const t of this.tracks)
      if (t.sample) t.binding.setValue(t.sample(this.time));
      else t.binding.setValue(this.values, t.at);
    if (finished) {
      if (this.clampWhenFinished) this.paused = true;
      else this.enabled = false;
      this.mixer.dispatchEvent({
        type: "finished",
        action: this,
        direction: Math.sign(step),
      });
    }
  }
}
export class AnimationMixer extends Events {
  time = 0;
  timeScale = 1;
  actions = new Set();
  constructor(root) {
    super();
    this.root = root;
  }
  existingAction(clip, root = this.root) {
    return (
      [...this.actions].find((a) => a.clip === clip && a.root === root) ?? null
    );
  }
  clipAction(clip, root = this.root) {
    if (typeof clip === "string") clip = AnimationClip.findByName(root, clip);
    if (!clip) return null;
    const a = this.existingAction(clip, root) ?? new Action(this, clip, root);
    this.actions.add(a);
    return a;
  }
  update(dt) {
    dt *= this.timeScale;
    this.time += dt;
    for (const a of this.actions) a.advance(dt);
    return this;
  }
  setTime(t) {
    this.time = 0;
    for (const a of this.actions) a.time = 0;
    return this.update(t);
  }
  stopAllAction() {
    for (const a of this.actions) a.stop();
    return this;
  }
  uncacheRoot(root) {
    for (const a of this.actions)
      if (a.root === root) {
        a.stop();
        this.actions.delete(a);
      }
  }
}

export class Clock {
  constructor(autoStart = true) {
    Object.assign(this, {
      autoStart,
      startTime: 0,
      oldTime: 0,
      elapsedTime: 0,
      running: false,
    });
  }
  start() {
    this.oldTime = this.startTime = performance.now();
    this.elapsedTime = 0;
    this.running = true;
  }
  stop() {
    this.getElapsedTime();
    this.running = false;
    this.autoStart = false;
  }
  getElapsedTime() {
    this.getDelta();
    return this.elapsedTime;
  }
  getDelta() {
    if (!this.running) {
      if (this.autoStart) this.start();
      return 0;
    }
    const now = performance.now(),
      dt = (now - this.oldTime) * 0.001;
    this.oldTime = now;
    this.elapsedTime += dt;
    return dt;
  }
}
