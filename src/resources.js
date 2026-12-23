import { Vector4 } from "./spatial.js";
import {
  Events,
  DataTexture,
  Texture,
  Vector3,
  Material,
  Color,
  UnsignedByteType,
  RGBAFormat,
} from "./core.js";
import { Raycaster } from "./spatial.js";
import {
  EquirectangularReflectionMapping,
  UnsignedIntType,
} from "./constants.js";
import { native } from "./native.js";

export class DepthTexture extends Texture {
  isDepthTexture = true;
  constructor(width, height, type = UnsignedIntType) {
    super({ width, height });
    this.type = type;
    this.format = 1026;
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
export class WebGLRenderTarget extends Events {
  isRenderTarget = true;
  isWebGLRenderTarget = true;
  constructor(width = 1, height = 1, options = {}) {
    super();
    this.width = width;
    this.height = height;
    this.depth = 1;
    this.texture = Object.assign(new Texture({ width, height }), {
      isRenderTargetTexture: true,
      flipY: false,
      type: options.type ?? UnsignedByteType,
      format: options.format ?? RGBAFormat,
      colorSpace: options.colorSpace ?? "",
      generateMipmaps: options.generateMipmaps ?? false,
    });
    this.viewport = new Vector4(0, 0, width, height);
    this.scissor = this.viewport.clone();
    this.scissorTest = false;
    this.textures = [this.texture];
    this.depthTexture = options.depthTexture ?? null;
    this.depthBuffer = options.depthBuffer ?? true;
    this.stencilBuffer = options.stencilBuffer ?? false;
    this.samples = options.samples ?? 0;
  }
  clone() {
    const t = new WebGLRenderTarget(this.width, this.height, {
      ...this.texture,
      depthBuffer: this.depthBuffer,
      stencilBuffer: this.stencilBuffer,
      samples: this.samples,
      depthTexture: this.depthTexture?.clone(),
    });
    t.viewport.copy(this.viewport);
    t.scissor.copy(this.scissor);
    t.scissorTest = this.scissorTest;
    return t;
  }
  setSize(width, height, depth = 1) {
    if (this.width === width && this.height === height && this.depth === depth)
      return;
    this.viewport.set(0, 0, width, height);
    this.scissor.copy(this.viewport);
    Object.assign(this, { width, height, depth });
    for (const t of [...this.textures, this.depthTexture])
      if (t) Object.assign(t.image, { width, height, depth });
    this.dispose();
  }
}
export class ShaderMaterial extends Material {
  isShaderMaterial = true;
  constructor(opts = {}) {
    super({
      uniforms: {},
      defines: {},
      vertexShader:
        "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: "void main(){gl_FragColor=vec4(1.);}",
      ...opts,
    });
  }
  clone() {
    const m = super.clone();
    m.defines = { ...this.defines };
    m.uniforms = Object.fromEntries(
      Object.entries(this.uniforms).map(([k, u]) => [
        k,
        { ...u, value: u.value?.clone?.() ?? u.value },
      ]),
    );
    return m;
  }
}
export const ShaderLib = {
  backgroundCube: {
    vertexShader:
      "varying vec3 skyDir; void main(){skyDir=position; gl_Position=(projectionMatrix*modelViewMatrix*vec4(position,1.)).xyww;}",
    fragmentShader: `varying vec3 skyDir;
 uniform float backgroundIntensity;
 void main(){
 vec3 d=normalize(skyDir);
 vec2 st=vec2(atan(d.z,d.x)*.159154943+.5,asin(clamp(d.y,-1.,1.))*.318309886+.5);
 gl_FragColor=vec4(texture(baseMap,st).rgb*backgroundIntensity,1.);}`,
  },
};

// CPU fallback for small static probes. Each level integrates an increasingly
// broad cone of GGX-distributed reflections around the equirectangular texel.
const direction = (x, y, w, h) => {
  const a = 2 * Math.PI * ((x + 0.5) / w - 0.5),
    b = Math.PI * ((y + 0.5) / h - 0.5);
  return new Vector3(
    Math.cos(a) * Math.cos(b),
    Math.sin(b),
    Math.sin(a) * Math.cos(b),
  );
};
function targetFromLevels(levels) {
  const first = levels[0],
    target = new WebGLRenderTarget(first.width, first.height);
  target.texture = new DataTexture(first.data, first.width, first.height);
  target.textures = [target.texture];
  target.texture.mapping = EquirectangularReflectionMapping;
  target.texture.mipmaps = levels;
  target.texture.needsUpdate = true;
  return target;
}
function prefilter(w, h, sample) {
  const levels = [];
  while (true) {
    const data = new Uint8Array(w * h * 4),
      roughness = Math.min(1, levels.length / 5),
      count = roughness ? 24 : 1;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const axis = direction(i, j, w, h),
          u = new Vector3(0, 1, 0).cross(axis).normalize(),
          v = axis.clone().cross(u);
        const sum = new Color(0);
        let weight = 0;
        for (let k = 0; k < count; k++) {
          const z = (k + 0.5) / count,
            cos = (2 * (1 - z)) / (1 - z + roughness ** 4 * z) - 1;
          if (cos <= 0) continue;
          const s = Math.sqrt(Math.max(0, 1 - cos * cos)),
            a = k * 2.39996323;
          const d = axis
            .clone()
            .multiplyScalar(cos)
            .addScaledVector(u, s * Math.cos(a))
            .addScaledVector(v, s * Math.sin(a));
          sum.add(sample(d).clone().multiplyScalar(cos));
          weight += cos;
        }
        const rgb = sum
          .multiplyScalar(1 / weight)
          .toArray()
          .map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
        data.set([...rgb, 255], 4 * (j * w + i));
      }
    levels.push({ data, width: w, height: h });
    if (w === 1 && h === 1) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  return targetFromLevels(levels);
}
// Enough triples (offset, width, height) for the 8-level chain a 128x64 top
// level produces, plus the trailing total-byte-count entry prefilterPlan writes.
const PLAN_SIZE = 30;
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
export class PMREMGenerator {
  constructor(renderer) {
    this.renderer = renderer;
  }
  compileCubemapShader() {
    this.renderer.backend.compileProbe();
  }
  fromCubemap(texture, target) {
    if (!texture?.isCubeTexture || !texture.isRenderTargetTexture)
      throw Error("Expected a captured cube map");
    const size = texture.image[0].width,
      r = this.renderer;
    target ??= new WebGLCubeRenderTarget(size, {
      type: texture.type,
      depthBuffer: false,
    });
    if (
      !target.isWebGLCubeRenderTarget ||
      target.texture === texture ||
      target.width !== size
    )
      throw Error("Incompatible reflection target");
    const previous = r.getRenderTarget(),
      face = r.getActiveCubeFace();
    const levels = Math.floor(Math.log2(size));
    const src = r._map(texture);
    try {
      r.setRenderTarget(target);
      r.setRenderTarget(null);
      r.backend.filterProbe(src, r._map(target.texture), size, levels);
      target.texture.probeLevels = levels;
      return target;
    } finally {
      r.setRenderTarget(previous, face);
    }
  }
  // Convolved in C++ (cpp/environment.hpp prefilterEquirect): a direction
  // looks one texel up in the source with no filtering, same as the loop
  // this replaced, then the GGX cone integration below.
  fromEquirectangular(texture) {
    const { data, width: w, height: h } = texture.image;
    if (!data || data.length !== 4 * w * h)
      throw Error("Expected RGBA environment pixels");
    const isFloat = data instanceof Float32Array,
      srgb = texture.colorSpace === "srgb",
      sizes = new Int32Array(PLAN_SIZE),
      count = native.run("prefilterPlan", [w, h, sizes], 1),
      out = new Uint8Array(sizes[3 * count]);
    native.run("prefilterEquirect", [data, w, h, isFloat, srgb, out], 1);
    const levels = [];
    for (let i = 0; i < count; i++) {
      const [offset, lw, lh] = sizes.slice(3 * i, 3 * i + 3);
      levels.push({
        data: out.subarray(offset, offset + lw * lh * 4),
        width: lw,
        height: lh,
      });
    }
    return targetFromLevels(levels);
  }
  fromScene(
    scene,
    sigma = 0,
    near = 0.1,
    far = 100,
    { position = new Vector3(), size = 16 } = {},
  ) {
    scene.updateMatrixWorld();
    const ray = new Raycaster(position.clone(), new Vector3(), near, far),
      objects = [];
    scene.traverseVisible((o) => {
      if (o.isMesh) objects.push(o);
    });
    const background = scene.background?.isColor
      ? scene.background
      : new Color(0);
    const target = prefilter(2 * size, size, (d) => {
      ray.ray.direction.copy(d);
      const m = ray.intersectObjects(objects, false)[0]?.object.material;
      return m?.color
        ? m.color
            .clone()
            .add(m.emissive.clone().multiplyScalar(m.emissiveIntensity))
        : background;
    });
    if (sigma > 0) {
      const level =
        target.texture.mipmaps[
          Math.min(target.texture.mipmaps.length - 1, Math.round(sigma * 5))
        ];
      target.texture.image = level;
      target.setSize(level.width, level.height);
    }
    return target;
  }
  dispose() {
    this.renderer = null;
  }
}

export class Data3DTexture extends Texture {
  isData3DTexture = true;
  constructor(data = null, width = 1, height = 1, depth = 1) {
    super({ data, width, height, depth });
    this.flipY = false;
    this.generateMipmaps = false;
    this.unpackAlignment = 1;
    this.wrapR = this.wrapS;
    this.minFilter = this.magFilter = 1003;
  }
}

// Three names the renderer-neutral target class without the WebGL prefix.
export { WebGLRenderTarget as RenderTarget };
