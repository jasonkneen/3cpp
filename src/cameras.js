// Camera kinds beyond the two basic projections: a camera that renders a
// cube map of its surroundings, a stereo pair, and an array of sub-cameras
// each drawn into its own viewport.
import { Object3D, PerspectiveCamera, Matrix4 } from "./core.js";
import { WebGLCubeRenderTarget } from "./resources.js";

// Six 90-degree cameras facing the cube's axes, rendered into one cube
// render target by `update(renderer, scene)` — plain orchestration over the
// renderer's own setRenderTarget/render, no engine hook needed.
export class CubeCamera extends Object3D {
  type = "CubeCamera";
  constructor(
    near = 0.1,
    far = 10,
    renderTarget = new WebGLCubeRenderTarget(256),
  ) {
    super();
    this.renderTarget = renderTarget;
    const makeFace = (up, lookAt) => {
      const camera = new PerspectiveCamera(90, 1, near, far);
      camera.up.set(...up);
      camera.lookAt(...lookAt);
      this.add(camera);
      return camera;
    };
    this.cameras = [
      makeFace([0, -1, 0], [1, 0, 0]),
      makeFace([0, -1, 0], [-1, 0, 0]),
      makeFace([0, 0, 1], [0, 1, 0]),
      makeFace([0, 0, -1], [0, -1, 0]),
      makeFace([0, -1, 0], [0, 0, 1]),
      makeFace([0, -1, 0], [0, 0, -1]),
    ];
  }
  update(renderer, scene) {
    if (!this.parent) this.updateMatrixWorld();
    const { renderTarget, cameras } = this,
      previous = renderer.getRenderTarget(),
      previousFace = renderer.getActiveCubeFace();
    for (let face = 0; face < 6; face++) {
      renderer.setRenderTarget(renderTarget, face);
      renderer.render(scene, cameras[face]);
    }
    renderer.setRenderTarget(previous, previousFace);
  }
}

// A left/right PerspectiveCamera pair, updated from one shared camera: the
// field VR/anaglyph rendering reads to draw each eye.
export class StereoCamera {
  type = "StereoCamera";
  aspect = 1;
  eyeSep = 0.064;
  cameraL = new PerspectiveCamera();
  cameraR = new PerspectiveCamera();
  constructor() {
    this.cameraL.layers.enable(1);
    this.cameraL.matrixAutoUpdate = false;
    this.cameraR.layers.enable(2);
    this.cameraR.matrixAutoUpdate = false;
    this._cache = {};
  }
  update(camera) {
    const cache = this._cache;
    const changed =
      cache.focus !== camera.focus ||
      cache.fov !== camera.fov ||
      cache.aspect !== camera.aspect * this.aspect ||
      cache.near !== camera.near ||
      cache.far !== camera.far ||
      cache.zoom !== camera.zoom ||
      cache.eyeSep !== this.eyeSep;
    if (changed) {
      Object.assign(cache, {
        focus: camera.focus,
        fov: camera.fov,
        aspect: camera.aspect * this.aspect,
        near: camera.near,
        far: camera.far,
        zoom: camera.zoom,
        eyeSep: this.eyeSep,
      });
      const projectionMatrix = camera.projectionMatrix.clone(),
        eyeSepHalf = this.eyeSep / 2,
        eyeSepOnProjection = (eyeSepHalf * camera.near) / camera.focus,
        ymax =
          (camera.near * Math.tan((Math.PI / 180) * camera.fov * 0.5)) /
          camera.zoom;
      let xmin, xmax;
      const m = this.cameraL.projectionMatrix.elements;
      for (let i = 0; i < 16; i++) m[i] = projectionMatrix.elements[i];
      xmin = -ymax * cache.aspect + eyeSepOnProjection;
      xmax = ymax * cache.aspect + eyeSepOnProjection;
      m[0] = (2 * camera.near) / (xmax - xmin);
      m[8] = (xmax + xmin) / (xmax - xmin);
      const mR = this.cameraR.projectionMatrix.elements;
      for (let i = 0; i < 16; i++) mR[i] = projectionMatrix.elements[i];
      xmin = -ymax * cache.aspect - eyeSepOnProjection;
      xmax = ymax * cache.aspect - eyeSepOnProjection;
      mR[0] = (2 * camera.near) / (xmax - xmin);
      mR[8] = (xmax + xmin) / (xmax - xmin);
    }
    const half = this.eyeSep / 2;
    this.cameraL.matrixWorld
      .copy(camera.matrixWorld)
      .multiply(new Matrix4().makeTranslation(-half, 0, 0));
    this.cameraR.matrixWorld
      .copy(camera.matrixWorld)
      .multiply(new Matrix4().makeTranslation(half, 0, 0));
    this.cameraL.matrixWorldInverse.copy(this.cameraL.matrixWorld).invert();
    this.cameraR.matrixWorldInverse.copy(this.cameraR.matrixWorld).invert();
  }
}

// Several cameras drawn as one, each into its own `.viewport` rect. The
// shape three.js's VR/multi-view code expects; wiring an actual multi-pass
// draw into the renderer is a `frame` change this doesn't make — see the
// report.
export class ArrayCamera extends PerspectiveCamera {
  isArrayCamera = true;
  cameras = [];
  constructor(cameras = []) {
    super();
    this.cameras = cameras;
  }
}
