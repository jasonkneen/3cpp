import toneFunctions from "./shaders/tonemapping.glsl";
import {
  Vector2,
  Vector3,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  OrthographicCamera,
} from "./core.js";
import { WebGLRenderTarget, ShaderMaterial } from "./resources.js";
import { AdditiveBlending, HalfFloatType } from "./constants.js";

function duplicate(v) {
  if (v?.isRenderTargetTexture)
    throw Error("Render target attachments must be bound after cloning");
  if (Array.isArray(v)) return v.map(duplicate);
  if (ArrayBuffer.isView(v)) return v.slice();
  return v?.clone?.() ?? v;
}
export const UniformsUtils = {
  clone(source) {
    const out = {};
    for (const [k, u] of Object.entries(source))
      out[k] = Object.fromEntries(
        Object.entries(u).map(([key, value]) => [key, duplicate(value)]),
      );
    return out;
  },
  merge(groups) {
    return Object.assign(
      {},
      ...groups.map((group) => UniformsUtils.clone(group)),
    );
  },
};

export class FullScreenQuad {
  constructor(material) {
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new BufferGeometry();
    g.setAttribute(
      "position",
      new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    g.setAttribute("uv", new Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
  }
  get material() {
    return this.mesh.material;
  }
  set material(m) {
    this.mesh.material = m;
  }
  render(renderer) {
    renderer.render(this.mesh, this.camera);
  }
  dispose() {
    this.mesh.geometry.dispose();
  }
}

export class Pass {
  isPass = true;
  enabled = true;
  needsSwap = true;
  clear = false;
  renderToScreen = false;
  setSize() {}
  render() {
    throw Error("Pass.render() must be implemented in a derived pass");
  }
  dispose() {}
}
export class RenderPass extends Pass {
  isRenderPass = true;
  constructor(
    scene,
    camera,
    overrideMaterial = null,
    clearColor = null,
    clearAlpha = null,
  ) {
    super();
    Object.assign(this, {
      scene,
      camera,
      overrideMaterial,
      clearColor,
      clearAlpha,
      clearDepth: false,
      clear: true,
      needsSwap: false,
    });
  }
  render(r, write, read) {
    const auto = r.autoClear,
      old = this.scene.overrideMaterial,
      color = r.getClearColor(),
      alpha = r.getClearAlpha();
    try {
      r.autoClear = false;
      if (this.overrideMaterial)
        this.scene.overrideMaterial = this.overrideMaterial;
      if (this.clearColor != null || this.clearAlpha != null)
        r.setClearColor(this.clearColor ?? color, this.clearAlpha ?? alpha);
      r.setRenderTarget(this.renderToScreen ? null : read);
      if (this.clearDepth) r.clearDepth();
      if (this.clear)
        r.clear(r.autoClearColor, r.autoClearDepth, r.autoClearStencil);
      r.render(this.scene, this.camera);
    } finally {
      this.scene.overrideMaterial = old;
      r.autoClear = auto;
      r.setClearColor(color, alpha);
    }
  }
}
export class ShaderPass extends Pass {
  constructor(shader, textureID = "tDiffuse") {
    super();
    this.textureID = textureID;
    // `new ShaderPass(FXAAShader)` is the idiom ported projects commonly
    // still use (predating three/addons' own FXAAPass class): recognize it
    // here too, the same way FXAAPass itself gets flagged, so recordFor
    // hands it to the engine's FXAA kind instead of running it as JS.
    if (shader.isFXAAShader) this.isFXAAPass = true;
    this.material = shader.isShaderMaterial
      ? shader
      : new ShaderMaterial({
          ...shader,
          uniforms: UniformsUtils.clone(shader.uniforms),
        });
    this.uniforms = this.material.uniforms;
    this.quad = new FullScreenQuad(this.material);
  }
  render(r, write, read) {
    if (this.uniforms[this.textureID])
      this.uniforms[this.textureID].value = read.texture;
    r.setRenderTarget(this.renderToScreen ? null : write);
    if (this.clear)
      r.clear(r.autoClearColor, r.autoClearDepth, r.autoClearStencil);
    this.quad.material = this.material;
    this.quad.render(r);
  }
  dispose() {
    this.quad.dispose();
    this.material.dispose();
  }
}
export const CopyShader = {
  name:"CopyShader",
  uniforms:{tDiffuse:{value:null},opacity:{value:1}},
  vertexShader:"varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
  fragmentShader:`uniform sampler2D tDiffuse;
uniform float opacity;
varying vec2 vUv;
void main(){gl_FragColor=opacity*texture2D(tDiffuse,vUv);}`,
};

export class ClearPass extends Pass {
  constructor(clearColor=0,clearAlpha=0) {
    super();
    this.clearColor = clearColor;
    this.clearAlpha = clearAlpha;
    this.needsSwap = false;
  }
  render(renderer,write,read) {
    const color = renderer.getClearColor(), alpha = renderer.getClearAlpha();
    try {
      if (this.clearColor != null) renderer.setClearColor(this.clearColor,this.clearAlpha);
      renderer.setRenderTarget(this.renderToScreen ? null : read);
      renderer.clear();
    } finally {
      renderer.setClearColor(color,alpha);
    }
  }
}
export class MaskPass extends Pass {
  isMaskPass = true;
  clear = true;
  needsSwap = false;
  inverse = false;
  constructor(scene,camera) {
    super();
    this.scene = scene;
    this.camera = camera;
  }
  render(renderer,write,read) {
    const saved = renderer._composerMask, auto = renderer.autoClear;
    const mask = {write,read,mode:3};
    try {
      renderer.autoClear = false;
      for (const target of [read,write]) {
        renderer._composerMask = null;
        renderer.setRenderTarget(target);
        if (this.clear) renderer.clearStencil();
        renderer._composerMask = mask;
        renderer.render(this.scene,this.camera);
      }
      mask.mode = this.inverse ? 1 : 2;
    } catch (error) {
      renderer._composerMask = saved;
      throw error;
    } finally {
      renderer.autoClear = auto;
    }
  }
}
export class ClearMaskPass extends Pass {
  isClearMaskPass = true;
  needsSwap = false;
  render(renderer) { renderer._composerMask = null; }
}

export class EffectComposer {
  passes = [];
  renderToScreen = true;
  constructor(renderer, target) {
    this.renderer = renderer;
    this.ratio = renderer.getPixelRatio();
    const size = renderer.getSize();
    this.width = target?.width ?? size.x;
    this.height = target?.height ?? size.y;
    this.reset(
      target ??
        new WebGLRenderTarget(
          this.width * this.ratio,
          this.height * this.ratio,
          { type: HalfFloatType },
        ),
    );
  }
  reset(target) {
    const t = target ?? this.renderTarget1.clone();
    this.dispose();
    this.writeBuffer = this.renderTarget1 = t;
    this.readBuffer = this.renderTarget2 = t.clone();
  }
  dispose() {
    this.renderTarget1?.dispose();
    this.renderTarget2?.dispose();
    this.copyPass?.dispose();
    this.copyPass = null;
  }
  swapBuffers() {
    [this.readBuffer, this.writeBuffer] = [this.writeBuffer, this.readBuffer];
  }
  addPass(pass) {
    this.insertPass(pass, this.passes.length);
  }
  insertPass(pass, i) {
    this.passes.splice(i, 0, pass);
    pass.setSize(this.width * this.ratio, this.height * this.ratio);
  }
  removePass(pass) {
    const i = this.passes.indexOf(pass);
    if (i >= 0) this.passes.splice(i, 1);
  }
  setPixelRatio(value) {
    this.ratio = value;
    this.setSize(this.width, this.height);
  }
  setSize(w, h) {
    this.width = w;
    this.height = h;
    for (const o of [this.renderTarget1, this.renderTarget2, ...this.passes])
      o.setSize(w * this.ratio, h * this.ratio);
  }
  isLastEnabledPass(i) {
    return !this.passes.slice(i + 1).some((p) => p.enabled);
  }
  _copy(toScreen) {
    const renderer = this.renderer;
    const pass = this.copyPass ??= new ShaderPass({...CopyShader,depthTest:false,depthWrite:false});
    const saved = renderer._composerMask, auto = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer._composerMask = toScreen ? null : {...saved,mode:3-saved.mode};
      pass.renderToScreen = toScreen;
      pass.render(renderer,this.writeBuffer,this.readBuffer);
    } finally {
      renderer.autoClear = auto;
      renderer._composerMask = saved;
    }
  }
  render(delta) {
    const now = performance.now(),
      r = this.renderer,
      old = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(),
      savedMask = r._composerMask, backend = r.backend;
    delta ??= (now - (this.previous ?? now)) / 1000;
    this.previous = now;
    try {
      r._composerMask = null;
      // Allocate stencil only when a mask is actually present. Do it before
      // the first scene pass so no existing colour or depth has to be copied.
      if (this.passes.some(p=>p.enabled && p.isMaskPass)) {
        for (const target of [this.renderTarget1,this.renderTarget2]) {
          if (!target.stencilBuffer || !target.depthBuffer) {
            target.dispose();
            target.stencilBuffer = target.depthBuffer = true;
          }
        }
      }
      let mode = 0, present = false;
      const ids1 = r.targetIds(this.renderTarget1),
        ids2 = r.targetIds(this.renderTarget2),
        recs = this.passes.map((pass, i) => {
          const last = pass.enabled && this.renderToScreen && this.isLastEnabledPass(i);
          // The screen need not have a stencil attachment. Complete the
          // masked output offscreen, then present it with one identity draw.
          if (last && (mode || pass.isMaskPass)) present = true;
          const record = recordFor(pass,last && !present,r,this.width*this.ratio,this.height*this.ratio);
          record.mask = mode;
          if (pass.enabled && pass.isMaskPass) mode = pass.inverse ? 1 : 2;
          if (pass.enabled && pass.isClearMaskPass) mode = 0;
          return record;
        }),
        records = packRecords(recs),
        write = this.writeBuffer === this.renderTarget1 ? ids1 : ids2,
        read = this.writeBuffer === this.renderTarget1 ? ids2 : ids1;
      let i = 0,
        wf = write.frame,
        wt = write.texture,
        rf = read.frame,
        rt = read.texture;
      while (i < this.passes.length) {
        const pass = this.passes[i];
        if (!pass.enabled) {
          i++;
          continue;
        }
        // Kinds 0 (Custom) and 1 (Render) are never handled by
        // composePasses (it returns at them immediately), so skip straight
        // to running them as JS instead of spending an engine call that
        // would do nothing: an all-custom chain then costs zero, and a
        // RenderPass+Output chain one, not two.
        if (recs[i].kind === 0 || recs[i].kind === 1) {
          pass.renderToScreen = !!recs[i].renderToScreen;
          pass.render(r, this.writeBuffer, this.readBuffer, delta, !!recs[i].mask);
          if (pass.needsSwap) {
            if (recs[i].mask) this._copy(false);
            this.swapBuffers();
            [wf, rf] = [rf, wf];
            [wt, rt] = [rt, wt];
          }
          i++;
          continue;
        }
        ({
          index: i,
          writeFrame: wf,
          writeTexture: wt,
          readFrame: rf,
          readTexture: rt,
        } = backend.composePasses(
          records,
          this.passes.length,
          i,
          this.width * this.ratio,
          this.height * this.ratio,
          wf,
          wt,
          rf,
          rt,
        ));
        // Whichever of the two physical buffers now holds wf matches the
        // engine's write side; find it back to resume JS-side in sync.
        this.writeBuffer = wf === ids1.frame ? this.renderTarget1 : this.renderTarget2;
        this.readBuffer = this.writeBuffer === this.renderTarget1 ? this.renderTarget2 : this.renderTarget1;
      }
      if (present) this._copy(true);
    } finally {
      r._composerMask = savedMask;
      r.setRenderTarget(old,face,mip);
    }
  }
}

// THREE.*ToneMapping's own numbering: None, Linear, Reinhard, Cineon,
// ACESFilmic, AgX, Neutral match cpp/passes.hpp's output shader's `mode`
// 1:1, so the renderer's own toneMapping constant is passed straight
// through with no translation table on either side.
function recordFor(pass, renderToScreen, renderer, width, height) {
  const base = {
    enabled: +pass.enabled,
    renderToScreen: +renderToScreen,
    needsSwap: +pass.needsSwap,
    clear: +pass.clear,
    handle: 0,
    floats: [0, 0, 0, 0],
  };
  if (pass.isOutputPass) {
    const mapping = renderer.toneMapping ?? 0;
    if (mapping > 6) throw Error("Unsupported output tone mapping " + mapping);
    return {
      ...base,
      kind: 2 /* Output */,
      floats: [
        renderer.toneMappingExposure ?? 1,
        mapping,
        +((renderer.outputColorSpace ?? "srgb") === "srgb"),
        0,
      ],
    };
  }
  if (pass instanceof UnrealBloomPass && pass._whiteTint()) {
    return {
      ...base,
      kind: 3 /* Bloom */,
      handle: pass._handle(renderer, width, height),
      floats: [pass.strength, pass.radius, pass.threshold, 0],
    };
  }
  if (pass.isFXAAPass) {
    // The engine's own resolution isn't necessarily 1/width,1/height: setSize
    // keeps this uniform current, but nothing forces a caller to call it, so
    // scenes that resize without it (or set it directly) must still see
    // whatever value is actually in pass.uniforms.resolution.value.
    const res = pass.uniforms.resolution.value;
    return { ...base, kind: 4 /* FXAA */, floats: [res.x, res.y, 0, 0] };
  }
  if (pass.isSMAAPass) {
    // The edges stage's own fragment shader discards a no-edge pixel
    // rather than writing it, so whatever that target held before matters:
    // a plain ShaderPass never sets autoClear false, so renderer.render()
    // auto-clears it every frame to the renderer's current clear colour,
    // not whatever the engine's own target last happened to hold. Only
    // the edges target's r,g ever get read back (the "is there an edge"
    // flags), so that's all this needs to carry through.
    const res = pass.edges.uniforms.resolution.value,
      clearColor = renderer.getClearColor();
    return {
      ...base,
      kind: 5 /* SMAA */,
      handle: pass._handle(renderer, width, height),
      floats: [res.x, res.y, clearColor.r, clearColor.g],
    };
  }
  return { ...base, kind: 0 /* Custom */ };
}

// A PassRecord's layout in cpp/passes.hpp: 6 u32 (kind, enabled,
// renderToScreen, needsSwap, clear + mask flags, handle), then 4 f32, packed
// back to back with no padding between records since every field is
// already 4-byte aligned.
function packRecords(records) {
  const bytes = new Uint8Array(records.length * 40),
    view = new DataView(bytes.buffer);
  records.forEach((record, i) => {
    const at = i * 40;
    view.setUint32(at, record.kind, true);
    view.setUint32(at + 4, record.enabled, true);
    view.setUint32(at + 8, record.renderToScreen, true);
    view.setUint32(at + 12, record.needsSwap, true);
    view.setUint32(at + 16, record.clear | (record.mask << 1), true);
    view.setUint32(at + 20, record.handle, true);
    for (let j = 0; j < 4; j++)
      view.setFloat32(at + 24 + j * 4, record.floats[j], true);
  });
  return bytes;
}

// Space uses a linear HDR composer and applies display conversion once,
// last. mode is a THREE.*ToneMapping constant (0 None .. 6 Neutral; 7
// Custom falls through unmodified, as THREE.CustomToneMapping does with no
// #define of its own); every function is three/addons' OutputShader's
// tonemapping_pars_fragment chunk, picked with `if` since this one program
// has no per-mode variant to recompile into.
export class OutputPass extends ShaderPass {
  isOutputPass = true;
  constructor() {
    super({
      uniforms: {
        tDiffuse: { value: null },
        exposure: { value: 1 },
        mode: { value: 0 },
        srgb: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader:
        "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}",
      fragmentShader: `
 uniform sampler2D tDiffuse;
 uniform float exposure;
 uniform float mode;
 uniform float srgb;
 varying vec2 vUv;
${toneFunctions}
 void main(){
 vec4 pixel=texture2D(tDiffuse,vUv);
 vec3 c=pixel.rgb;
 if(mode<.5){}
 else if(mode<1.5)c=LinearToneMapping(c);
 else if(mode<2.5)c=ReinhardToneMapping(c);
 else if(mode<3.5)c=CineonToneMapping(c);
 else if(mode<4.5)c=ACESFilmicToneMapping(c);
 else if(mode<5.5)c=AgXToneMapping(c);
 else if(mode<6.5)c=NeutralToneMapping(c);
 if(srgb>.5)c=mix(1.055*pow(max(vec3(0.),c),vec3(.41666))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));
 gl_FragColor=vec4(c,pixel.a);
 }`,
    });
  }
  render(renderer, write, read) {
    const mapping = renderer.toneMapping ?? 0;
    if (mapping > 6)
      throw Error("Unsupported output tone mapping " + mapping);
    this.uniforms.exposure.value = renderer.toneMappingExposure ?? 1;
    this.uniforms.mode.value = mapping;
    this.uniforms.srgb.value = +(
      (renderer.outputColorSpace ?? "srgb") === "srgb"
    );
    super.render(renderer, write, read);
  }
}

function filter(uniforms, source, options = {}) {
  return new ShaderMaterial({
    ...options,
    depthWrite: false,
    depthTest: false,
    uniforms: { tDiffuse: { value: null }, ...uniforms },
    vertexShader:
      "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}",
    fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv;\n" + source,
  });
}
function gaussian(radius) {
  // Real three's own _getSeparableBlurMaterial: these coefficients are
  // already a normalized Gaussian PDF by construction (0.39894 is
  // 1/sqrt(2*pi)), so three sums the weighted taps directly with no
  // further division - gl_FragColor = vec4(diffuseSum, 1.0). This used to
  // divide by the taps' own truncated sum to force it to exactly 1,
  // which three doesn't do and which drifts the result off three's by
  // the truncation's own small (but nonzero, and worth matching exactly
  // since the whole point of this port is pixel parity) amount.
  const sigma = radius / 3;
  const coeff = Array.from(
    { length: radius },
    (_, i) => (0.39894 / sigma) * Math.exp(-0.5 * (i / sigma) ** 2),
  );
  const taps = coeff
    .slice(1)
    .map(
      (weight, i) =>
        `sum+=${weight}*(texture2D(tDiffuse,vUv+stepUV*${i + 1}.).rgb+texture2D(tDiffuse,vUv-stepUV*${i + 1}.).rgb);`,
    )
    .join("\n");
  return filter(
    { stepUV: { value: new Vector2() } },
    `
 uniform vec2 stepUV;
 void main(){
 vec3 sum=texture2D(tDiffuse,vUv).rgb*${coeff[0]};
 ${taps}
 gl_FragColor=vec4(sum,1.);
 }`,
  );
}
export class UnrealBloomPass extends Pass {
  needsSwap = false;
  constructor(
    resolution = new Vector2(256, 256),
    strength = 1,
    radius = 0,
    threshold = 0,
  ) {
    super();
    Object.assign(this, {
      resolution: resolution.clone(),
      strength,
      radius,
      threshold,
    });
    const buffer = () =>
      new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.renderTargetBright = buffer();
    this.blur = [6, 10, 14, 18, 22].map(gaussian);
    this.separableBlurMaterials = this.blur;
    this.renderTargetsHorizontal = this.blur.map(buffer);
    this.renderTargetsVertical = this.blur.map(buffer);
    this.bloomTintColors = this.blur.map(() => new Vector3(1, 1, 1));
    this.materialHighPassFilter = filter(
      { cutoff: { value: threshold } },
      `
 uniform float cutoff;
 void main(){
 // Matches real three's own LuminosityHighPassShader exactly: smoothstep
 // between cutoff and cutoff+0.01 (UnrealBloomPass's constructor always
 // hardcodes smoothWidth to 0.01, never exposing it), mixing from black
 // up to the ORIGINAL unscaled texel. This used to roll bright HDR peaks
 // off through a Reinhard-style "glow/(1+glow)" knee instead, which
 // crushed a very bright source to near-unity before it ever reached the
 // blur - about 500x too dim at 1500 luminance - which is why bloom
 // barely reached pixels any distance from the source.
 vec4 texel=clamp(texture2D(tDiffuse,vUv),0.,65504.);
 float luma=dot(texel.rgb,vec3(.2126,.7152,.0722));
 float alpha=smoothstep(cutoff,cutoff+0.01,luma);
 gl_FragColor=vec4(mix(vec3(0.),texel.rgb,alpha),1.);
 }`,
    );
    this.combine = filter(
      { factor: { value: new Vector3() } },
      `
 uniform vec3 factor;
 void main(){gl_FragColor=vec4(texture2D(tDiffuse,vUv).rgb*factor,1.);}`,
      { transparent: true, blending: AdditiveBlending },
    );
    this.blendMaterial = this.combine;
    this.quad = new FullScreenQuad(this.combine);
    this.setSize(resolution.x, resolution.y);
  }
  setSize(w, h) {
    this.blur.forEach((_, i) => {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      if (!i) this.renderTargetBright.setSize(w, h);
      this.renderTargetsHorizontal[i].setSize(w, h);
      this.renderTargetsVertical[i].setSize(w, h);
    });
  }
  render(r, write, read) {
    const auto = r.autoClear;
    const draw = (material, src, dest) => {
      this.quad.material = material;
      material.uniforms.tDiffuse.value = src.texture;
      r.setRenderTarget(dest);
      this.quad.render(r);
    };
    try {
      r.autoClear = false;
      this.materialHighPassFilter.uniforms.cutoff.value = this.threshold;
      draw(this.materialHighPassFilter, read, this.renderTargetBright);
      let src = this.renderTargetBright;
      this.blur.forEach((m, i) => {
        const x = this.renderTargetsHorizontal[i],
          y = this.renderTargetsVertical[i];
        m.uniforms.stepUV.value.set(1 / x.width, 0);
        draw(m, src, x);
        m.uniforms.stepUV.value.set(0, 1 / y.height);
        draw(m, x, y);
        src = y;
      });
      const composed = this.renderTargetsHorizontal[0],
        factor = this.combine.uniforms.factor.value;
      r.setRenderTarget(composed);
      const old = r.getClearColor(),
        alpha = r.getClearAlpha();
      r.setClearColor(0, 0);
      r.clear();
      r.setClearColor(old, alpha);
      this.renderTargetsVertical.forEach((target, i) => {
        const weight = 1 - i * 0.2;
        factor.copy(this.bloomTintColors[i]).multiplyScalar(
          // Real three's own composite shader: bloom = 3.0 * bloomStrength *
          // lerpBloomFactor(bloomFactors[i]) * tint * sample ("3.0 for
          // backwards compatibility with previous alpha-based intensity").
          // lerpBloomFactor(f) is mix(f, 1.2-f, radius) = f + radius*(1.2-2f),
          // the second term below. This divided by 3 instead of multiplying -
          // nine times too weak - which is why bloom read visibly fainter
          // than three's own.
          3 * this.strength * (weight + (1.2 - 2 * weight) * this.radius),
        );
        draw(this.combine, target, composed);
      });
      factor.set(1, 1, 1);
      if (this.renderToScreen) {
        r.setRenderTarget(null);
        r.clear();
        draw(this.combine, read, null);
      }
      draw(this.combine, composed, this.renderToScreen ? null : read);
    } finally {
      r.autoClear = auto;
    }
  }
  dispose() {
    this._engineBackend?.dropBloom(this._engineHandle);
    this._engineHandle = this._engineBackend = undefined;
    for (const o of [
      this.quad,
      this.materialHighPassFilter,
      this.combine,
      this.renderTargetBright,
      ...this.blur,
      ...this.renderTargetsHorizontal,
      ...this.renderTargetsVertical,
    ])
      o.dispose();
  }
  // True when every blur level's tint is still the untouched default: the
  // one case cpp/passes.hpp's runBloom replicates (a flat strength/radius
  // curve, no per-level colour). Anything else keeps running as JS.
  _whiteTint() {
    return this.bloomTintColors.every(
      (c) => c.x === 1 && c.y === 1 && c.z === 1,
    );
  }
  // Lazily creates, and resizes to match, the engine-side bloom instance
  // (11 persistent targets: 1 bright pass + 5 horizontal + 5 vertical),
  // reusing it across frames and across setSize calls of the same size.
  _handle(renderer) {
    const { backend } = renderer,
      w = Math.round(this.resolution.x),
      h = Math.round(this.resolution.y);
    if (this._engineBackend !== backend) {
      this._engineBackend?.dropBloom(this._engineHandle);
      this._engineHandle = backend.createBloom(w, h);
      this._engineBackend = backend;
      this._engineSize = [w, h];
    } else if (this._engineSize[0] !== w || this._engineSize[1] !== h) {
      backend.resizeBloom(this._engineHandle, w, h);
      this._engineSize = [w, h];
    }
    return this._engineHandle;
  }
}
