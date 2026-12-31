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
