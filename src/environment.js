// Image-based lighting from an equirectangular scene.environment, following
// Three's PMREM: the environment is laid out as cube faces in a 2D atlas, then
// filtered level by level with GGX importance sampling so a material can read
// the level that suits its roughness.
import {
  BackSide,
  BoxGeometry,
  ClampToEdgeWrapping,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PointLight,
  RGBAFormat,
  Scene,
} from "./core.js";
import { WebGLRenderTarget } from "./resources.js";
import { HalfFloatType } from "./constants.js";

// Looks a direction up in the atlas. `radianceInfo` holds the texel size and
// the largest mip; faces 0..2 sit in the lower row of a level and 3..5 above.
const lookup = `uniform vec4 radianceInfo;
float radianceFace(vec3 d){
 vec3 a=abs(d);
 if(a.x>a.z){if(a.x>a.y)return d.x>0.?0.:3.;return d.y>0.?1.:4.;}
 if(a.z>a.y)return d.z>0.?2.:5.;
 return d.y>0.?1.:4.;
}
vec2 radianceUV(vec3 d,float face){
 vec2 uv;
 if(face==0.)uv=vec2(d.z,d.y)/abs(d.x);
 else if(face==1.)uv=vec2(-d.x,-d.z)/abs(d.y);
 else if(face==2.)uv=vec2(-d.x,d.y)/abs(d.z);
 else if(face==3.)uv=vec2(-d.z,d.y)/abs(d.x);
 else if(face==4.)uv=vec2(-d.x,d.z)/abs(d.y);
 else uv=vec2(d.x,d.y)/abs(d.z);
 return .5*(uv+1.);
}
vec3 radianceTexel(vec3 d,float mip){
 float face=radianceFace(d);
 float extra=max(4.-mip,0.);
 mip=max(mip,4.);
 float size=exp2(mip);
 vec2 uv=radianceUV(d,face)*(size-2.)+1.;
 if(face>2.){uv.y+=size;face-=3.;}
 uv.x+=face*size+extra*48.;
 uv.y+=4.*(exp2(radianceInfo.z)-size);
 return textureLod(radianceMap,uv*radianceInfo.xy,0.).rgb;
}
float radianceMip(float r){
 if(r>=.8)return (1.-r)*5.-2.;
 if(r>=.4)return (.8-r)*7.5-1.;
 if(r>=.305)return (.4-r)/.095+2.;
 if(r>=.21)return (.305-r)/.095+3.;
 return -2.*log2(1.16*r);
}
vec3 radianceSample(vec3 d,float roughness){
 float mip=clamp(radianceMip(roughness),-2.,radianceInfo.z);
 float f=fract(mip);
 mip=floor(mip);
 vec3 c=radianceTexel(d,mip);
 if(f!=0.)c=mix(c,radianceTexel(d,mip+1.),f);
 return c;
}
`;

