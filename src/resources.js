import packing from "./shaders/packing.glsl";
import { WebGLRenderTarget } from "./render-target.js";
export { DepthTexture, WebGLRenderTarget } from "./render-target.js";
import {
  DataTexture,
  Texture,
  Mesh,
  BoxGeometry,
  BackSide,
  LinearMipmapLinearFilter,
  Vector3,
  Matrix4,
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
  LinearSRGBColorSpace,
} from "./constants.js";
import { native } from "./native.js";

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
// Depth and distance draws use the same vertex hooks as visible surfaces,
// so skinning, morphs, displacement and node edits affect both silhouettes.
const depthVaryings=`varying vec2 baseUV;
varying vec3 vViewPosition,viewNormal,vertexTint;
`;
const depthVertex=depthVaryings+`
void main(){
 #include <beginnormal_vertex>
 #include <begin_vertex>
 #include <project_vertex>
 baseUV=uv;
 vertexTint=tint;
 viewNormal=normalMatrix*objectNormal;
 vViewPosition=-mvPosition.xyz;
 /*distance_world*/
}`;
const depthFragment=depthVaryings+`
void main(){
 vec4 diffuseColor=vec4(1.);
 vec3 geometryNormal=normalize(viewNormal);
 /*depth_alpha*/
 #include <emissivemap_fragment>
 if(diffuseColor.a<options.x)discard;
`;
export class MeshDepthMaterial extends ShaderMaterial {
  type = "MeshDepthMaterial";
  isMeshDepthMaterial = true;
  constructor({ depthPacking = BasicDepthPacking, ...opts } = {}) {
    super({
      map:null,alphaMap:null,displacementMap:null,displacementScale:1,displacementBias:0,
      ...opts,
      vertexShader:depthVertex,
      fragmentShader:packing+depthFragment+`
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
      map:null,alphaMap:null,displacementMap:null,displacementScale:1,displacementBias:0,
      ...opts,
      uniforms: {
        referencePosition: { value: referencePosition },
        nearDistance: { value: nearDistance },
        farDistance: { value: farDistance },
      },
      vertexShader:"varying vec3 distanceWorld;\n"+depthVertex.replace(
        "/*distance_world*/","distanceWorld=(modelMatrix*vec4(transformed,1.)).xyz;"),
      fragmentShader:packing+`
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec3 distanceWorld;
`+depthFragment+`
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
    const old = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    try {
      for (let i = 0; i < 6; ++i) {
        renderer.setRenderTarget(this,i);
        renderer.clear(color,depth,stencil);
      }
    } finally {
      renderer.setRenderTarget(old,face,mip);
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
  coordinateSystem = null;
  activeMipmapLevel = 0;
  constructor(near, far, target) {
    super();
    this.renderTarget = target;
    for (let i=0; i<6; ++i) {
      const camera = new PerspectiveCamera(-90, 1, near, far);
      camera.layers = this.layers;
      this.add(camera);
    }
  }
  updateCoordinateSystem() {
    if (this.coordinateSystem!==2000 && this.coordinateSystem!==2001)
      throw RangeError("Invalid cube coordinate system");
    const sign = this.coordinateSystem===2001 ? -1 : 1;
    const center = new Vector3(), axis = new Vector3(), basis = new Matrix4();
    for (let i=0; i<6; ++i) {
      const camera = this.children[i];
      const dir = i%2 ? -1 : 1;
      if (i<2) axis.set(sign*dir,0,0);
      else if (i<4) axis.set(0,dir,0);
      else axis.set(0,0,dir);
      if (i===2 || i===3) camera.up.set(0,0,-sign*dir);
      else camera.up.set(0,sign,0);
      camera.quaternion.setFromRotationMatrix(basis.lookAt(center,axis,camera.up));
      camera.updateMatrixWorld(true);
    }
  }
  update(renderer, scene) {
    const cs = renderer.coordinateSystem ?? 2000;
    if (this.coordinateSystem!==cs) {
      this.coordinateSystem = cs;
      this.updateCoordinateSystem();
    }
    const previous = renderer.getRenderTarget(), capture = renderer._cubeCapture,
      face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    renderer._cubeCapture = this.renderTarget;
    try {
      this.updateWorldMatrix(true, true);
      for (let i = 0; i < 6; i++) {
        // The engine exposes the WebGPU camera directions while the shared
        // cube sampler uses GL face order and orientation on all backends.
        const eye = this.children[i], gpu = cs===2001;
        renderer.setRenderTarget(this.renderTarget,gpu && i<2 ? 1-i : i,this.activeMipmapLevel);
        if (gpu) {
          eye.projectionMatrix.elements[0] *= -1;
          eye.projectionMatrix.elements[5] *= -1;
          eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
        }
        try { renderer.render(scene,eye); }
        finally { if (gpu) eye.updateProjectionMatrix(); }
      }
      if (!this.activeMipmapLevel && this.renderTarget.texture.generateMipmaps)
        renderer.generateCubeMipmaps(this.renderTarget);
      this.renderTarget.texture.needsPMREMUpdate = true;
    } finally {
      renderer._cubeCapture = capture;
      renderer.setRenderTarget(previous, face, mip);
    }
  }
}
export class PMREMGenerator {
  constructor(renderer) {
    this.renderer = renderer;
  }
  static lodToRoughness(lod,maxLod) {
    return maxLod>0 ? 1-Math.sqrt(1-lod/maxLod) : 0;
  }
  compileCubemapShader() {
    this.renderer.backend.compileProbe();
  }
  _projectionScene() {
    if (this.projection) return this.projection;
    const material = new ShaderMaterial({
      ...ShaderLib.backgroundCube,
      side:BackSide,depthTest:false,depthWrite:false,toneMapped:false,
      uniforms:{backgroundIntensity:{value:1}},
    });
    const sky = new Mesh(new BoxGeometry(),material);
    sky.frustumCulled = false;
    return this.projection = new Scene().add(sky);
  }
  compileEquirectangularShader() {
    this.compileCubemapShader();
    this.renderer.compile(this._projectionScene(),new PerspectiveCamera());
  }
  _size(resolution) {
    if (!Number.isFinite(resolution) || resolution<=0) throw RangeError("Invalid environment dimensions");
    return Math.max(256,2**Math.floor(Math.log2(resolution)));
  }
  _cube(size,depthBuffer=false) {
    return new WebGLCubeRenderTarget(size,{
      type:HalfFloatType,depthBuffer,minFilter:LinearMipmapLinearFilter,
      colorSpace:LinearSRGBColorSpace,generateMipmaps:true,
    });
  }
  _filter(source,size,target,blur=0) {
    if (target && (!target.isWebGLCubeRenderTarget || target.texture===source))
      throw TypeError("Expected a separate cube destination");
    const renderer = this.renderer;
    const saved = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const dst = target ?? this._cube(size);
    const levels = blur>0 ? 0 : Math.log2(size)-3;
    dst.setSize(size);
    dst.texture.name = "PMREM";
    dst.texture.isPMREMTexture = true;
    dst.texture.minFilter = LinearMipmapLinearFilter;
    dst.texture.generateMipmaps = false;
    dst.texture.mipmaps = Array.from({length:levels+1},(_,i)=>({width:size>>i,height:size>>i}));
    let ok = false;
    try {
      if (saved?.texture===source || saved===dst) renderer.setRenderTarget(null);
      const from = renderer._map(source);
      const to = renderer.targetIds(dst).texture;
      if (!from) throw Error("Environment source is not ready");
      renderer.backend.filterProbe(from,to,size,levels,blur,!source.isRenderTargetTexture);
      dst.texture.needsPMREMUpdate = true;
      ok = true;
      return dst;
    } finally {
      renderer.setRenderTarget(saved,face,mip);
      if (!ok && !target) dst.dispose();
    }
  }
  async fromSceneAsync(scene,sigma=0,near=.1,far=100,options={}) {
    await this.renderer.init?.();
    return this.fromScene(scene,sigma,near,far,options);
  }
  async fromCubemapAsync(texture,target=null) {
    await this.renderer.init?.();
    return this.fromCubemap(texture,target);
  }
  async fromEquirectangularAsync(texture,target=null) {
    await this.renderer.init?.();
    return this.fromEquirectangular(texture,target);
  }
  fromCubemap(texture,target) {
    if (!texture?.isCubeTexture || texture.image?.length!==6)
      throw TypeError("Expected six cube faces");
    const face = texture.image[0];
    return this._filter(texture,this._size(face?.image?.width ?? face?.width),target);
  }
  fromEquirectangular(texture,target) {
    if (this.renderer?.backend?.filterProbe) {
      const size = this._size(texture.image.width/4);
      const capture = this._cube(size);
      const scene = this._projectionScene(), sky = scene.children[0];
      sky.material.map = texture;
      try {
        new CubeCamera(.1,10,capture).update(this.renderer,scene);
        return this._filter(capture.texture,size,target);
      } finally {
        sky.material.map = null;
        capture.dispose();
      }
    }
    // Renderer-free tools can still request CPU pixels from the native filter.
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
  fromScene(scene,sigma=0,near=.1,far=100,{position=new Vector3(),size=256}={}) {
    size = this._size(size);
    const capture = this._cube(size,true);
    const camera = new CubeCamera(near,far,capture);
    camera.position.copy(position);
    let temp;
    try {
      camera.update(this.renderer,scene);
      if (sigma>0) {
        const blur = Math.min(Math.PI,sigma)*Math.SQRT1_2;
        temp = this._filter(capture.texture,size,null,blur);
        this._filter(temp.texture,size,capture,blur);
        this.renderer.generateCubeMipmaps(capture);
      }
      return this._filter(capture.texture,size);
    } finally {
      temp?.dispose();
      capture.dispose();
    }
  }
  dispose() {
    const sky = this.projection?.children[0];
    sky?.material.dispose();
    sky?.geometry.dispose();
    this.projection = null;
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
