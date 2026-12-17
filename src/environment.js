import {
  BackSide,
  BoxGeometry,
  InstancedMesh,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PointLight,
  Scene,
} from "./core.js";
import { WebGLRenderTarget } from "./resources.js";

// Room dimensions and light placements from the Space reference environment.
// See THREE-LICENSE for the upstream scene data license.
export class RoomEnvironment extends Scene {
  constructor() {
    super();
    this.name = "RoomEnvironment";
    this.position.y = -3.5;
    const box = new BoxGeometry().deleteAttribute("uv");
    const lamp = new PointLight(0xffffff, 900, 28, 2);
    lamp.position.set(0.418, 16.199, 0.3);
    const shell = new Mesh(box, new MeshStandardMaterial({ side: BackSide }));
    shell.position.set(-0.757, 13.219, 0.717);
    shell.scale.set(31.713, 28.305, 28.591);
    const blocks = new InstancedMesh(box, new MeshStandardMaterial(), 6);
    const pose = new Object3D();
    [
      [-10.906, 2.009, 1.846, -0.195, 2.328, 7.905, 4.651],
      [-5.607, -0.754, -0.758, 0.994, 1.97, 1.534, 3.955],
      [6.167, 0.857, 7.803, 0.561, 3.927, 6.285, 3.687],
      [-2.017, 0.018, 6.124, 0.333, 2.002, 4.566, 2.064],
      [2.291, -0.756, -2.621, -0.286, 1.546, 1.552, 1.496],
      [-2.193, -0.369, -5.547, 0.516, 3.875, 3.487, 2.986],
    ].forEach(([x, y, z, angle, w, h, d], i) => {
      pose.position.set(x, y, z);
      pose.scale.set(w, h, d);
      pose.rotation.y = angle;
      pose.updateMatrix();
      blocks.setMatrixAt(i, pose.matrix);
    });
    this.add(lamp, shell, blocks);
    for (const [intensity, x, y, z, w, h, d] of [
      [50, -16.116, 14.37, 8.208, 0.1, 2.428, 2.739],
      [50, -16.109, 18.021, -8.207, 0.1, 2.425, 2.751],
      [17, 14.904, 12.198, -1.832, 0.15, 4.265, 6.331],
      [43, -0.462, 8.89, 14.52, 4.38, 5.441, 0.088],
      [20, 3.235, 11.486, -12.541, 2.5, 2, 0.1],
      [100, 0, 20, 0, 1, 0.1, 1],
    ]) {
      const panel = new Mesh(
        box,
        new MeshLambertMaterial({
          color: 0,
          emissive: 0xffffff,
          emissiveIntensity: intensity,
        }),
      );
      panel.position.set(x, y, z);
      panel.scale.set(w, h, d);
      this.add(panel);
    }
  }
  dispose() {
    const owned = new Set();
    for (const child of this.children)
      if (child.isMesh) {
        owned.add(child.geometry);
        owned.add(child.material);
      }
    for (const resource of owned) resource.dispose();
  }
}
export class WebGLCubeRenderTarget extends WebGLRenderTarget {
  isWebGLCubeRenderTarget = true;
  constructor(size = 1, options = {}) {
    super(size, size, options);
    Object.assign(this.texture, {
      isCubeTexture: true,
      mapping: 301,
      image: Array.from({ length: 6 }, () => ({ width: size, height: size })),
    });
  }
  setSize(size) {
    super.setSize(size, size);
    for (const face of this.texture.image)
      Object.assign(face, { width: size, height: size });
  }
}
export class CubeCamera extends Object3D {
  constructor(near, far, target) {
    super();
    this.renderTarget = target;
    const q = Math.PI / 2;
    for (const [x, y] of [
      [0, -q],
      [0, q],
      [q, 0],
      [-q, 0],
      [0, Math.PI],
      [0, 0],
    ]) {
      const camera = new PerspectiveCamera(-90, 1, near, far);
      camera.layers = this.layers;
      camera.rotation.set(x, y, 0);
      this.add(camera);
    }
  }
  update(renderer, scene) {
    const previous = renderer.getRenderTarget(),
      face = renderer.getActiveCubeFace();
    try {
      this.updateWorldMatrix(true, true);
      for (let i = 0; i < 6; i++) {
        renderer.setRenderTarget(this.renderTarget, i);
        renderer.render(scene, this.children[i]);
      }
      if (this.renderTarget.texture.generateMipmaps)
        renderer.generateCubeMipmaps(this.renderTarget);
      this.renderTarget.texture.needsPMREMUpdate = true;
    } finally {
      renderer.setRenderTarget(previous, face);
    }
  }
}
