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
  OrthographicCamera,
  PerspectiveCamera,
  PointLight,
  RGBAFormat,
  Scene,
} from "./core.js";
import { PlaneGeometry } from "./geometry.js";
import { ShaderMaterial, WebGLRenderTarget } from "./resources.js";
import { HalfFloatType } from "./constants.js";

const LOD_MIN = 4,
  EXTRA_LODS = 6;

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
 float extra=max(${LOD_MIN}.-mip,0.);
 mip=max(mip,${LOD_MIN}.);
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
const vertexShader = "void main(){gl_Position=vec4(position.xy,0.,1.);}";
// The direction a fragment of the level being written stands for. Each face
// overshoots by a texel so that bilinear reads stay inside it.
const direction = `uniform vec3 cell;
vec3 cellDirection(){
 vec2 at=(gl_FragCoord.xy-cell.xy)/cell.z;
 vec2 corner=floor(at);
 float face=corner.x+3.*corner.y;
 vec2 uv=((at-corner)*cell.z-1.)/(cell.z-2.)*2.-1.;
 vec3 d;
 if(face==0.)d=vec3(1.,uv.y,uv.x);
 else if(face==1.)d=vec3(-uv.x,1.,-uv.y);
 else if(face==2.)d=vec3(-uv.x,uv.y,1.);
 else if(face==3.)d=vec3(-1.,uv.y,-uv.x);
 else if(face==4.)d=vec3(-uv.x,-1.,uv.y);
 else d=vec3(uv.x,uv.y,-1.);
 return normalize(d);
}
`;
const pass = (fragmentShader, uniforms) =>
  new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });

function passes() {
  const cell = { value: [0, 0, 1] },
    radianceInfo = { value: [0, 0, 0, 1] };
  return {
    cell,
    radianceInfo,
    project: pass(
      `uniform sampler2D source;
${direction}
void main(){
 vec3 d=cellDirection();
 vec2 uv=vec2(atan(d.z,d.x)*.15915494309+.5,asin(clamp(d.y,-1.,1.))*.31830988618+.5);
 gl_FragColor=vec4(textureLod(source,uv,0.).rgb,1.);
}`,
      { source: { value: null }, cell },
    ),
    filter: pass(
      `uniform sampler2D radianceMap;
${lookup}${direction}
uniform vec2 level;
float radicalInverse(uint bits){
 bits=(bits<<16u)|(bits>>16u);
 bits=((bits&0x55555555u)<<1u)|((bits&0xAAAAAAAAu)>>1u);
 bits=((bits&0x33333333u)<<2u)|((bits&0xCCCCCCCCu)>>2u);
 bits=((bits&0x0F0F0F0Fu)<<4u)|((bits&0xF0F0F0F0u)>>4u);
 bits=((bits&0x00FF00FFu)<<8u)|((bits&0xFF00FF00u)>>8u);
 return float(bits)*2.3283064365386963e-10;
}
void main(){
 vec3 N=cellDirection();
 float alpha=level.x*level.x;
 vec3 up=abs(N.z)<.999?vec3(0.,0.,1.):vec3(1.,0.,0.);
 vec3 tangent=normalize(cross(up,N));
 vec3 bitangent=cross(N,tangent);
 vec3 sum=vec3(0.);
 float weight=0.;
 for(int i=0;i<256;i++){
  float r=sqrt(float(i)/256.);
  float phi=6.28318530718*radicalInverse(uint(i));
  vec2 t=r*vec2(cos(phi),sin(phi));
  vec3 h=normalize(vec3(alpha*t,max(0.,sqrt(max(0.,1.-dot(t,t))))));
  vec3 H=normalize(tangent*h.x+bitangent*h.y+N*h.z);
  vec3 L=normalize(H*(2.*dot(N,H))-N);
  float NdotL=max(dot(N,L),0.);
  if(NdotL>0.){sum+=radianceTexel(L,level.y)*NdotL;weight+=NdotL;}
 }
 gl_FragColor=vec4(weight>0.?sum/weight:sum,1.);
}`,
      {
        radianceMap: { value: null },
        radianceInfo,
        cell,
        level: { value: [0, 0] },
      },
    ),
    copy: pass(
      `uniform sampler2D source;
uniform vec2 texel;
void main(){gl_FragColor=textureLod(source,gl_FragCoord.xy*texel,0.);}`,
      { source: { value: null }, texel: { value: [1, 1] } },
    ),
  };
}

const built = new WeakMap();
// The filtered atlas for an equirectangular texture, built on first use and
// again when the texture changes.
export function radiance(renderer, texture) {
  let state = built.get(renderer);
  if (!state) {
    state = { ...passes(), made: new WeakMap() };
    state.quad = new Mesh(new PlaneGeometry(2, 2), state.project);
    state.quad.frustumCulled = false;
    state.camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    built.set(renderer, state);
  }
  let entry = state.made.get(texture);
  if (entry?.version === texture.version) return entry;
  entry?.target.dispose();
  const cube = texture.image.width / 4,
    lodMax = Math.log2(cube),
    width = 3 * Math.max(cube, 16 * 7),
    height = 4 * cube;
  const target = () => {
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
  };
  const atlas = target(),
    scratch = target();
  const info = [1 / width, 1 / height, lodMax, 1];
  const sizes = [];
  for (let i = 0, lod = lodMax; i < lodMax - LOD_MIN + 1 + EXTRA_LODS; i++) {
    sizes.push(2 ** lod);
    if (lod > LOD_MIN) lod--;
  }
  const previous = renderer.getRenderTarget(),
    face = renderer.getActiveCubeFace(),
    autoClear = renderer.autoClear;
  renderer.autoClear = false;
  const draw = (to, material, lod) => {
    const size = sizes[lod],
      x = 3 * size * Math.max(0, lod - lodMax + LOD_MIN),
      y = 4 * (cube - size);
    state.cell.value = [x, y, size];
    to.viewport.set(x, y, 3 * size, 2 * size);
    state.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(state.quad, state.camera);
  };
  try {
    state.radianceInfo.value = info;
    state.project.uniforms.source.value = texture;
    draw(atlas, state.project, 0);
    const { filter, copy } = state,
      last = sizes.length - 1;
    filter.uniforms.radianceMap.value = atlas.texture;
    copy.uniforms.source.value = scratch.texture;
    copy.uniforms.texel.value = [1 / width, 1 / height];
    for (let lod = 1; lod <= last; lod++) {
      // Each level adds only the blur its predecessor lacks.
      const wanted = lod / last,
        had = (lod - 1) / last;
      filter.uniforms.level.value = [
        Math.sqrt(wanted * wanted - had * had) * wanted * 1.25,
        lodMax - (lod - 1),
      ];
      draw(scratch, filter, lod);
      draw(atlas, copy, lod);
    }
  } finally {
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous, face);
    scratch.dispose();
  }
  entry = {
    version: texture.version,
    target: atlas,
    texture: atlas.texture,
    info,
  };
  texture.addEventListener?.("dispose", () => atlas.dispose());
  state.made.set(texture, entry);
  return entry;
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
