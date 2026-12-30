import { Events } from "./geometry.js";
import { engine } from "./engine.js";
import { Quaternion, MathUtils } from "./math.js";
import "./math-extra.js"; // patches Quaternion.slerpFlat on, for QuaternionLinearInterpolant
import {
  LoopOnce,
  LoopRepeat,
  LoopPingPong,
  InterpolateDiscrete,
  InterpolateLinear,
  InterpolateSmooth,
  ZeroCurvatureEnding,
  ZeroSlopeEnding,
  WrapAroundEnding,
  NormalAnimationBlendMode,
  AdditiveAnimationBlendMode,
} from "./constants.js";

export class AnimationUtils {
  static convertArray(array, type) {
    if (!array || array.constructor === type) return array;
    return type.BYTES_PER_ELEMENT
      ? new type(array)
      : Array.prototype.slice.call(array);
  }
  static isTypedArray(o) { return ArrayBuffer.isView(o) && !(o instanceof DataView); }
  static hasTangents(s) {
    return s?.inTangents !== undefined && s?.outTangents !== undefined;
  }
  static getKeyframeOrder(times) {
    return Array.from(times, (_, i) => i).sort((i, j) => times[i] - times[j]);
  }
  static sortedArray(values, stride, order) {
    const result = new values.constructor(values.length);
    for (let i = 0, at = 0; at !== result.length; ++i)
      for (let j = 0, src = order[i] * stride; j !== stride; ++j)
        result[at++] = values[src + j];
    return result;
  }
  // AOS -> SOA: `jsonKeys` is [{time, [valuePropertyName]: v}, ...].
  static flattenJSON(jsonKeys, times, values, valuePropertyName) {
    let i = 1,
      key = jsonKeys[0];
    while (key !== undefined && key[valuePropertyName] === undefined)
      key = jsonKeys[i++];
    if (key === undefined) return;
    let value = key[valuePropertyName];
    if (value === undefined) return;
    if (Array.isArray(value))
      do {
        value = key[valuePropertyName];
        if (value !== undefined) {
          times.push(key.time);
          values.push(...value);
        }
        key = jsonKeys[i++];
      } while (key !== undefined);
    else if (value.toArray !== undefined)
      do {
        value = key[valuePropertyName];
        if (value !== undefined) {
          times.push(key.time);
          value.toArray(values, values.length);
        }
        key = jsonKeys[i++];
      } while (key !== undefined);
    else
      do {
        value = key[valuePropertyName];
        if (value !== undefined) {
          times.push(key.time);
          values.push(value);
        }
        key = jsonKeys[i++];
      } while (key !== undefined);
  }
  // A new clip holding only sourceClip's [startFrame, endFrame) segment.
  static subclip(sourceClip, name, startFrame, endFrame, fps = 30) {
    const clip = sourceClip.clone();
    clip.name = name;
    const tracks = [];
    for (const track of clip.tracks) {
      const valueSize = track.getValueSize(),
        times = [],
        values = [];
      for (let j = 0; j < track.times.length; ++j) {
        const frame = track.times[j] * fps;
        if (frame < startFrame || frame >= endFrame) continue;
        times.push(track.times[j]);
        for (let k = 0; k < valueSize; ++k)
          values.push(track.values[j * valueSize + k]);
      }
      if (!times.length) continue;
      track.times = AnimationUtils.convertArray(times, track.times.constructor);
      track.values = AnimationUtils.convertArray(
        values,
        track.values.constructor,
      );
      tracks.push(track);
    }
    clip.tracks = tracks;
    const minStartTime = Math.min(...clip.tracks.map((t) => t.times[0]));
    for (const t of clip.tracks) t.shift(-minStartTime);
    return clip.resetDuration();
  }
  // Rewrites targetClip's keys to be relative to referenceClip's pose at
  // referenceFrame, and marks it additive.
  static makeClipAdditive(
    targetClip,
    referenceFrame = 0,
    referenceClip = targetClip,
    fps = 30,
  ) {
    if (fps <= 0) fps = 30;
    const referenceTime = referenceFrame / fps;
    for (const referenceTrack of referenceClip.tracks) {
      const type = referenceTrack.ValueTypeName;
      if (type === "bool" || type === "string") continue;
      const targetTrack = targetClip.tracks.find(
        (t) => t.name === referenceTrack.name && t.ValueTypeName === type,
      );
      if (!targetTrack) continue;
      const referenceValueSize = referenceTrack.getValueSize(),
        targetValueSize = targetTrack.getValueSize(),
        lastIndex = referenceTrack.times.length - 1;
      let referenceValue;
      if (referenceTime <= referenceTrack.times[0])
        referenceValue = referenceTrack.values.slice(0, referenceValueSize);
      else if (referenceTime >= referenceTrack.times[lastIndex])
        referenceValue = referenceTrack.values.slice(
          lastIndex * referenceValueSize,
          (lastIndex + 1) * referenceValueSize,
        );
      else {
        const interpolant = referenceTrack.createInterpolant();
        interpolant.evaluate(referenceTime);
        referenceValue = interpolant.resultBuffer.slice();
      }
      if (type === "quaternion") {
        const q = new Quaternion()
          .fromArray(referenceValue)
          .normalize()
          .conjugate();
        q.toArray(referenceValue);
      }
      for (let j = 0; j < targetTrack.times.length; ++j)
        if (type === "quaternion")
          for (let k = 0; k < targetValueSize; k += 4) {
            const offset = j * targetValueSize + k;
            Quaternion.multiplyQuaternionsFlat(
              targetTrack.values,
              offset,
              referenceValue,
              0,
              targetTrack.values,
              offset,
            );
          }
        else
          for (let k = 0; k < targetValueSize; ++k)
            targetTrack.values[j * targetValueSize + k] -= referenceValue[k];
    }
    targetClip.blendMode = AdditiveAnimationBlendMode;
    return targetClip;
  }
}
// Abstract base of every Interpolant: it finds the keyframe interval around
// `t` and hands the actual blend to a subclass's interpolate_.
export class Interpolant {
  _cachedIndex = 0;
  settings = null;
  DefaultSettings_ = {};
  constructor(parameterPositions, sampleValues, sampleSize, resultBuffer) {
    this.parameterPositions = parameterPositions;
    this.sampleValues = sampleValues;
    this.valueSize = sampleSize;
    this.resultBuffer =
      resultBuffer ?? new sampleValues.constructor(sampleSize);
  }
  evaluate(t) {
    const pp = this.parameterPositions;
    let i1 = this._cachedIndex,
      t1 = pp[i1],
      t0 = pp[i1 - 1];
    if (!(t < t1) && t1 !== undefined) {
      // scan forward, falling back to a binary search past two steps
      for (let give = i1 + 2; i1 !== give;) {
        if (t1 === undefined) {
          if (t < t0) break;
          this._cachedIndex = pp.length;
          return this.copySampleValue_(pp.length - 1);
        }
        t0 = t1;
        t1 = pp[++i1];
        if (t < t1) {
          this._cachedIndex = i1;
          this.intervalChanged_(i1, t0, t1);
          return this.interpolate_(i1, t0, t, t1);
        }
      }
      let right = pp.length;
      while (i1 < right) {
        const mid = (i1 + right) >>> 1;
        if (t < pp[mid]) right = mid;
        else i1 = mid + 1;
      }
      t1 = pp[i1];
      t0 = pp[i1 - 1];
    } else if (!(t >= t0) || t0 === undefined) {
      if (t < pp[1]) {
        i1 = 2;
        t0 = pp[1];
      }
      for (let give = i1 - 2; i1 !== give;) {
        if (t0 === undefined) {
          this._cachedIndex = 0;
          return this.copySampleValue_(0);
        }
        t1 = t0;
        t0 = pp[--i1 - 1];
        if (t >= t0) {
          this._cachedIndex = i1;
          this.intervalChanged_(i1, t0, t1);
          return this.interpolate_(i1, t0, t, t1);
        }
      }
      let right = i1;
      i1 = 0;
      while (i1 < right) {
        const mid = (i1 + right) >>> 1;
        if (t < pp[mid]) right = mid;
        else i1 = mid + 1;
      }
      t1 = pp[i1];
      t0 = pp[i1 - 1];
    }
    if (t0 === undefined) {
      this._cachedIndex = 0;
      return this.copySampleValue_(0);
    }
    if (t1 === undefined) {
      this._cachedIndex = pp.length;
      return this.copySampleValue_(pp.length - 1);
    }
    this._cachedIndex = i1;
    this.intervalChanged_(i1, t0, t1);
    return this.interpolate_(i1, t0, t, t1);
  }
  getSettings_() {
    return this.settings ?? this.DefaultSettings_;
  }
  copySampleValue_(index) {
    const result = this.resultBuffer,
      values = this.sampleValues,
      stride = this.valueSize,
      offset = index * stride;
    for (let i = 0; i !== stride; ++i) result[i] = values[offset + i];
    return result;
  }
  interpolate_() {
    throw Error("Interpolant: call to abstract method");
  }
  intervalChanged_() {}
}
export class DiscreteInterpolant extends Interpolant {
  interpolate_(i1) {
    return this.copySampleValue_(i1 - 1);
  }
}
export class LinearInterpolant extends Interpolant {
  interpolate_(i1, t0, t, t1) {
    const result = this.resultBuffer,
      values = this.sampleValues,
      stride = this.valueSize,
      offset1 = i1 * stride,
      offset0 = offset1 - stride,
      weight1 = (t - t0) / (t1 - t0),
      weight0 = 1 - weight1;
    for (let i = 0; i !== stride; ++i)
      result[i] = values[offset0 + i] * weight0 + values[offset1 + i] * weight1;
    return result;
  }
}
export class QuaternionLinearInterpolant extends Interpolant {
  interpolate_(i1, t0, t, t1) {
    const result = this.resultBuffer,
      values = this.sampleValues,
      stride = this.valueSize,
      alpha = (t - t0) / (t1 - t0);
    for (
      let offset = i1 * stride, end = offset + stride;
      offset !== end;
      offset += 4
    )
      Quaternion.slerpFlat(
        result,
        0,
        values,
        offset - stride,
        values,
        offset,
        alpha,
      );
    return result;
  }
}
// A Hermite spline whose slope at each sample is the chord to its neighbours.
export class CubicInterpolant extends Interpolant {
  _weightPrev = -0;
  _offsetPrev = -0;
  _weightNext = -0;
  _offsetNext = -0;
  DefaultSettings_ = {
    endingStart: ZeroCurvatureEnding,
    endingEnd: ZeroCurvatureEnding,
  };
  intervalChanged_(i1, t0, t1) {
    const pp = this.parameterPositions;
    let iPrev = i1 - 2,
      iNext = i1 + 1,
      tPrev = pp[iPrev],
      tNext = pp[iNext];
    if (tPrev === undefined) {
      switch (this.getSettings_().endingStart) {
        case ZeroSlopeEnding:
          iPrev = i1;
          tPrev = 2 * t0 - t1;
          break;
        case WrapAroundEnding:
          iPrev = pp.length - 2;
          tPrev = t0 + pp[iPrev] - pp[iPrev + 1];
          break;
        default:
          iPrev = i1;
          tPrev = t1;
      }
    }
    if (tNext === undefined) {
      switch (this.getSettings_().endingEnd) {
        case ZeroSlopeEnding:
          iNext = i1;
          tNext = 2 * t1 - t0;
          break;
        case WrapAroundEnding:
          iNext = 1;
          tNext = t1 + pp[1] - pp[0];
          break;
        default:
          iNext = i1 - 1;
          tNext = t0;
      }
    }
    const halfDt = (t1 - t0) * 0.5,
      stride = this.valueSize;
    this._weightPrev = halfDt / (t0 - tPrev);
    this._weightNext = halfDt / (tNext - t1);
    this._offsetPrev = iPrev * stride;
    this._offsetNext = iNext * stride;
  }
  interpolate_(i1, t0, t, t1) {
    const result = this.resultBuffer,
      values = this.sampleValues,
      stride = this.valueSize,
      o1 = i1 * stride,
      o0 = o1 - stride,
      oP = this._offsetPrev,
      oN = this._offsetNext,
      wP = this._weightPrev,
      wN = this._weightNext,
      p = (t - t0) / (t1 - t0),
      pp = p * p,
      ppp = pp * p,
      sP = -wP * ppp + 2 * wP * pp - wP * p,
      s0 = (1 + wP) * ppp + (-1.5 - 2 * wP) * pp + (-0.5 + wP) * p + 1,
      s1 = (-1 - wN) * ppp + (1.5 + wN) * pp + 0.5 * p,
      sN = wN * ppp - wN * pp;
    for (let i = 0; i !== stride; ++i)
      result[i] =
        sP * values[oP + i] +
        s0 * values[o0 + i] +
        s1 * values[o1 + i] +
        sN * values[oN + i];
    return result;
  }
}
// A timed sequence of keyframes animating one property. Subclasses only set
// ValueTypeName/ValueBufferType/DefaultInterpolation (and, for quaternions,
// the slerp factory): the data and its interpolants live here, so a user's
// own subclass or Interpolant works the same way three's does.
export class KeyframeTrack {
  constructor(name, times, values, interpolation) {
    if (name === undefined)
      throw Error("KeyframeTrack: track name is undefined");
    if (times === undefined || times.length === 0)
      throw Error("KeyframeTrack: no keyframes in track named " + name);
    this.name = name;
    this.times = AnimationUtils.convertArray(times, this.TimeBufferType);
    this.values = AnimationUtils.convertArray(values, this.ValueBufferType);
    this.setInterpolation(interpolation ?? this.DefaultInterpolation);
  }
  static toJSON(track) {
    const type = track.constructor;
    let json;
    if (type.toJSON !== KeyframeTrack.toJSON) json = type.toJSON(track);
    else {
      json = {
        name: track.name,
        times: AnimationUtils.convertArray(track.times, Array),
        values: AnimationUtils.convertArray(track.values, Array),
      };
      const interpolation = track.getInterpolation();
      if (interpolation !== track.DefaultInterpolation)
        json.interpolation = interpolation;
      if (AnimationUtils.hasTangents(track.settings))
        json.settings = {
          inTangents: AnimationUtils.convertArray(
            track.settings.inTangents,
            Array,
          ),
          outTangents: AnimationUtils.convertArray(
            track.settings.outTangents,
            Array,
          ),
        };
    }
    json.type = track.ValueTypeName;
    return json;
  }
  InterpolantFactoryMethodDiscrete(result) {
    return new DiscreteInterpolant(
      this.times,
      this.values,
      this.getValueSize(),
      result,
    );
  }
  InterpolantFactoryMethodLinear(result) {
    return new LinearInterpolant(
      this.times,
      this.values,
      this.getValueSize(),
      result,
    );
  }
  InterpolantFactoryMethodSmooth(result) {
    return new CubicInterpolant(
      this.times,
      this.values,
      this.getValueSize(),
      result,
    );
  }
  setInterpolation(interpolation) {
    const factory = {
      [InterpolateDiscrete]: this.InterpolantFactoryMethodDiscrete,
      [InterpolateLinear]: this.InterpolantFactoryMethodLinear,
      [InterpolateSmooth]: this.InterpolantFactoryMethodSmooth,
    }[interpolation];
    if (!factory) {
      if (this.createInterpolant === undefined) {
        if (interpolation !== this.DefaultInterpolation)
          return this.setInterpolation(this.DefaultInterpolation);
        throw Error(
          "unsupported interpolation for " +
            this.ValueTypeName +
            " track named " +
            this.name,
        );
      }
      console.warn(
        "KeyframeTrack: unsupported interpolation for " +
          this.ValueTypeName +
          " track named " +
          this.name,
      );
      return this;
    }
    this.createInterpolant = factory;
    return this;
  }
  getInterpolation() {
    if (this.createInterpolant === this.InterpolantFactoryMethodDiscrete)
      return InterpolateDiscrete;
    if (this.createInterpolant === this.InterpolantFactoryMethodLinear)
      return InterpolateLinear;
    if (this.createInterpolant === this.InterpolantFactoryMethodSmooth)
      return InterpolateSmooth;
  }
  getValueSize() {
    return this.values.length / this.times.length;
  }
  shift(timeOffset) {
    if (timeOffset)
      for (let i = 0; i < this.times.length; ++i) this.times[i] += timeOffset;
    return this;
  }
  scale(timeScale) {
    if (timeScale !== 1)
      for (let i = 0; i < this.times.length; ++i) this.times[i] *= timeScale;
    return this;
  }
  trim(startTime, endTime) {
    const times = this.times,
      nKeys = times.length;
    let from = 0,
      to = nKeys - 1;
    while (from !== nKeys && times[from] < startTime) ++from;
    while (to !== -1 && times[to] > endTime) --to;
    ++to;
    if (from !== 0 || to !== nKeys) {
      if (from >= to) {
        to = Math.max(to, 1);
        from = to - 1;
      }
      const stride = this.getValueSize();
      this.times = times.slice(from, to);
      this.values = this.values.slice(from * stride, to * stride);
    }
    return this;
  }
  validate() {
    let valid = true;
    const valueSize = this.getValueSize();
    if (valueSize - Math.floor(valueSize) !== 0) {
      console.error("KeyframeTrack: invalid value size in track", this);
      valid = false;
    }
    const { times, values } = this;
    if (!times.length) {
      console.error("KeyframeTrack: track is empty", this);
      valid = false;
    }
    let prev = null;
    for (let i = 0; i !== times.length; i++) {
      const t = times[i];
      if (typeof t === "number" && Number.isNaN(t)) {
        console.error("KeyframeTrack: time is not a valid number", this, i, t);
        valid = false;
        break;
      }
      if (prev !== null && prev > t) {
        console.error("KeyframeTrack: out of order keys", this, i, t, prev);
        valid = false;
        break;
      }
      prev = t;
    }
    if (values && AnimationUtils.isTypedArray(values))
      for (let i = 0; i !== values.length; ++i)
        if (Number.isNaN(values[i])) {
          console.error(
            "KeyframeTrack: value is not a valid number",
            this,
            i,
            values[i],
          );
          valid = false;
          break;
        }
    return valid;
  }
  optimize() {
    const times = this.times.slice(),
      values = this.values.slice(),
      stride = this.getValueSize(),
      smooth = this.getInterpolation() === InterpolateSmooth,
      lastIndex = times.length - 1;
    let writeIndex = 1;
    for (let i = 1; i < lastIndex; ++i) {
      let keep = false;
      const time = times[i],
        timeNext = times[i + 1];
      if (time !== timeNext && (i !== 1 || time !== times[0])) {
        if (!smooth) {
          const offset = i * stride,
            offsetP = offset - stride,
            offsetN = offset + stride;
          for (let j = 0; j !== stride; ++j) {
            const value = values[offset + j];
            if (
              value !== values[offsetP + j] ||
              value !== values[offsetN + j]
            ) {
              keep = true;
              break;
            }
          }
        } else keep = true;
      }
      if (keep) {
        if (i !== writeIndex) {
          times[writeIndex] = times[i];
          for (let j = 0; j !== stride; ++j)
            values[writeIndex * stride + j] = values[i * stride + j];
        }
        ++writeIndex;
      }
    }
    if (lastIndex > 0) {
      times[writeIndex] = times[lastIndex];
      for (let j = 0; j !== stride; ++j)
        values[writeIndex * stride + j] = values[lastIndex * stride + j];
      ++writeIndex;
    }
    if (writeIndex !== times.length) {
      this.times = times.slice(0, writeIndex);
      this.values = values.slice(0, writeIndex * stride);
    } else {
      this.times = times;
      this.values = values;
    }
    return this;
  }
  clone() {
    const Type = this.constructor,
      track = new Type(this.name, this.times.slice(), this.values.slice());
    track.createInterpolant = this.createInterpolant;
    if (AnimationUtils.hasTangents(this.settings))
      track.settings = {
        inTangents: this.settings.inTangents.slice(),
        outTangents: this.settings.outTangents.slice(),
      };
    return track;
  }
}
// Defaults live on the prototype, not as class fields: a class field only
// takes effect after super() returns, which is too late for KeyframeTrack's
// own constructor to see a subclass's ValueBufferType/DefaultInterpolation.
Object.assign(KeyframeTrack.prototype, {
  ValueTypeName: "",
  TimeBufferType: Float32Array,
  ValueBufferType: Float32Array,
  DefaultInterpolation: InterpolateLinear,
});
export class NumberKeyframeTrack extends KeyframeTrack {}
NumberKeyframeTrack.prototype.ValueTypeName = "number";
export class VectorKeyframeTrack extends KeyframeTrack {}
VectorKeyframeTrack.prototype.ValueTypeName = "vector";
export class ColorKeyframeTrack extends KeyframeTrack {}
ColorKeyframeTrack.prototype.ValueTypeName = "color";
export class BooleanKeyframeTrack extends KeyframeTrack {}
Object.assign(BooleanKeyframeTrack.prototype, {
  ValueTypeName: "bool",
  ValueBufferType: Array,
  DefaultInterpolation: InterpolateDiscrete,
  InterpolantFactoryMethodLinear: undefined,
  InterpolantFactoryMethodSmooth: undefined,
});
export class StringKeyframeTrack extends KeyframeTrack {}
Object.assign(StringKeyframeTrack.prototype, {
  ValueTypeName: "string",
  ValueBufferType: Array,
  DefaultInterpolation: InterpolateDiscrete,
  InterpolantFactoryMethodLinear: undefined,
  InterpolantFactoryMethodSmooth: undefined,
});
export class QuaternionKeyframeTrack extends KeyframeTrack {
  InterpolantFactoryMethodLinear(result) {
    return new QuaternionLinearInterpolant(
      this.times,
      this.values,
      this.getValueSize(),
      result,
    );
  }
}
Object.assign(QuaternionKeyframeTrack.prototype, {
  ValueTypeName: "quaternion",
  InterpolantFactoryMethodSmooth: undefined,
});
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
const trackTypeFor = (typeName) => {
  const t = {
    scalar: NumberKeyframeTrack,
    double: NumberKeyframeTrack,
    float: NumberKeyframeTrack,
    number: NumberKeyframeTrack,
    integer: NumberKeyframeTrack,
    vector: VectorKeyframeTrack,
    vector2: VectorKeyframeTrack,
    vector3: VectorKeyframeTrack,
    vector4: VectorKeyframeTrack,
    color: ColorKeyframeTrack,
    quaternion: QuaternionKeyframeTrack,
    bool: BooleanKeyframeTrack,
    boolean: BooleanKeyframeTrack,
    string: StringKeyframeTrack,
  }[typeName.toLowerCase()];
  if (!t) throw Error("KeyframeTrack: unsupported typeName " + typeName);
  return t;
};
// Three.js's own serialized-clip JSON: every track carries a `type`.
function parseKeyframeTrack(json) {
  if (json.type === undefined)
    throw Error("KeyframeTrack: track type undefined, can not parse");
  const Type = trackTypeFor(json.type);
  if (json.times === undefined) {
    const times = [],
      values = [];
    AnimationUtils.flattenJSON(json.keys, times, values, "value");
    json.times = times;
    json.values = values;
  }
  const track = Type.parse
    ? Type.parse(json)
    : new Type(json.name, json.times, json.values, json.interpolation);
  if (AnimationUtils.hasTangents(json.settings))
    track.settings = {
      inTangents: AnimationUtils.convertArray(
        json.settings.inTangents,
        Float32Array,
      ),
      outTangents: AnimationUtils.convertArray(
        json.settings.outTangents,
        Float32Array,
      ),
    };
  return track;
}
export class AnimationClip {
  constructor(
    name = "",
    duration = -1,
    tracks = [],
    blendMode = NormalAnimationBlendMode,
  ) {
    Object.assign(this, { name, duration, tracks, blendMode });
    this.uuid = MathUtils.generateUUID();
    this.userData = {};
    if (duration < 0) this.resetDuration();
  }
  resetDuration() {
    this.duration = Math.max(0, ...this.tracks.map((t) => t.times.at(-1) ?? 0));
    return this;
  }
  trim() {
    for (const t of this.tracks) t.trim(0, this.duration);
    return this;
  }
  validate() {
    return this.tracks.every((t) => t.validate());
  }
  optimize() {
    for (const t of this.tracks) t.optimize();
    return this;
  }
  static findByName(root, name) {
    return (
      (root.animations ?? root.geometry?.animations ?? root).find(
        (c) => c.name === name,
      ) ?? null
    );
  }
  // gltf.js builds tracks as plain {name,times,values,interpolation} objects,
  // not real KeyframeTracks, with a glTF-style interpolation string (see
  // kind() below) - AnimationLoader's older fixtures use that same shape,
  // with no per-track `type`. Three's own AnimationClip.toJSON always sets
  // one, so that's what picks which of the two this reads.
  static parse(json) {
    if (!(json.tracks ?? []).some((t) => t.type !== undefined))
      return new AnimationClip(
        json.name,
        json.duration,
        (json.tracks ?? []).map((t) => ({
          name: t.name,
          times: Float32Array.from(t.times ?? []),
          values: Float32Array.from(t.values ?? []),
          interpolation:
            t.interpolation === InterpolateDiscrete ? "STEP" : t.interpolation,
        })),
        json.blendMode,
      );
    const frameTime = 1 / (json.fps || 1),
      tracks = (json.tracks ?? []).map((t) =>
        parseKeyframeTrack(t).scale(frameTime),
      );
    const clip = new this(json.name, json.duration, tracks, json.blendMode);
    clip.uuid = json.uuid ?? clip.uuid;
    clip.userData = JSON.parse(json.userData || "{}");
    return clip;
  }
  static toJSON(clip) {
    return {
      name: clip.name,
      duration: clip.duration,
      tracks: clip.tracks.map((t) => KeyframeTrack.toJSON(t)),
      uuid: clip.uuid,
      blendMode: clip.blendMode,
      userData: JSON.stringify(clip.userData),
    };
  }
  toJSON() {
    return this.constructor.toJSON(this);
  }
  // One NumberKeyframeTrack per morph target, each a triangular pulse (0,1,0)
  // around its own frame, used by glTF/OBJ morph-sequence loaders.
  static CreateFromMorphTargetSequence(name, morphTargetSequence, fps, noLoop) {
    const n = morphTargetSequence.length,
      tracks = [];
    for (let i = 0; i < n; i++) {
      let times = [(i + n - 1) % n, i, (i + 1) % n],
        values = [0, 1, 0];
      const order = AnimationUtils.getKeyframeOrder(times);
      times = AnimationUtils.sortedArray(times, 1, order);
      values = AnimationUtils.sortedArray(values, 1, order);
      if (!noLoop && times[0] === 0) {
        times.push(n);
        values.push(values[0]);
      }
      tracks.push(
        new NumberKeyframeTrack(
          ".morphTargetInfluences[" + morphTargetSequence[i].name + "]",
          times,
          values,
        ).scale(1 / fps),
      );
    }
    return new this(name, -1, tracks);
  }
  // Groups morph targets named e.g. "RunL01", "RunL02", ... by their shared
  // prefix into one CreateFromMorphTargetSequence clip per prefix.
  static CreateClipsFromMorphTargetSequences(morphTargets, fps, noLoop) {
    const byName = {},
      pattern = /^([\w-]*?)([\d]+)$/;
    for (const morphTarget of morphTargets) {
      const parts = morphTarget.name.match(pattern);
      if (parts?.length > 1) (byName[parts[1]] ??= []).push(morphTarget);
    }
    return Object.entries(byName).map(([name, targets]) =>
      this.CreateFromMorphTargetSequence(name, targets, fps, noLoop),
    );
  }
  clone() {
    const clip = new this.constructor(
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
    clip.userData = JSON.parse(JSON.stringify(this.userData));
    return clip;
  }
}
// A root standing in for several identical objects, so one AnimationMixer
// can drive all of them with the same clip. Simpler than three's own (no
// per-path stats/caching), but the same public shape: construct with the
// objects, add/remove/uncache them, and use it as a mixer's/clipAction's
// root. A path resolves directly against each member (no node-name search:
// every object plays the same track names).
export class AnimationObjectGroup {
  isAnimationObjectGroup = true;
  constructor(...objects) {
    this.uuid = MathUtils.generateUUID();
    this._objects = objects.slice();
    this._bindings = new Map();
  }
  _bindingsFor(path) {
    let list = this._bindings.get(path);
    if (!list)
      this._bindings.set(
        path,
        (list = this._objects.map((o) => new PropertyBinding(o, path))),
      );
    return list;
  }
  getValue(path, array, offset) {
    this._bindingsFor(path)[0]?.getValue(array, offset);
  }
  setValue(path, array, offset) {
    for (const b of this._bindingsFor(path)) b.setValue(array, offset);
  }
  add(...objects) {
    for (const o of objects)
      if (!this._objects.includes(o)) this._objects.push(o);
    this._bindings.clear();
  }
  remove(...objects) {
    this._objects = this._objects.filter((o) => !objects.includes(o));
    this._bindings.clear();
  }
  uncache(...objects) {
    if (objects.length) this.remove(...objects);
    else this._bindings.clear();
  }
}
// Wraps an AnimationObjectGroup the same way three's real Composite does,
// for code (three-stdlib's GLTFLoader among it) that constructs or checks
// for PropertyBinding.Composite directly instead of going through
// PropertyBinding.create(). AnimationObjectGroup already does its own
// per-path binding/caching, so this just forwards into it - no separate
// per-binding bind()/unbind() bookkeeping needed, unlike three's version.
class Composite {
  constructor(targetGroup, path) {
    this._group = targetGroup;
    this._path = path;
  }
  getValue(array, offset) {
    this._group.getValue(this._path, array, offset);
  }
  setValue(array, offset) {
    this._group.setValue(this._path, array, offset);
  }
  bind() {}
  unbind() {}
}
export class PropertyBinding {
  // Matches three exactly: space -> underscore, then drop the characters
  // parseTrackName's regex reserves for path syntax ([].:/), so a sanitized
  // name round-trips through parseTrackName unambiguously.
  static sanitizeNodeName(name) {
    return name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
  }
  static create(root, path, parsedPath) {
    return root?.isAnimationObjectGroup
      ? new PropertyBinding.Composite(root, path, parsedPath)
      : new PropertyBinding(root, path, parsedPath);
  }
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
  // A name without the characters that mean something in a track's path.
  static sanitizeNodeName(name) {
    return name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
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
    if (root?.isAnimationObjectGroup) {
      this.isGroup = true;
      this.target = root;
      this.path = path;
      return;
    }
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
    if (this.isGroup) return this.target.getValue(this.path, a, i);
    const v = this.target[this.key];
    if (v.toArray) {
      const values = v.toArray();
      for (let j = 0; j < values.length; j++) a[i + j] = values[j];
    } else a[i] = v;
  }
  setValue(a, i = 0) {
    if (this.isGroup) return this.target.setValue(this.path, a, i);
    const v = this.target[this.key];
    if (v.fromArray) v.fromArray(a, i);
    else if (v.toArray && v.set) v.set(...a.slice(i, i + v.toArray().length));
    else this.target[this.key] = a[i];
  }
  // Three's real bind()/unbind() lazily resolve/release the target; this
  // constructor already resolves it eagerly, so there's nothing to do -
  // these exist only so code that calls them directly on a binding (not
  // through an AnimationAction) doesn't find them missing.
  bind() {}
  unbind() {}
}
PropertyBinding.Composite = Composite;
// Whether a track is one the engine can sample itself: a plain gltf.js
// track (no class, just STEP/LINEAR/CUBICSPLINE strings - never seen here,
// since CUBICSPLINE ones already set createInterpolant), or a KeyframeTrack
// left at its class's own default/discrete/slerp interpolant. Anything a
// user retuned - Smooth, Bezier, a subclassed factory or interpolate_ - must
// run its own Interpolant instead.
// Whether a track is one the engine can sample itself: a plain gltf.js
// track (no class, just STEP/LINEAR/CUBICSPLINE strings - never seen here,
// since CUBICSPLINE ones already set createInterpolant), or a KeyframeTrack
// left at its class's own default/discrete/slerp interpolant. Anything a
// user retuned - Smooth, Bezier, a subclassed factory or interpolate_ - must
// run its own Interpolant instead.
const standard = (track) => {
  const f = track.createInterpolant;
  return (
    f === undefined ||
    f === KeyframeTrack.prototype.InterpolantFactoryMethodDiscrete ||
    f === KeyframeTrack.prototype.InterpolantFactoryMethodLinear ||
    f === QuaternionKeyframeTrack.prototype.InterpolantFactoryMethodLinear
  );
};
// How a track's values run between its keys, as numbered in cpp/maths.hpp.
const kind = (track, width) => {
  const f = track.createInterpolant;
  if (f === KeyframeTrack.prototype.InterpolantFactoryMethodDiscrete) return 1;
  if (f === QuaternionKeyframeTrack.prototype.InterpolantFactoryMethodLinear)
    return 2;
  if (f !== undefined) return 0;
  return track.interpolation === "STEP"
    ? 1
    : width === 4 && track.name.endsWith(".quaternion")
      ? 2
      : 0;
};
// Some tracks sample themselves, or hold names or switches the engine cannot.
function sampler(track) {
  const { times, values } = track;
  const n = values.length / times.length;
  if (!times.length || !Number.isInteger(n))
    throw Error("Invalid animation track");
  if (typeof values[0] === "number" && standard(track)) return null;
  if (track.createInterpolant) {
    const own = track.createInterpolant();
    return (t) => own.evaluate(t);
  }
  return (t) => {
    const i = Math.max(
      0,
      times.findLastIndex((time) => time <= t),
    );
    return values.slice(i * n, (i + 1) * n);
  };
}
const dropped = new FinalizationRegistry((id) => engine.dropClip(id));
// Two or more actions can target the same property (crossfading between
// clips, or layering an additive one over a base pose): the mixer shares
// one PropertyMixer per (root, track name) across every action that touches
// it, so their contributions blend instead of each just overwriting the
// last - a weighted running average for the normal blend (order-
// independent), a separate running sum for the additive one, composed
// together only once, when applied.
// Weighted running-average blending for one bound property, shared by every
// AnimationAction that targets it - same job and math as three's own
// PropertyMixer, just without its five-slot double buffer (this one
// starts every tick's accumulation from zero instead, via AnimationMixer's
// _touched set, so it doesn't need one).
export class PropertyMixer {
  cum = 0;
  cumAdd = 0;
  constructor(binding, typeName, valueSize) {
    this.binding = binding;
    this.valueSize = valueSize;
    this.quat = typeName === "quaternion";
    this.select = typeName === "string" || typeName === "bool";
    this.width = valueSize;
    this.rest = new Array(this.width);
    this.saveOriginalState();
    this.mixed = this.rest.slice();
  }
  saveOriginalState() {
    this.binding.getValue(this.rest);
  }
  restoreOriginalState() {
    this.binding.setValue(this.rest);
  }
  accumulate(v, weight) {
    if (!weight) return;
    if (!this.cum) {
      for (let i = 0; i !== this.width; ++i) this.mixed[i] = v[i];
      this.cum = weight;
    } else {
      this.cum += weight;
      this._mix(this.mixed, v, weight / this.cum);
    }
  }
  accumulateAdditive(v, weight) {
    if (!weight) return;
    if (!this.cumAdd)
      this.add = this.quat ? [0, 0, 0, 1] : new Array(this.width).fill(0);
    if (this.quat) {
      const work = [0, 0, 0, 1];
      Quaternion.multiplyQuaternionsFlat(work, 0, this.add, 0, v, 0);
      Quaternion.slerpFlat(this.add, 0, this.add, 0, work, 0, weight);
    } else if (this.select) {
      if (weight >= 0.5)
        for (let i = 0; i !== this.width; ++i) this.add[i] = v[i];
    } else for (let i = 0; i !== this.width; ++i) this.add[i] += v[i] * weight;
    this.cumAdd += weight;
  }
  apply() {
    if (!this.cum && !this.cumAdd) return;
    if (this.cum < 1) this._mix(this.mixed, this.rest, 1 - this.cum);
    if (this.cumAdd > 0)
      if (this.quat) {
        const work = [0, 0, 0, 1];
        Quaternion.multiplyQuaternionsFlat(work, 0, this.mixed, 0, this.add, 0);
        for (let i = 0; i !== 4; ++i) this.mixed[i] = work[i];
      } else if (this.select)
        for (let i = 0; i !== this.width; ++i) this.mixed[i] = this.add[i];
      else for (let i = 0; i !== this.width; ++i) this.mixed[i] += this.add[i];
    this.binding.setValue(this.mixed);
    this.cum = 0;
    this.cumAdd = 0;
  }
  _mix(dst, src, t) {
    if (this.quat) Quaternion.slerpFlat(dst, 0, dst, 0, src, 0, t);
    else if (this.select) {
      if (t >= 0.5) for (let i = 0; i !== this.width; ++i) dst[i] = src[i];
    } else {
      const s = 1 - t;
      for (let i = 0; i !== this.width; ++i) dst[i] = dst[i] * s + src[i] * t;
    }
  }
}
export class AnimationAction {
  loop = LoopRepeat;
  repetitions = Infinity;
  timeScale = 1;
  weight = 1;
  paused = false;
  enabled = true;
  clampWhenFinished = false;
  scheduled = false;
  time = 0;
  _effectiveTimeScale = 1;
  _effectiveWeight = 1;
  _loopCount = -1;
  _startTime = null;
  _fade = null;
  _warp = null;
  _restoreTimeScale = null;
  constructor(mixer, clip, localRoot = null, blendMode = clip.blendMode) {
    Object.assign(this, { mixer, clip, localRoot, blendMode });
    this.tracks = clip.tracks.map((t) => ({
      binding: mixer._binding(this.getRoot(), t.name),
      sample: sampler(t),
      width: t.values.length / t.times.length,
    }));
  }
  getRoot() {
    return this.localRoot ?? this.mixer.root;
  }
  getMixer() {
    return this.mixer;
  }
  getClip() {
    return this.clip;
  }
  reset() {
    this.paused = false;
    this.enabled = true;
    this.time = 0;
    this._loopCount = -1;
    this._startTime = null;
    return this.stopFading().stopWarping();
  }
  setLoop(loop, repetitions) {
    Object.assign(this, { loop, repetitions });
    return this;
  }
  setEffectiveWeight(weight) {
    this.weight = weight;
    this._effectiveWeight = this.enabled ? weight : 0;
    return this.stopFading();
  }
  getEffectiveWeight() {
    return this._effectiveWeight;
  }
  setEffectiveTimeScale(timeScale) {
    this.timeScale = timeScale;
    this._effectiveTimeScale = this.paused ? 0 : timeScale;
    return this.stopWarping();
  }
  getEffectiveTimeScale() {
    return this._effectiveTimeScale;
  }
  setDuration(duration) {
    this.timeScale = this.clip.duration / duration;
    return this.stopWarping();
  }
  syncWith(action) {
    this.time = action.time;
    this.timeScale = action.timeScale;
    return this.stopWarping();
  }
  startAt(time) {
    this._startTime = time;
    return this;
  }
  isRunning() {
    return (
      this.scheduled &&
      this.enabled &&
      !this.paused &&
      this.timeScale !== 0 &&
      this._startTime === null
    );
  }
  isScheduled() {
    return this.scheduled;
  }
  fadeIn(duration) {
    this._fade = {
      t0: this.mixer.time,
      t1: this.mixer.time + duration,
      v0: 0,
      v1: 1,
    };
    return this;
  }
  fadeOut(duration) {
    this._fade = {
      t0: this.mixer.time,
      t1: this.mixer.time + duration,
      v0: 1,
      v1: 0,
    };
    return this;
  }
  stopFading() {
    this._fade = null;
    return this;
  }
  crossFadeFrom(fadeOutAction, duration, warp = false) {
    fadeOutAction.fadeOut(duration);
    this.fadeIn(duration);
    if (warp) {
      const startEndRatio = fadeOutAction.clip.duration / this.clip.duration,
        endStartRatio = this.clip.duration / fadeOutAction.clip.duration;
      fadeOutAction._restoreTimeScale = fadeOutAction.timeScale;
      this._restoreTimeScale = this.timeScale;
      fadeOutAction.warp(1, startEndRatio, duration);
      this.warp(endStartRatio, 1, duration);
    }
    return this;
  }
  crossFadeTo(fadeInAction, duration, warp = false) {
    return fadeInAction.crossFadeFrom(this, duration, warp);
  }
  warp(startTimeScale, endTimeScale, duration) {
    const now = this.mixer.time;
    this._warp = {
      t0: now,
      t1: now + duration,
      v0: startTimeScale / this.timeScale,
      v1: endTimeScale / this.timeScale,
    };
    return this;
  }
  halt(duration) {
    return this.warp(this._effectiveTimeScale, 0, duration);
  }
  stopWarping() {
    this._warp = null;
    this._restoreTimeScale = null;
    return this;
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
    if (!this.scheduled) this._load();
    this.scheduled = true;
    return this;
  }
  stop() {
    this.scheduled = false;
    // Once no other scheduled action still shares a track's binding, put
    // that property back the way it was before any of them touched it -
    // matching three's PropertyMixer.restoreOriginalState, just run eagerly
    // here instead of waited for the mixer's next bookkeeping pass.
    for (const t of this.tracks)
      if (
        ![...this.mixer.actions].some(
          (a) =>
            a !== this &&
            a.scheduled &&
            a.tracks.some((ot) => ot.binding === t.binding),
        )
      )
        t.binding.restoreOriginalState();
    this._unload();
    return this.reset();
  }
  _updateWeight(time) {
    let weight = 0;
    if (this.enabled) {
      weight = this.weight;
      const f = this._fade;
      if (f) {
        const u =
            f.t1 === f.t0
              ? 1
              : Math.min(1, Math.max(0, (time - f.t0) / (f.t1 - f.t0))),
          v = f.v0 + (f.v1 - f.v0) * u;
        weight *= v;
        if (time > f.t1) {
          this.stopFading();
          if (v === 0) this.enabled = false;
        }
      }
    }
    this._effectiveWeight = weight;
    return weight;
  }
  _updateTimeScale(time) {
    let timeScale = 0;
    if (!this.paused) {
      timeScale = this.timeScale;
      const w = this._warp;
      if (w) {
        const u =
            w.t1 === w.t0
              ? 1
              : Math.min(1, Math.max(0, (time - w.t0) / (w.t1 - w.t0))),
          v = w.v0 + (w.v1 - w.v0) * u;
        timeScale *= v;
        if (time > w.t1) {
          if (v === 0) this.paused = true;
          else {
            if (this._restoreTimeScale !== null)
              timeScale = this._restoreTimeScale;
            this.timeScale = timeScale;
          }
          this.stopWarping();
        }
      }
    }
    this._effectiveTimeScale = timeScale;
    return timeScale;
  }
  _updateTime(deltaTime) {
    const duration = this.clip.duration,
      loop = this.loop,
      pingPong = loop === LoopPingPong;
    let time = this.time + deltaTime,
      loopCount = this._loopCount;
    if (deltaTime === 0) {
      if (loopCount === -1) return time;
      return pingPong && (loopCount & 1) === 1 ? duration - time : time;
    }
    if (!duration) {
      if (this.clampWhenFinished) this.paused = true;
      else this.enabled = false;
      this.time = 0;
      this.mixer.dispatchEvent({
        type: "finished",
        action: this,
        direction: deltaTime < 0 ? -1 : 1,
      });
      return 0;
    }
    if (loop === LoopOnce) {
      if (loopCount === -1) this._loopCount = 0;
      if (time >= duration) time = duration;
      else if (time < 0) time = 0;
      else {
        this.time = time;
        return time;
      }
      if (this.clampWhenFinished) this.paused = true;
      else this.enabled = false;
      this.time = time;
      this.mixer.dispatchEvent({
        type: "finished",
        action: this,
        direction: deltaTime < 0 ? -1 : 1,
      });
    } else {
      if (loopCount === -1) loopCount = 0;
      if (time >= duration || time < 0) {
        const loopDelta = Math.floor(time / duration);
        time -= duration * loopDelta;
        loopCount += Math.abs(loopDelta);
        const pending = this.repetitions - loopCount;
        if (pending <= 0) {
          if (this.clampWhenFinished) this.paused = true;
          else this.enabled = false;
          time = deltaTime > 0 ? duration : 0;
          this.time = time;
          this.mixer.dispatchEvent({
            type: "finished",
            action: this,
            direction: deltaTime > 0 ? 1 : -1,
          });
        } else {
          this._loopCount = loopCount;
          this.time = time;
          this.mixer.dispatchEvent({ type: "loop", action: this, loopDelta });
        }
      } else {
        this._loopCount = loopCount;
        this.time = time;
      }
      if (pingPong && (loopCount & 1) === 1) return duration - time;
    }
    return time;
  }
  _update(time, deltaTime) {
    if (!this.scheduled) return;
    if (!this.enabled) {
      this._updateWeight(time);
      return;
    }
    const startTime = this._startTime;
    if (startTime !== null) {
      const timeRunning = (time - startTime) * Math.sign(deltaTime || 1);
      if (timeRunning < 0) deltaTime = 0;
      else {
        this._startTime = null;
        deltaTime = Math.sign(deltaTime || 1) * timeRunning;
      }
    }
    deltaTime *= this._updateTimeScale(time);
    const clipTime = this._updateTime(deltaTime);
    const weight = this._updateWeight(time);
    if (weight > 0) this._sample(clipTime, weight);
  }
  _sample(clipTime, weight) {
    engine.sampleClip(this.id, clipTime, this.values);
    const additive = this.blendMode === AdditiveAnimationBlendMode;
    for (const t of this.tracks) {
      const v = t.sample
        ? t.sample(clipTime)
        : this.values.subarray(t.at, t.at + t.width);
      if (additive) t.binding.accumulateAdditive(v, weight);
      else t.binding.accumulate(v, weight);
      this.mixer._touched.add(t.binding);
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
    this._bindings = new Map();
    this._touched = new Set();
  }
  _binding(root, path) {
    let forRoot = this._bindings.get(root);
    if (!forRoot) this._bindings.set(root, (forRoot = new Map()));
    let b = forRoot.get(path);
    if (!b) {
      const binding = new PropertyBinding(root, path),
        // Every member of a group has the same kind of value, so ask the first.
        one = binding.isGroup ? root._bindingsFor(path)[0] : binding,
        v = one?.target?.[one.key],
        typeName = v?.isQuaternion
          ? "quaternion"
          : typeof v === "boolean" || typeof v === "string"
            ? "bool"
            : "number",
        valueSize =
          typeName === "quaternion" ? 4 : (v?.toArray?.().length ?? 1);
      forRoot.set(path, (b = new PropertyMixer(binding, typeName, valueSize)));
    }
    return b;
  }
  existingAction(clip, root = this.root) {
    if (typeof clip === "string") clip = AnimationClip.findByName(root, clip);
    for (const a of this.actions)
      if (a.clip === clip && a.getRoot() === root) return a;
    return null;
  }
  clipAction(clip, root = this.root, blendMode) {
    if (typeof clip === "string") clip = AnimationClip.findByName(root, clip);
    if (!clip) return null;
    const a =
      this.existingAction(clip, root) ??
      new AnimationAction(
        this,
        clip,
        root === this.root ? null : root,
        blendMode,
      );
    this.actions.add(a);
    return a;
  }
  update(dt) {
    dt *= this.timeScale;
    this.time += dt;
    this._touched.clear();
    for (const a of this.actions) a._update(this.time, dt);
    for (const b of this._touched) b.apply();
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
      if (a.getRoot() === root) {
        a.stop();
        this.actions.delete(a);
      }
    this._bindings.delete(root);
  }
  // Deallocate every action still using this clip - call stop() on them
  // first, same as three asks for.
  uncacheClip(clip) {
    for (const a of this.actions)
      if (a.getClip() === clip) {
        a.stop();
        this.actions.delete(a);
      }
  }
  uncacheAction(clip, optionalRoot) {
    const a = this.existingAction(clip, optionalRoot);
    if (a) {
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