// A material is handed the atlas by the renderer; the filter pass binds the
// one it reads as an ordinary texture uniform.
export const radiancePars = "uniform highp sampler2D radianceMap;\n" + lookup;
const built = new WeakMap();
// Which renderers have already had radianceBuild() compile its passes and
// upload its quad - compileProgram() always relinks, with no cheap "already
// this" check of its own, so only pay that cost once per renderer/context,
// not a static C++ flag that could straddle more than one context.
const compiledOn = new WeakSet();
// A GPU-resident target, matching what cpp/environment.hpp radianceBuild()
// expects to draw into: half float, no depth, clamped and linear.
function atlasTarget(width, height) {
  const made = new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    format: RGBAFormat,
    depthBuffer: false,
  });
  Object.assign(made.texture, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
  });
  return made;
}
// Builds the filtered atlas for `texture` (an equirectangular DataTexture,
// or - when `cubeFace` is set - a captured cube texture) at face resolution
// `cube`, built on first use and again when the texture changes. The GPU
// passes (project onto cube faces, then GGX-filter level by level) are
// cpp/environment.hpp radianceBuild(), over the same draw ops every backend
// shares; this keeps only resource lifetime - allocating the atlas and
// scratch targets, caching by texture and version, and disposing both when
// done. One atlas layout and one filter for every environment source,
// equirectangular or cube, live or pre-filtered, the way three has one
// reflection path rather than filterProbe's separate cube-to-cube one.
function buildAtlas(renderer, texture, cube, cubeFace, blur = 0) {
  if (!Number.isFinite(cube) || cube<=0) throw RangeError("Invalid environment dimensions");
  // The roughness lookup reserves six extra 16px faces beneath the mip chain.
  cube = Math.max(16,Math.floor(cube));
  let made = built.get(renderer);
  if (!made) {
    made = new WeakMap();
    built.set(renderer, made);
  }
  let entry = made.get(texture);
  // GPU writes increment pmremVersion independently of image uploads.
  // Every renderer using this texture must observe the change.
  if (
    entry?.version === texture.version && entry.blur===blur &&
    entry.pmremVersion === texture.pmremVersion
  )
    return entry;
  entry?.target.dispose();
  const width = 3 * Math.max(cube, 16 * 7),
    height = 4 * cube;
  const atlas = atlasTarget(width, height),
    scratch = atlasTarget(width, height);
  const info = new Float32Array(4);
  // Native draws its own passes straight at the backend (bindTarget/area),
  // under the renderer's notice: give both targets their GPU resources the
  // normal way first, then put the renderer's idea of what is bound back
  // before mapping (a target can't be _map()'d while it's the current
  // one), and again after - the backend is left with the atlas bound.
  const previous = renderer.getRenderTarget(),
    face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  let ok;
  try {
    renderer.setRenderTarget(atlas);
    renderer.setRenderTarget(scratch);
    renderer.setRenderTarget(previous, face, mip);
    const srcId = renderer._map(texture),
      atlasColor = renderer._map(atlas.texture),
      scratchColor = renderer._map(scratch.texture),
      atlasFrame = renderer.targets.get(atlas).frame,
      scratchFrame = renderer.targets.get(scratch).frame;
    const firstUse = !compiledOn.has(renderer);
    ok = cubeFace
      ? renderer.backend.radianceFilterCube(
          srcId,
          atlasFrame,
          atlasColor,
          scratchFrame,
          scratchColor,
          cube,
          firstUse,
          blur,
          info,
        )
      : renderer.backend.radianceFilter(
          srcId,
          atlasFrame,
          atlasColor,
          scratchFrame,
          scratchColor,
          cube,
          firstUse,
          info,
        );
    if (ok) compiledOn.add(renderer);
    if (!ok) throw Error("Could not build the radiance atlas");
  } finally {
    renderer.setRenderTarget(previous, face, mip);
    scratch.dispose();
    if (!ok) atlas.dispose();
  }
  entry = {
    version:texture.version,pmremVersion:texture.pmremVersion,blur,
    target: atlas,
    texture: atlas.texture,
    info: Array.from(info),
    dispose: () => atlas.dispose(),
  };
  // So _lighting() can recognize this atlas's own texture directly if a
  // caller sets it as scene.environment or material.envMap. It is
  // already built, so it should be read as-is, not treated as a fresh
  // source to project and filter again.
  atlas.texture.isRadianceAtlas = true;
  atlas.texture.radianceInfo = entry.info;
  const release = ()=>{
    entry.detach();
    atlas.dispose();
  };
  entry.detach = ()=>{
    texture.removeEventListener?.("dispose",release);
    atlas.removeEventListener("dispose",entry.detach);
    if (made.get(texture)===entry) made.delete(texture);
  };
  atlas.addEventListener("dispose",entry.detach);
  texture.addEventListener?.("dispose",release);
  made.set(texture, entry);
  return entry;
}
// The filtered atlas for an equirectangular scene.environment.
export function radiance(renderer, texture) {
  return buildAtlas(renderer, texture, texture.image.width / 4, false);
}
// The filtered atlas for an already-captured cube texture (PMREMGenerator's
// fromCubemap/fromScene, and a scene.environment or envMap that is a plain
// CubeTexture): same atlas, same filter, just a cube-shaped source. `blur`
// is fromScene's own sigma (background blur, in radians); a live
// scene.environment/envMap CubeTexture has none, so _lighting() leaves it 0.
export function radianceFromCube(renderer, texture, blur = 0) {
  const image = texture.image[0];
  return buildAtlas(renderer, texture, image?.image?.width ?? image?.width, true, blur);
}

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
