import { DirectionalLight, Group, Vector2, Vector3 } from "./core.js";

import { Node } from "./tsl.js";

// All slices share one emitter. The renderer draws them to separate atlas
// tiles and chooses a slice by view depth in the receiving fragment.
export class CSM {
  constructor(options = {}) {
    const {
      camera, parent, cascades = 3, maxFar = 100000,
      shadowMapSize = 2048, mode = "practical",
      lightDirection = new Vector3(1, -1, 1),
      lightIntensity = 3, lightNear = 1, lightFar = 2000,
      lightMargin = 200, shadowBias = -0.000003,
      customSplitsCallback, fade = false,
    } = options;
    if (!camera || !parent || !Number.isInteger(cascades) || cascades < 1)
      throw new TypeError("CSM needs a camera, a parent and a positive cascade count");
    Object.assign(this, { camera, parent, cascades, maxFar, shadowMapSize, mode,
      lightDirection, lightIntensity, lightNear, lightFar, lightMargin,
      shadowBias, customSplitsCallback, fade });
    this.breaks = [];
    this.frustums = [];
    this.lights = [];
    this.shaders = new Map();
    for (let i = 0; i < cascades; i++) {
      const light = new DirectionalLight(0xffffff, lightIntensity);
      light.castShadow = true;
      light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      light.shadow.bias = shadowBias;
      light.cascadeGroup = this;
      parent.add(light, light.target);
      this.lights.push(light);
    }
    this.updateFrustums();
    this.update();
  }

  _getExtendedBreaks(out) {
    out.length = this.cascades;
    this.breaks.forEach((end, i) => {
      (out[i] ??= new Vector2()).set(this.breaks[i - 1] ?? 0, end);
    });
    return out;
  }

  updateFrustums() {
    const { camera, cascades, breaks, mode } = this;
    const near = camera.near, far = Math.min(camera.far, this.maxFar);
    if (!(far > near)) throw new RangeError("Invalid shadow distance");
    breaks.length = 0;
    if (mode === "custom") this.customSplitsCallback(cascades, near, far, breaks);
    else {
      for (let i = 1; i <= cascades; i++) {
        const t = i / cascades;
        const linear = near + (far - near) * t;
        const log = near > 0 ? near * (far / near) ** t : linear;
        const end = mode === "uniform" ? linear : mode === "logarithmic" ? log : (linear + log) * 0.5;
        breaks.push(i === cascades ? 1 : end / far);
      }
    }
    if (breaks.length !== cascades || breaks.at(-1) !== 1 ||
        breaks.some((b, i) => !(b > (breaks[i - 1] ?? near / far))))
      throw new RangeError("CSM split fractions must increase to 1");
    this.far = far;
    const at = (depth) => {
      const points = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        const v = new Vector3(x, y, -1).applyMatrix4(camera.projectionMatrixInverse);
        if (camera.isPerspectiveCamera) v.multiplyScalar(-depth / v.z);
        else v.z = -depth;
        points.push(v);
      }
      return points;
    };
    this.frustums = breaks.map((b, i) => {
      const start = i ? breaks[i - 1] * far : near;
      const end = b * far;
      const overlap = this.fade && i ? 0.08 * (start - (i > 1 ? breaks[i - 2] * far : near)) : 0;
      const vertices = { near: at(start - overlap), far: at(end) };
      const corners = vertices.near.concat(vertices.far);
      const center = new Vector3();
      for (const v of corners) center.add(v);
      center.multiplyScalar(1 / corners.length);
      const radius = Math.max(...corners.map(v => center.distanceTo(v)));
      const r = Math.ceil((radius + radius / Math.max(1, this.shadowMapSize - 1)) * 16) / 16;
      const eye = this.lights[i].shadow.camera;
      Object.assign(eye, { left: -r, right: r, bottom: -r, top: r,
        near: this.lightNear, far: Math.max(this.lightFar + this.lightMargin, 2 * r + this.lightMargin + this.lightNear) });
      eye.updateProjectionMatrix();
      return { vertices, center, radius: r, start, end };
    });
    this.updateUniforms();
  }

  update() {
    const d = this.lightDirection.clone().normalize();
    const up = Math.abs(d.y) > .99 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
    const right = new Vector3().crossVectors(d, up).normalize();
    up.crossVectors(right, d);
    this.camera.updateWorldMatrix(true, false);
    this.parent.updateWorldMatrix(true, false);
    const inverse = this.parent.matrixWorld.clone().invert();
    this.lights.forEach((light, i) => {
      const { center, radius } = this.frustums[i];
      const target = center.clone().applyMatrix4(this.camera.matrixWorld);
      const step = 2 * radius / this.shadowMapSize;
      // Quantise the two in-plane coordinates to keep a stationary world
      // point on the same shadow texel as the camera moves.
      for (const axis of [right, up]) {
        const t = target.dot(axis);
        target.addScaledVector(axis, Math.round(t / step) * step - t);
      }
      light.shadow.camera.up.copy(up);
      light.target.position.copy(target).applyMatrix4(inverse);
      light.position.copy(target).addScaledVector(d,
        -(radius + this.lightMargin + this.lightNear)).applyMatrix4(inverse);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    });
  }

  setupMaterial(material) {
    if (this.shaders.has(material)) return;
    const original = material.onBeforeCompile;
    const record = { original, uniforms: {} };
    this.shaders.set(material, record);
    this.updateUniforms();
    record.hook = function (shader, renderer) {
      Object.assign(shader.uniforms, record.uniforms);
      original?.call(this, shader, renderer);
    };
    material.onBeforeCompile = record.hook;
    material.needsUpdate = true;
  }

  updateUniforms() {
    for (const { uniforms } of this.shaders.values()) {
      this._getExtendedBreaks((uniforms.CSM_cascades ??= { value: [] }).value);
      (uniforms.cameraNear ??= {}).value = this.camera.near;
      (uniforms.shadowFar ??= {}).value = this.far;
    }
  }
  uniformsFor(camera) {
    const uniforms = {};
    this.lights.forEach(({ shadow }, i) => {
      const { start, end } = this.frustums[i];
      uniforms["cascadeMatrix" + i] = { value: shadow._clipMatrix.clone().multiply(camera.matrixWorld) };
      uniforms["cascadeRange" + i] = { value: [
        end, this.fade ? .08 * (end - start) : 0, shadow.bias, shadow.normalBias,
      ] };
    });
    return { count: this.cascades, uniforms };
  }
  remove() {
    for (const light of this.lights) {
      light.removeFromParent();
      light.target.removeFromParent();
    }
  }
  dispose() {
    for (const [material, { hook, original }] of this.shaders) {
      if (material.onBeforeCompile === hook) material.onBeforeCompile = original;
      material.needsUpdate = true;
    }
    this.shaders.clear();
    this.atlas?.dispose();
    this.atlas = null;
    for (const light of this.lights) light.shadow.map = null;
  }
}

