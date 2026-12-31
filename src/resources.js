import packing from "./shaders/packing.glsl";
import { WebGLRenderTarget } from "./render-target.js";
export { DepthTexture, WebGLRenderTarget } from "./render-target.js";
import {
  DataTexture,
  Texture,
  Vector3,
  Material,
  Object3D,
  PerspectiveCamera,
  Scene,
} from "./core.js";
import {
  BasicDepthPacking,
  RGBADepthPacking,
  RGBDepthPacking,
  RGDepthPacking,
  EquirectangularReflectionMapping,
  HalfFloatType,
} from "./constants.js";
import { native } from "./native.js";
import { radianceFromCube } from "./environment.js";

export class ShaderMaterial extends Material {
  type = "ShaderMaterial";
  isShaderMaterial = true;
  constructor(opts = {}) {
    super({
      uniforms: {},
      uniformsGroups: [],
      clipping: false,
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
export class RawShaderMaterial extends ShaderMaterial {
  type = "RawShaderMaterial";
  isRawShaderMaterial = true;
}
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
export class MeshDistanceMaterial extends ShaderMaterial {
  type = "MeshDistanceMaterial";
  isMeshDistanceMaterial = true;
  constructor({ referencePosition = new Vector3(), nearDistance = 1, farDistance = 1000, ...opts } = {}) {
    super({
      map: null,
      ...opts,
      uniforms: {
        referencePosition: { value: referencePosition },
        nearDistance: { value: nearDistance },
        farDistance: { value: farDistance },
      },
      vertexShader: `varying vec2 depthUV;
varying vec3 distanceWorld;
void main(){
 depthUV=uv;
 distanceWorld=(modelMatrix*vec4(position,1.)).xyz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`,
      fragmentShader: packing + `
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec2 depthUV;
varying vec3 distanceWorld;
void main(){
 if(texture(baseMap,depthUV).a<options.x)discard;
 float d=distance(distanceWorld,referencePosition);
 gl_FragColor=packDepthToRGBA(clamp((d-nearDistance)/max(farDistance-nearDistance,1.e-6),0.,1.));
}`,
    });
  }
  get referencePosition() { return this.uniforms.referencePosition.value; }
  set referencePosition(v) { this.uniforms.referencePosition.value = v; }
  get nearDistance() { return this.uniforms.nearDistance.value; }
  set nearDistance(v) { this.uniforms.nearDistance.value = v; }
  get farDistance() { return this.uniforms.farDistance.value; }
  set farDistance(v) { this.uniforms.farDistance.value = v; }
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
  clear(renderer, color = true, depth = true, stencil = true) {
    const old = renderer.getRenderTarget(), face = renderer.getActiveCubeFace();
    try {
      for (let i = 0; i < 6; ++i) {
        renderer.setRenderTarget(this,i);
        renderer.clear(color,depth,stencil);
      }
    } finally {
      renderer.setRenderTarget(old,face);
    }
  }
  fromEquirectangularTexture(renderer, texture) {
    const scene = new Scene();
    scene.background = texture;
    const changed = this.texture.type !== texture.type;
    this.texture.type = texture.type;
    this.texture.colorSpace = texture.colorSpace;
    this.texture.minFilter = texture.minFilter;
    this.texture.magFilter = texture.magFilter;
    if (changed) this.dispose();
    new CubeCamera(.1,10,this).update(renderer,scene);
    return this;
  }
  setSize(size) {
    super.setSize(size, size);
    for (const face of this.texture.image)
      Object.assign(face, { width: size, height: size });
  }
}
export class CubeRenderTarget extends WebGLCubeRenderTarget {
  isCubeRenderTarget = true;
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

export class DataArrayTexture extends Texture {
  isDataArrayTexture = true;
  layerUpdates = new Set();
  constructor(data = null, width = 1, height = 1, depth = 1) {
    super({data, width, height, depth});
    this.flipY = false;
    this.generateMipmaps = false;
    this.unpackAlignment = 1;
    this.wrapR = this.wrapS;
    this.minFilter = this.magFilter = 1003;
  }
  copy(source) {
    super.copy(source);
    this.layerUpdates = new Set(source.layerUpdates);
    return this;
  }
  addLayerUpdate(layer) {
    if (!Number.isInteger(layer) || layer < 0 || layer >= this.image.depth)
      throw RangeError("Invalid array texture layer " + layer);
    this.layerUpdates.add(layer);
  }
  clearLayerUpdates() { this.layerUpdates.clear(); }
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
