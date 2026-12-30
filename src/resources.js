import packing from "./shaders/packing.glsl";
import { Vector4 } from "./spatial.js";
import {
  Events,
  DataTexture,
  Texture,
  Vector3,
  Material,
  Object3D,
  PerspectiveCamera,
  UnsignedByteType,
  RGBAFormat,
} from "./core.js";
import {
  BasicDepthPacking,
  RGBADepthPacking,
  RGBDepthPacking,
  RGDepthPacking,
  EquirectangularReflectionMapping,
  HalfFloatType,
  UnsignedIntType,
} from "./constants.js";
import { native } from "./native.js";
import { radianceFromCube } from "./environment.js";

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
  type = "ShaderMaterial";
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
// Shadow targets consume hardware depth. The color output also supports
// applications that render a packed depth pass into an ordinary texture.
export class MeshDepthMaterial extends ShaderMaterial {
  type = "MeshDepthMaterial";
  isMeshDepthMaterial = true;
  constructor({ depthPacking = BasicDepthPacking, ...opts } = {}) {
    super({
      map: null,
      ...opts,
      vertexShader: `varying vec2 depthUV;
void main(){
 depthUV=uv;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`,
      fragmentShader: packing + `
varying vec2 depthUV;
void main(){
 if(texture(baseMap,depthUV).a<options.x) discard;
 float z=gl_FragCoord.z;
 #if DEPTH_PACKING == ${RGBADepthPacking}
 gl_FragColor=packDepthToRGBA(z);
 #elif DEPTH_PACKING == ${RGBDepthPacking}
 gl_FragColor=vec4(packDepthToRGB(z),1.);
 #elif DEPTH_PACKING == ${RGDepthPacking}
 gl_FragColor=vec4(packDepthToRG(z),0.,1.);
 #else
 gl_FragColor=vec4(vec3(1.-z),materialColor.a);
 #endif
}`,
    });
    this.depthPacking = depthPacking;
  }
  get depthPacking() {
    return this.defines.DEPTH_PACKING;
  }
  set depthPacking(value) {
    this.defines = { ...this.defines, DEPTH_PACKING: value };
    this.needsUpdate = true;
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
// Captures a scene's six faces into a WebGLCubeRenderTarget, the way
// PMREMGenerator.fromScene feeds PMREMGenerator.fromCubemap's GPU filter
// (filterProbe, already in C++) instead of the coarse CPU raycast fallback.
export class CubeCamera extends Object3D {
  type = "CubeCamera";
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
export class PMREMGenerator {
  constructor(renderer) {
    this.renderer = renderer;
  }
  compileCubemapShader() {
    this.renderer.backend.compileProbe();
  }
  // Builds (or returns the cached) filtered atlas for a captured cube
  // texture, the same one radianceFromCube() builds for a live
  // scene.environment/envMap that is a plain CubeTexture - one reflection
  // path for both, as three has. The result is cached per texture+version
  // (see src/environment.js buildAtlas), so calling this again with the
  // same source, even via a different `target` (kept as a parameter only
  // for call-site compatibility; there is no longer a cube-shaped
  // destination to fill), returns the same entry, not a rebuilt one.
  fromCubemap(texture) {
    if (!texture?.isCubeTexture || !texture.isRenderTargetTexture)
      throw Error("Expected a captured cube map");
    return radianceFromCube(this.renderer, texture);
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
  // Captures the scene with a CubeCamera, then reuses fromCubemap's GPU
  // filter (the atlas path, radianceFromCube) instead of the single-
  // ray-per-texel CPU estimate this replaced - the quality RoomEnvironment
  // needs as a real light probe. `sigma` (background blur, in radians) is
  // applied to the captured mip 0 before the roughness filter runs, same
  // as three's PMREMGenerator - see cpp/environment.hpp radianceBuild's
  // `blur` parameter. This is NOT yet a port of three's actual Gaussian
  // _halfBlur: it reuses the per-level GGX filter directly, which measured
  // worse at low roughness than doing nothing scale-matched (tried
  // sqrt(sigma) to counter the filter's own alpha=level.x^2, made the
  // RoomEnvironment low-roughness error worse, not better - reverted).
  // Left as sigma itself pending an actual port; see the message to main.
  fromScene(
    scene,
    sigma = 0,
    near = 0.1,
    far = 100,
    { position = new Vector3(), size = 256 } = {},
  ) {
    const capture = new WebGLCubeRenderTarget(size, {
        type: HalfFloatType,
        depthBuffer: true,
      }),
      camera = new CubeCamera(near, far, capture);
    camera.position.copy(position);
    camera.update(this.renderer, scene);
    const result = radianceFromCube(this.renderer, capture.texture, sigma);
    capture.dispose();
    return result;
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
