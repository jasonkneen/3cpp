import { Texture, Vector2, NearestFilter } from "./core.js";
import { HalfFloatType } from "./constants.js";
import { ShaderPass, RenderPass } from "./passes.js";
import { WebGLRenderTarget, ShaderMaterial } from "./resources.js";
import { Node, rtt, texture } from "./tsl.js";
import fxVertex from "./shaders/FXAAShader.vert";
import fxFragment from "./shaders/FXAAShader.frag";
import edgesVertex from "./shaders/SMAAEdgesShader.vert";
import edgesFragment from "./shaders/SMAAEdgesShader.frag";
import weightsVertex from "./shaders/SMAAWeightsShader.vert";
import weightsFragment from "./shaders/SMAAWeightsShader.frag";
import blendVertex from "./shaders/SMAABlendShader.vert";
import blendFragment from "./shaders/SMAABlendShader.frag";
import bokehVertex from "./shaders/BokehShader.vert";
import bokehFragment from "./shaders/BokehShader.frag";
import packing from "./shaders/packing.glsl";
import area from "./shaders/area.png";
import search from "./shaders/search.png";

const sampling = () => ({
  tDiffuse: { value: null },
  resolution: { value: new Vector2(1 / 1024, 1 / 512) },
});
// The graph and composer entry points share the same edge search.
const fxHelpers = {
  code:fxFragment.slice(fxFragment.indexOf("#define EDGE_STEP_COUNT"),
    fxFragment.lastIndexOf("void main()")),
};
export class FXAANode extends Node {
  constructor(input) {
    const t = input.isPassNode ? input.getTextureNode() :
      input.isTexture ? texture(input) : input.isTextureNode ? input : rtt(input);
    super("vec4", [], s => {
      if (s.vertex || s.compute) throw Error("FXAA requires a fragment shader");
      s.functions.add(fxHelpers);
      const sampler = s.sampler(t.referenceNode ?? t);
      return "ApplyFXAA(" + sampler + ",1.0/vec2(textureSize(" + sampler + ",0))," +
        s.build(t.uvNode) + ")";
    });
    this.textureNode = t;
    this.isFXAANode = true;
  }
}
export const fxaa = input => new FXAANode(input);

