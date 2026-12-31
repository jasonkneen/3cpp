import { DirectionalLight, Group, Matrix4, Vector2, Vector3 } from "./core.js";
import { Box3 } from "./spatial.js";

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
      Object.assign(light.shadow.camera, { near: lightNear, far: lightFar });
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
      const vertices = { near: at(i ? breaks[i - 1] * far : near), far: at(b * far) };
      // As in Three: as wide as the slice's longest diagonal, however it is
      // turned, and with a fade a margin more. Texels, and the biases that
      // applications derive from their size, come out the same.
      const corner = vertices.far[0], from = v => corner.distanceTo(v);
      let width = Math.max(from(vertices.far[3]), from(vertices.near[3]));
      if (this.fade) {
        const range = Math.max(camera.far, this.maxFar) - near;
        width += .25 * (corner.z / range) ** 2 * range;
      }
      const r = width / 2;
      const eye = this.lights[i].shadow.camera;
      Object.assign(eye, { left: -r, right: r, bottom: -r, top: r });
      eye.updateProjectionMatrix();
      return { vertices };
    });
    this.updateUniforms();
  }

  update() {
    const d = this.lightDirection;
    const turn = new Matrix4().lookAt(new Vector3(), d, new Vector3(0, 1, 0));
    this.camera.updateWorldMatrix(true, false);
    this.parent.updateWorldMatrix(true, false);
    const inverse = this.parent.matrixWorld.clone().invert();
    const view = turn.clone().invert().multiply(this.camera.matrixWorld);
    this.lights.forEach((light, i) => {
      const { near, far } = this.frustums[i].vertices, box = new Box3(), at = new Vector3();
      for (const v of near.concat(far)) box.expandByPoint(at.copy(v).applyMatrix4(view));
      box.getCenter(at);
      // Whole texels keep a still world point on the same one as the camera
      // moves.
      const { left, right } = light.shadow.camera, step = (right - left) / this.shadowMapSize;
      at.x = Math.floor(at.x / step) * step;
      at.y = Math.floor(at.y / step) * step;
      at.z = box.max.z + this.lightMargin;
      at.applyMatrix4(turn);
      light.target.position.copy(at).add(d).applyMatrix4(inverse);
      light.position.copy(at).applyMatrix4(inverse);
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
      // Two cascades mix over a band around their border, and the last one
      // fades out over its own. Three's node version ends that band at the
      // far distance, and measures depth from the near plane.
      const end = this.breaks[i], band = this.fade ? .25 * end ** 2 : 0;
      const inside = this.graph && i === this.cascades - 1;
      const { near } = this.camera, range = this.far - near;
      uniforms["cascadeMatrix" + i] = { value: shadow._clipMatrix.clone().multiply(camera.matrixWorld) };
      uniforms["cascadeRange" + i] = { value: [
        (end + (inside ? 0 : band / 2)) * range + (this.graph ? near : 0), band * range,
        shadow.bias, shadow.normalBias,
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
      this.group.graph = true;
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
      const {near,far} = shadow.camera, eye = slice.shadow.camera;
      if (eye.near !== near || eye.far !== far) {
        Object.assign(eye,{near,far});
        eye.updateProjectionMatrix();
      }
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
