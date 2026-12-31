import {
  normalView, normalViewGeometry, positionViewDirection,
  float, vec2, vec3, mat3, mix, diffuseColor, metalness,
} from "./tsl-core.js";
import {surfaceProperty} from "./tsl-surface.js";
import {alphaT, anisotropyT, anisotropyB, iridescence, sheen, sheenRoughness} from "./tsl-material.js";
import {glsl,glslFn} from "./tsl-functions.js";
import solidAngle from "./shaders/solid-angle.glsl";
import dfg from "./shaders/dfg.glsl";
import eon from "./shaders/eon.glsl";

const invPi = 1/Math.PI;
export const diffuseContribution = surfaceProperty("diffuseContribution",diffuseColor.rgb.mul(metalness.oneMinus()));
export function getGeometryRoughness() {
  const delta = normalViewGeometry.dFdx().abs().max(normalViewGeometry.dFdy().abs());
  return delta.x.max(delta.y).max(delta.z);
}
export function getRoughness({roughness:value}) {
  return float(value).max(.045).add(getGeometryRoughness()).min(1);
}
export function getDistanceAttenuation({lightDistance,cutoffDistance,decayExponent}) {
  const distance = float(lightDistance), limit = float(cutoffDistance);
  const factor = distance.pow(decayExponent).max(.01).reciprocal();
  const window = distance.div(limit.max(1e-12)).pow4().oneMinus().clamp().pow2();
  return factor.mul(limit.greaterThan(0).select(window,1));
}
export function directPointLight({color,lightVector,cutoffDistance,decayExponent}) {
  const direction = vec3(lightVector);
  const strength = getDistanceAttenuation({lightDistance:direction.length(),cutoffDistance,decayExponent});
  return {lightDirection:direction.normalize(),lightColor:vec3(color).mul(strength)};
}
export function getShIrradianceAt(normal,shCoefficients) {
  const {x,y,z} = vec3(normal);
  const basis = [float(.886227),y.mul(1.023328),z.mul(1.023328),x.mul(1.023328),
    x.mul(y,.858086),y.mul(z,.858086),z.pow2().mul(.743125).sub(.247708),
    x.mul(z,.858086),x.pow2().sub(y.pow2()).mul(.429043)];
  return basis.map((w,i)=>shCoefficients.element(i).mul(w)).reduce((sum,term)=>sum.add(term));
}

