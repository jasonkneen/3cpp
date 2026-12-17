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

class Pass {
  enabled = true;
  needsSwap = true;
  clear = false;
  renderToScreen = false;
  setSize() {}
  dispose() {}
}
export class RenderPass extends Pass {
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
  render(delta) {
    const now = performance.now(),
      r = this.renderer,
      old = r.getRenderTarget();
    delta ??= (now - (this.previous ?? now)) / 1000;
    this.previous = now;
    try {
      for (const [i, pass] of this.passes.entries()) {
        if (!pass.enabled) continue;
        pass.renderToScreen = this.renderToScreen && this.isLastEnabledPass(i);
        pass.render(r, this.writeBuffer, this.readBuffer, delta, false);
        if (pass.needsSwap) this.swapBuffers();
      }
    } finally {
      r.setRenderTarget(old);
    }
  }
}

// Space uses a linear HDR composer and applies display conversion once, last.
export class OutputPass extends ShaderPass {
  constructor() {
    super({
      uniforms: {
        tDiffuse: { value: null },
        exposure: { value: 1 },
        filmic: { value: 0 },
        srgb: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader:
        "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}",
      fragmentShader: `
 uniform sampler2D tDiffuse;
 uniform float exposure;
 uniform float filmic;
 uniform float srgb;
 varying vec2 vUv;
 void main(){
 vec4 pixel=texture2D(tDiffuse,vUv);
 vec3 c=pixel.rgb;
 if(filmic>0.5){
 // ACES fitted curve in RRT input and output spaces.
 mat3 inputMatrix=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
 mat3 outputMatrix=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
 vec3 v=inputMatrix*(c*(exposure/.6));
 c=clamp(outputMatrix*((v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081)),0.,1.);
 }
 if(srgb>.5)c=mix(1.055*pow(max(vec3(0.),c),vec3(.41666))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));
 gl_FragColor=vec4(c,pixel.a);
 }`,
    });
  }
  render(renderer, write, read) {
    const mapping = renderer.toneMapping ?? 0;
    if (mapping !== 0 && mapping !== 4)
      throw Error("Unsupported output tone mapping " + mapping);
    this.uniforms.exposure.value = renderer.toneMappingExposure ?? 1;
    this.uniforms.filmic.value = +(mapping === 4);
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
  const sigma = radius / 3;
  const coeff = Array.from(
    { length: radius },
    (_, i) => (0.39894 / sigma) * Math.exp(-0.5 * (i / sigma) ** 2),
  );
  const total = 2 * coeff.reduce((s, x) => s + x) - coeff[0];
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
 gl_FragColor=vec4(sum/${total},1.);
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
 vec4 texel = texture2D( tDiffuse, vUv );
 // Extract only excess luminance. Roll off HDR peaks before downsampling
 // so a sunlit planet cannot flood all five blur levels.
 vec3 color=clamp(texel.rgb,0.,65504.);
 float luma=dot(color,vec3(.2126,.7152,.0722));
 float knee=max(.001,.25*cutoff);
 float soft=clamp(luma-cutoff+knee,0.,2.*knee);
 float excess=max(luma-cutoff,soft*soft/(4.*knee));
 float glow=excess/(1.+excess);
 gl_FragColor=vec4(color*(glow/max(luma,.00001)),1.);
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
          // Both radius endpoints sum to three. Keep total gain at strength.
          (this.strength * (weight + (1.2 - 2 * weight) * this.radius)) / 3,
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
}