// CSMShadowNode controls one existing directional light. Projection cameras
// live in a separate group so they never contribute extra scene lighting.
export class CSMShadowNode extends Node {
  isCSMShadowNode = true;
  constructor(light, options = {}) {
    super("float");
    if (!light?.isDirectionalLight) throw TypeError("Cascades require a directional light");
    this.light = light;
    this.cascades = options.cascades ?? 3;
    this.mode = options.mode ?? "practical";
    this.maxFar = options.maxFar ?? 100000;
    this.lightMargin = options.lightMargin ?? 200;
    this.fade = options.fade ?? false;
    this.customSplitsCallback = options.customSplitsCallback;
    this.group = null;
  }
  prepare(camera) {
    const {light,mode,maxFar,lightMargin,fade,cascades,customSplitsCallback} = this;
    const {shadow} = light;
    const lightDirection = light.target.getWorldPosition(new Vector3())
      .sub(light.getWorldPosition(new Vector3())).normalize();
    const shadowMapSize = Math.min(shadow.mapSize.x, shadow.mapSize.y);
    const options = {camera,cascades,mode,maxFar,lightMargin,fade,shadowMapSize,
      lightDirection,lightNear:shadow.camera.near,lightFar:shadow.camera.far,
      shadowBias:shadow.bias,customSplitsCallback};
    if (!this.group || this.group.cascades !== cascades) {
      this.group?.dispose();
      this.group = new CSM({...options,parent:new Group()});
    } else {
      Object.assign(this.group,options);
      const projection = [camera.near,camera.far,...camera.projectionMatrix.elements,mode,
        maxFar,lightMargin,fade,shadowMapSize,options.lightNear,options.lightFar].join();
      if (this.projection !== projection || mode === "custom") {
        this.projection = projection;
        this.group.updateFrustums();
      }
      this.group.update();
    }
    for (const slice of this.group.lights) {
      for (const k of ["bias","normalBias","radius","intensity","autoUpdate","needsUpdate"])
        slice.shadow[k] = shadow[k];
      slice.shadow.mapSize.set(shadowMapSize,shadowMapSize);
    }
    return this.group;
  }
  updateBefore({camera}) { return this.prepare(camera); }
  updateFrustums() { this.projection = null; this.group?.updateFrustums(); }
  dispose() {
    this.group?.dispose();
    this.group = null;
    super.dispose();
  }
}