export const FXAAShader = {
  // Ported projects predate three/addons' own FXAAPass class and commonly
  // still write `new ShaderPass(FXAAShader)` directly: this marker lets
  // ShaderPass's own constructor in passes.js recognize that idiom too,
  // without passes.js needing to import this object by reference (it
  // already imports from passes.js, so that would be a cycle).
  isFXAAShader: true,
  uniforms: sampling(),
  vertexShader: fxVertex,
  fragmentShader: fxFragment,
};
// Matches three/addons' own FXAAPass: a plain ShaderPass with FXAAShader,
// overriding setSize to keep its resolution uniform current. isFXAAPass (a
// flag, not instanceof: effects.js already imports from passes.js, so
// passes.js's own recordFor can't import this class back without a cycle)
// lets passes.js's EffectComposer recognize it and hand it to the engine's
// own FXAA kind.
export class FXAAPass extends ShaderPass {
  isFXAAPass = true;
  constructor() {
    super(FXAAShader);
  }
  setSize(width, height) {
    this.uniforms.resolution.value.set(1 / width, 1 / height);
  }
}
function lookup(uri, nearest) {
  const image = new Image();
  const tex = new Texture();
  tex.flipY = false;
  tex.generateMipmaps = false;
  if (nearest) tex.magFilter = tex.minFilter = NearestFilter;
  image.src = uri;
  tex.ready = image.decode().then(() => {
    tex.image = image;
    tex.needsUpdate = true;
  });
  return tex;
}
export class SMAAPass {
  enabled = true;
  needsSwap = true;
  clear = false;
  renderToScreen = false;
  // Lets passes.js's recordFor hand this to the engine's own SMAA kind
  // instead of running its three internal ShaderPasses as JS, the same
  // marker pattern as FXAAPass's isFXAAPass.
  isSMAAPass = true;
  constructor(w = 1, h = 1) {
    const target = () =>
      new WebGLRenderTarget(w, h, { depthBuffer: false, type: HalfFloatType });
    this._edgesRT = target();
    this._weightsRT = target();
    this._areaTexture = lookup(area, false);
    this._searchTexture = lookup(search, true);
    this.edges = new ShaderPass({
      uniforms: sampling(),
      defines: { SMAA_THRESHOLD: "0.1" },
      vertexShader: edgesVertex,
      fragmentShader: edgesFragment,
    });
    this.weights = new ShaderPass({
      uniforms: sampling(),
      defines: {
        SMAA_MAX_SEARCH_STEPS: 8,
        SMAA_AREATEX_MAX_DISTANCE: 16,
        SMAA_AREATEX_PIXEL_SIZE: "(1.0/vec2(160.0,560.0))",
        SMAA_AREATEX_SUBTEX_SIZE: "(1.0/7.0)",
      },
      vertexShader: weightsVertex,
      fragmentShader: weightsFragment,
    });
    this._uniformsWeights = this.weights.uniforms;
    this._uniformsWeights.tArea = { value: this._areaTexture };
    this._uniformsWeights.tSearch = { value: this._searchTexture };
    this.blend = new ShaderPass({
      uniforms: sampling(),
      vertexShader: blendVertex,
      fragmentShader: blendFragment,
    });
    this.blend.uniforms.tColor = { value: null };
    this.setSize(w, h);
  }
  setSize(w, h) {
    for (const t of [this._edgesRT, this._weightsRT]) t.setSize(w, h);
    for (const p of [this.edges, this.weights, this.blend])
      p.uniforms.resolution.value.set(1 / w, 1 / h);
  }
  render(r, write, read) {
    this.edges.render(r, this._edgesRT, read);
    this.weights.render(r, this._weightsRT, this._edgesRT);
    this.blend.renderToScreen = this.renderToScreen;
    this.blend.uniforms.tColor.value = read.texture;
    this.blend.render(r, write, this._weightsRT);
  }
  dispose() {
    this._engineBackend?.dropSmaa(this._engineHandle);
    this._engineHandle = this._engineBackend = undefined;
    for (const obj of [
      this._edgesRT,
      this._weightsRT,
      this._areaTexture,
      this._searchTexture,
      this.edges,
      this.weights,
      this.blend,
    ])
      obj.dispose();
  }
  // Lazily creates, and resizes to match, the engine-side instance (its own
  // edges and blending-weights targets, matching UnrealBloomPass's _handle.
  // Unlike Bloom, which keeps its own resolution independent of the
  // composer's, SMAA always runs at the composer's own width/height (see
  // setSize), so this takes that size directly rather than reading it off
  // the pass itself.
  _handle(renderer, width, height) {
    const { backend } = renderer;
    if (this._engineBackend !== backend) {
      this._engineBackend?.dropSmaa(this._engineHandle);
      this._engineHandle = backend.createSmaa(width, height);
      this._engineBackend = backend;
      this._engineSize = [width, height];
    } else if (this._engineSize[0] !== width || this._engineSize[1] !== height) {
      backend.resizeSmaa(this._engineHandle, width, height);
      this._engineSize = [width, height];
    }
    return this._engineHandle;
  }
}
export class BokehPass extends ShaderPass {
  constructor(
    scene,
    camera,
    { focus = 1, aperture = 0.025, maxblur = 0.01 } = {},
  ) {
    super({
      defines: {
        PERSPECTIVE_CAMERA: +camera.isPerspectiveCamera || 0,
        DEPTH_PACKING: 1,
      },
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        focus: { value: focus },
        aspect: { value: camera.aspect },
        aperture: { value: aperture },
        maxblur: { value: maxblur },
        nearClip: { value: camera.near },
        farClip: { value: camera.far },
      },
      vertexShader: bokehVertex,
      fragmentShader: bokehFragment
        .replace("#include <common>", "")
        .replace("#include <packing>", packing)
        .replace(/\btColor\b/g, "tDiffuse"),
    });
    this.camera = camera;
    this.materialBokeh = this.material;
    this.depth = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    this.uniforms.tDepth.value = this.depth.texture;
    this.depthPass = new RenderPass(
      scene,
      camera,
      new ShaderMaterial({
        vertexShader:
          "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
        fragmentShader:
          packing +
          "\nvoid main(){gl_FragColor=packDepthToRGBA(gl_FragCoord.z);}",
      }),
      0xffffff,
      1,
    );
  }
  setSize(w, h) {
    this.depth.setSize(w, h);
    this.uniforms.aspect.value = w / h;
  }
  render(r, write, read) {
    this.uniforms.nearClip.value = this.camera.near;
    this.uniforms.farClip.value = this.camera.far;
    this.depthPass.render(r, null, this.depth);
    super.render(r, write, read);
  }
  dispose() {
    super.dispose();
    this.depth.dispose();
    this.depthPass.overrideMaterial.dispose();
  }
}