export const BRDF_Lambert = ({diffuseColor})=>vec3(diffuseColor).mul(invPi);
export function F_Schlick({f0,f90,dotVH}) {
  const v = float(dotVH);
  return mix(f0,f90,v.mul(-5.55473).sub(6.98316).mul(v).exp2());
}
export function Schlick_to_F0({f,f90,dotVH}) {
  const x = float(dotVH).oneMinus().clamp();
  const tail = x.pow4().mul(x).min(.9999);
  return vec3(f).sub(tail.mul(f90)).div(tail.oneMinus());
}
export function D_GGX({alpha,dotNH}) {
  const a = float(alpha).pow2();
  return a.mul(invPi).div(float(dotNH).pow2().mul(a.sub(1)).add(1).pow2());
}
export function D_GGX_Anisotropic({alphaT,alphaB,dotNH,dotTH,dotBH}) {
  const area = float(alphaT).mul(alphaB);
  const h = vec3(float(alphaB).mul(dotTH),float(alphaT).mul(dotBH),area.mul(dotNH));
  return area.div(h.dot(h)).pow2().mul(area,invPi);
}
export function V_GGX_SmithCorrelated({alpha,dotNL,dotNV}) {
  const a = float(alpha).pow2();
  const visibility = (p,q)=>float(q).pow2().mul(a.oneMinus()).add(a).sqrt().mul(p);
  return visibility(dotNL,dotNV).add(visibility(dotNV,dotNL)).max(1e-6).reciprocal().mul(.5);
}
export function V_GGX_SmithCorrelated_Anisotropic({
  alphaT,alphaB,dotTV,dotBV,dotTL,dotBL,dotNV,dotNL,
}) {
  const projection = (t,b,n)=>vec3(float(alphaT).mul(t),float(alphaB).mul(b),n).length();
  const gv = projection(dotTV,dotBV,dotNV).mul(dotNL);
  const gl = projection(dotTL,dotBL,dotNL).mul(dotNV);
  return gv.add(gl).max(1e-6).reciprocal().mul(.5);
}
export function BRDF_GGX({lightDirection, f0, f90, roughness, f, normalView:n=normalView,
  viewDirection:v=positionViewDirection, USE_IRIDESCENCE, USE_ANISOTROPY}) {
  const l=vec3(lightDirection), h=l.add(v).normalize();
  const alpha=float(roughness).max(.045).pow2();
  const inputs = {alpha,dotNL:n.dot(l).clamp(),dotNH:n.dot(h).clamp(),dotNV:n.dot(v).clamp()};
  let fresnel=F_Schlick({f0,f90,dotVH:v.dot(h).clamp()});
  if (USE_IRIDESCENCE) fresnel=mix(fresnel,f,iridescence);
  if (USE_ANISOTROPY) {
    Object.assign(inputs,{alphaT:alphaT.max(alpha),alphaB:alpha,
      dotTV:anisotropyT.dot(v), dotTL:anisotropyT.dot(l), dotTH:anisotropyT.dot(h),
      dotBV:anisotropyB.dot(v), dotBL:anisotropyB.dot(l), dotBH:anisotropyB.dot(h)});
    return fresnel.mul(D_GGX_Anisotropic(inputs),V_GGX_SmithCorrelated_Anisotropic(inputs));
  }
  return fresnel.mul(D_GGX(inputs),V_GGX_SmithCorrelated(inputs));
}
export function BRDF_Sheen({lightDirection}) {
  const l=vec3(lightDirection), v=positionViewDirection, h=l.add(v).normalize();
  const nl=normalView.dot(l).clamp(), nv=normalView.dot(v).clamp();
  const sin2=normalView.dot(h).clamp().pow2().oneMinus().max(1/128);
  const a=sheenRoughness.pow2().max(.0001).reciprocal();
  const d=sin2.pow(a.mul(.5)).mul(a.add(2),.5*invPi);
  return sheen.mul(d).div(nl.add(nv).sub(nl.mul(nv)).mul(4));
}
const orenNayar = glslFn(`vec3 diffuseEon(vec3 color,float sigma,float nv,float nl,float lv,bool indirect) {
  return eonReflectance(color,sigma,nv,nl,lv,indirect);
}`,[glsl(eon)]);
export function BRDF_EON({lightDirection,diffuseColor,roughness,normalView:n=normalView,
  viewDirection:v=positionViewDirection}) {
  const l=vec3(lightDirection);
  return orenNayar(diffuseColor,roughness,n.dot(v).clamp(),n.dot(l).clamp(),l.dot(v),false).mul(invPi);
}
export function EON_DirectionalAlbedo({diffuseColor,roughness,dotNV}) {
  return orenNayar(diffuseColor,roughness,dotNV,0,0,true);
}
const lookup = glslFn("vec2 sampleDFG(float sigma, float cosine) {return DFGLUT(sigma,cosine);}",[glsl(dfg)]);
export const DFGLUT = ({roughness,dotNV})=>lookup(roughness,dotNV);
export function EnvironmentBRDF({roughness,dotNV,specularColor,specularF90}) {
  const weights = DFGLUT({roughness,dotNV});
  return weights.x.mul(specularColor).add(weights.y.mul(specularF90));
}

// The LTC lookup table has 64 samples per axis. Sample at texel centres.
export function LTC_Uv({N,V,roughness}) {
  return vec2(roughness,vec3(N).dot(V).clamp().oneMinus().sqrt()).mul(63/64).add(.5/64);
}
const integratePanel=glslFn(`vec3 cpp3Panel(vec3 N,vec3 V,vec3 P,mat3 inverseLobe,
  vec3 a,vec3 b,vec3 c,vec3 d,bool volume) {
  if(dot(cross(b-a,d-a),P-a)<0.)return vec3(0.);
  mat3 transform=mat3(1.);
  if(!volume){
    vec3 axis=V-N*dot(N,V);
    if(dot(axis,axis)<1.e-10)
      axis=cross(N,abs(N.x)<.9 ? vec3(1.,0.,0.) : vec3(0.,1.,0.));
    axis=normalize(axis);
    transform=inverseLobe*transpose(mat3(axis,cross(axis,N),N));
  }
  vec3 sum=panelIntegral(normalize(transform*(a-P)),normalize(transform*(b-P)),
    normalize(transform*(c-P)),normalize(transform*(d-P)));
  return vec3(panelFactor(sum,volume ? abs(sum.z) : sum.z));
}`,[glsl(solidAngle)]);
export const LTC_Evaluate=({N,V,P,mInv,p0,p1,p2,p3})=>
  integratePanel(N,V,P,mInv,p0,p1,p2,p3,false);
export const LTC_Evaluate_Volume=({P,p0,p1,p2,p3})=>
  integratePanel(vec3(0),vec3(0),P,mat3(),p0,p1,p2,p3,true);
