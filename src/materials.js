import { NormalBlending } from "./constants.js";
import coverage from "./shaders/coverage.glsl";
import solidAngle from "./shaders/solid-angle.glsl";
import panelLight from "./shaders/area-light.glsl";
import probeLight from "./shaders/probe-light.glsl";
import toneFunctions from "./shaders/tonemapping.glsl";
import { subgroupExtensions } from "./subgroup-extensions.js";
import { toneName } from "./tone-functions.js";
// One shader template for every backend. Preserve Three's insertion points so
// game materials can inject code and retain live references to their uniforms.
import dfg from "./shaders/dfg.glsl";
import eon from "./shaders/eon.glsl";
import { radiancePars } from "./environment.js";
import { Node, vec3, vec4, positionView, normalView, sRGBTransferEOTF, texture, compileNodes, toneMappingExposure, output as surfaceOutput } from "./tsl.js";
import { prepareSurfaceFields } from "./tsl-surface.js";
import { lightingSurface, overridesHook } from "./node-mixin.js";
import { shaderDefaults, shaderInterface } from "./shader-interface.js";
import { cascadeShader } from "./cascade-shader.js";
import { mappedFragment, replacedMaps, vertexMaps, classicEnvironment } from "./material-maps.js";
import { clipShader } from "./clipping.js";
import { morphVertex, vertexColors } from "./morph.js";
import { previousVertex } from "./previous-pose.js";
import { instanceTransform } from "./deform-shader.js";
import { Vector4 } from "./spatial.js";
import { ShaderChunk } from "./core.js";
const vertex = `
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tint;
layout(location=3) in vec2 uv;
#include <fog_pars_vertex>
#include <color_pars_vertex>
#include <common>
#include <batching_pars_vertex>
void main(){
 vertexTint=mix(vec3(1.),tint,mod(sun.w,2.));
 #include <uv_vertex>
 #include <color_vertex>
 #include <batching_vertex>
 #include <beginnormal_vertex>
 #include <morphnormal_vertex>
 #include <skinbase_vertex>
 #include <skinnormal_vertex>
 #include <defaultnormal_vertex>
 #include <normal_vertex>
 #include <begin_vertex>
 #include <morphtarget_vertex>
 #include <skinning_vertex>
 #include <displacementmap_vertex>
 #include <project_vertex>
 #include <clipping_planes_vertex>
 vViewPosition=-mvPosition.xyz;
 #include <worldpos_vertex>
 #include <shadowmap_vertex>
 #include <fog_vertex>
 viewNormal=normalMatrix*objectNormal;
 baseUV=vMapUv;
}`;
// The one place fragments read a draw's own matrix.
const volumeScale =
  "vec3 scale=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz));";
const fragment = `
#include <common>
#include <color_pars_fragment>
layout(location=0) out vec4 resultColor;
vec3 toSRGB(vec3 x){
 x=max(x,vec3(0.));
 return mix(12.92*x,1.055*pow(x,vec3(1./2.4))-.055,step(vec3(.0031308),x));
}
// Correlated Smith visibility and GGX distribution. Light intensities in
// the draw block already include the reciprocal pi for Lambertian diffuse.
${dfg}
float fresnelWeight(float vh){return exp2((-5.55473*vh-6.98316)*vh);}
vec3 specularBRDF(vec3 f0,float rough,float nl,float nv,float nh,float vh){
 float alpha=rough*rough, a2=alpha*alpha;
 float denominator=nh*nh*(a2-1.)+1.;
 float distribution=a2/(denominator*denominator);
 float visibility=.5/max(1.e-6,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 vec3 fresnel=mix(f0,vec3(1.),fresnelWeight(vh));
 return fresnel*visibility*distribution;
}
// Surface state shared by every light. Mode 2 uses Lambert diffuse, optionally with Phong highlights. Mode 3 is toon.
vec3 sN,sV,sAlbedo,sF0,sSpecular,sScatter;
#ifdef USE_DIFFUSEROUGHNESS
float sDiffuseRoughness;
vec3 sBase;
float sDiffuseAmount;
#endif
float sRough,sF90,sNV,sMode;
#ifdef USE_SSS
vec3 scatterTint;
float scatterDistortion,scatterAmbient,scatterAttenuation,scatterPower,scatterScale;
#endif
#ifdef USE_PHONG
vec3 sPhong;
float sShininess,sStrength;
#endif
// Three's names for the light a surface receives and reflects. Its colours
// leave out the reciprocal pi which the draw block and shade() include.
struct IncidentLight {vec3 color;vec3 direction;bool visible;};
struct DirectionalLight {vec3 direction;vec3 color;};
struct ReflectedLight {vec3 directDiffuse;vec3 directSpecular;vec3 indirectDiffuse;vec3 indirectSpecular;};
ReflectedLight reflectedLight=ReflectedLight(vec3(0.),vec3(0.),vec3(0.),vec3(0.));
#ifndef RECIPROCAL_PI
#define RECIPROCAL_PI 0.3183098861837907
#endif
#define RE_Direct(light,at,facing,view,coatFacing,surface,reflected) shade((light).direction,(light).color*RECIPROCAL_PI)
#define RE_IndirectDiffuse
void getDirectionalLightInfo(DirectionalLight source,out IncidentLight light){
 light.color=source.color;
 light.direction=source.direction;
 light.visible=true;
}
#ifdef USE_CLEARCOAT
#define clearcoatSpecularDirect lightCoat
vec3 sCoatN,lightCoat=vec3(0.),clearcoatSpecularIndirect=vec3(0.);
float sCoatRough;
#endif
#ifdef USE_SHEEN
vec3 sSheen,lightSheen=vec3(0.);
float sSheenRough;
float sheenAlbedo(vec3 n,vec3 v,float r){
 float nv=clamp(dot(n,v),0.,1.),r2=r*r,inv=1./(r+.1);
 float a=-1.9362+r*1.0678+r2*.4573-inv*.8469;
 float b=-.6014+r*.5538-r2*.4670-inv*.1255;
 return clamp(exp(a*nv+b),0.,1.);
}
#endif
#ifdef USE_ANISOTROPY
vec3 sT,sB;
float sAlphaT;
#endif
#ifdef USE_IRIDESCENCE
vec3 sIridescence;
float sIridescenceAmount;
vec3 schlick(vec3 f0,float cosine){float w=fresnelWeight(cosine);return f0*(1.-w)+w;}
vec3 schlickToF0(vec3 f,float cosine){
 float x=clamp(1.-cosine,0.,1.),x2=x*x,x5=clamp(x*x2*x2,0.,.9999);
 return (f-vec3(x5))/(1.-x5);
}
vec3 iridescenceSensitivity(float OPD,vec3 shift){
 float phase=6.283185307179586*OPD*1.e-9;
 const vec3 val=vec3(5.4856e-13,4.4201e-13,5.2481e-13);
 const vec3 pos=vec3(1.6810e+06,1.7953e+06,2.2084e+06);
 const vec3 var=vec3(4.3278e+09,9.3046e+09,6.6121e+09);
 vec3 xyz=val*sqrt(6.283185307179586*var)*cos(pos*phase+shift)*exp(-phase*phase*var);
 xyz.x+=9.7470e-14*sqrt(6.283185307179586*4.5282e+09)*cos(2.2399e+06*phase+shift.x)*exp(-4.5282e+09*phase*phase);
 xyz/=1.0685e-7;
 return mat3(3.2404542,-.9692660,.0556434,-1.5371385,1.8760108,-.2040259,-.4985314,.0415560,1.0572252)*xyz;
}
vec3 evalIridescence(float outsideIOR,float eta2,float cosTheta1,float thickness,vec3 baseF0){
 float filmIOR=mix(outsideIOR,eta2,smoothstep(0.,.03,thickness));
 float ratio=outsideIOR/filmIOR;
 float cosTheta2Sq=1.-ratio*ratio*(1.-cosTheta1*cosTheta1);
 if(cosTheta2Sq<0.)return vec3(1.);
 float cosTheta2=sqrt(cosTheta2Sq);
 float r0=(filmIOR-outsideIOR)/(filmIOR+outsideIOR);
 float w=fresnelWeight(cosTheta1);
 float R12=r0*r0*(1.-w)+w,T121=1.-R12;
 float phi21=filmIOR<outsideIOR?0.:3.141592653589793;
 vec3 root=sqrt(clamp(baseF0,0.,.9999));
 vec3 baseIOR=(1.+root)/(1.-root);
 vec3 r1=(baseIOR-filmIOR)/(baseIOR+filmIOR);
 vec3 R23=schlick(r1*r1,cosTheta2);
 vec3 phi23=mix(vec3(0.),vec3(3.141592653589793),lessThan(baseIOR,vec3(filmIOR)));
 float OPD=2.*filmIOR*thickness*cosTheta2;
 vec3 phi=vec3(phi21)+phi23;
 vec3 R123=clamp(R12*R23,1.e-5,.9999),r123=sqrt(R123);
 vec3 Rs=T121*T121*R23/(1.-R123);
 vec3 I=R12+Rs,Cm=Rs-T121;
 for(int m=1;m<=2;m++){
  Cm*=r123;
  I+=Cm*2.*iridescenceSensitivity(float(m)*OPD,float(m)*phi);
 }
 return max(I,vec3(0.));
}
#endif
// Adds one light. Radiance carries colour, attenuation and shadowing.
void shade(vec3 L,vec3 radiance){
#ifdef USE_SSS
 // Thin surfaces scatter light from the far side towards the viewer.
 // Restore radiance before the common Lambertian 1/pi normalization.
 vec3 incident=L+sN*scatterDistortion;
 float transmitted=clamp(-dot(incident,sV)/max(length(incident),1.e-7),0.,1.);
 float scatter=pow(transmitted,scatterPower)*scatterScale+scatterAmbient;
 reflectedLight.directDiffuse+=radiance*scatterTint*(PI*scatterAttenuation*scatter);
#endif
 if(sMode==3.){
  float band=dot(sN,L)*.5+.5,soft=fwidth(band)*.5;
  reflectedLight.directDiffuse+=radiance*sAlbedo*mix(.7,1.,smoothstep(.7-soft,.7+soft,band));
  return;
 }
 float nl=clamp(dot(sN,L),0.,1.);
 vec3 irradiance=nl*radiance;
 if(sMode==2.){
  reflectedLight.directDiffuse+=irradiance*sAlbedo;
#ifdef USE_PHONG
  vec3 halfway=normalize(L+sV);
  float cosH=clamp(dot(sN,halfway),0.,1.);
  float weight=fresnelWeight(clamp(dot(sV,halfway),0.,1.));
  float lobe=(.5*sShininess+1.)*pow(cosH,sShininess);
  reflectedLight.directSpecular+=irradiance*mix(sPhong,vec3(1.),weight)*(.25*sStrength*lobe);
#endif
  return;
 }
 vec3 H=normalize(L+sV);
 float nh=clamp(dot(sN,H),0.,1.),vh=clamp(dot(sV,H),0.,1.);
#ifdef USE_SHEEN
 {
  float inv=1./max(sSheenRough*sSheenRough,1.e-4);
  float lobe=(2.+inv)*pow(max(1.-nh*nh,.0078125),inv*.5)*.5;
  lightSheen+=irradiance*sSheen*lobe/(4.*(nl+sNV-nl*sNV));
  irradiance*=1.-max(sSheen.r,max(sSheen.g,sSheen.b))*max(sheenAlbedo(sN,sV,sSheenRough),sheenAlbedo(sN,L,sSheenRough));
 }
#endif
#ifdef USE_CLEARCOAT
 {
  float cl=clamp(dot(sCoatN,L),0.,1.);
  lightCoat+=cl*radiance*specularBRDF(vec3(.04),sCoatRough,cl,clamp(dot(sCoatN,sV),0.,1.),clamp(dot(sCoatN,H),0.,1.),vh);
 }
#endif
 float w=fresnelWeight(vh),alpha=sRough*sRough;
 vec3 F=sF0*(1.-w)+sF90*w;
#ifdef USE_IRIDESCENCE
 F=mix(F,sIridescence,sIridescenceAmount);
#endif
#ifdef USE_ANISOTROPY
 float gv=nl*length(vec3(sAlphaT*dot(sT,sV),alpha*dot(sB,sV),sNV));
 float gl=sNV*length(vec3(sAlphaT*dot(sT,L),alpha*dot(sB,L),nl));
 float visibility=.5/max(gv+gl,1.e-6);
 float a2=sAlphaT*alpha;
 vec3 q=vec3(alpha*dot(sT,H),sAlphaT*dot(sB,H),a2*nh);
 float w2=a2/dot(q,q),distribution=a2*w2*w2;
#else
 float a2=alpha*alpha,denominator=nh*nh*(a2-1.)+1.;
 float distribution=a2/(denominator*denominator);
 float visibility=.5/max(1.e-6,nl*sqrt(sNV*sNV*(1.-a2)+a2)+sNV*sqrt(nl*nl*(1.-a2)+a2));
#endif
 vec3 diffuseLobe=sAlbedo;
#ifdef USE_DIFFUSEROUGHNESS
 diffuseLobe=sDiffuseAmount*eonReflectance(sBase,sDiffuseRoughness,sNV,nl,dot(L,sV),false);
#endif
 reflectedLight.directDiffuse+=irradiance*diffuseLobe*(1.-(sSpecular*(1.-w)+sF90*w));
 reflectedLight.directSpecular+=irradiance*F*visibility*distribution*sScatter;
}
void main(){
 #include <clipping_planes_fragment>
 #include <logdepthbuf_fragment>
 vec4 diffuseColor=materialColor*vec4(vertexTint,1.)*texture(baseMap,baseUV);
 #include <map_fragment>
 float metalness=ambient.w;
 vec3 totalEmissiveRadiance=emission.rgb;
 float roughness=emission.w;
 float indirectAO=1.;
 float clearcoat=coating.y,clearcoatRoughness=coating.z;
 /*physical_inputs*/
 #include <color_fragment>
 #include <roughnessmap_fragment>
 #include <metalnessmap_fragment>
 #include <normal_fragment_begin>
 /*surface_maps*/
 #include <normal_fragment_maps>
 #include <emissivemap_fragment>
 /*node_alpha*/
 if(diffuseColor.a<options.x)discard;
 /*opaque_alpha*/
 /*node_surface*/
 vec3 rgb=diffuseColor.rgb;
 if(direction.w>.5){
   vec3 V=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition),L=direction.xyz,H=normalize(V+L);
#ifdef USE_PHONG
   sShininess=max(sShininess,.0001);
#endif
   float nl=max(dot(normal,L),0.),nv=max(dot(normal,V),0.);
   float nh=max(dot(normal,H),0.),vh=max(dot(V,H),0.);
   vec3 gradient=max(abs(dFdx(nonPerturbedNormal)),abs(dFdy(nonPerturbedNormal)));
   float geo=max(gradient.x,max(gradient.y,gradient.z));
   float rough=min(1.,max(.045,roughnessFactor)+geo);
   vec3 specularColor=vec3(coating.x);
   float specularF90=1.;
   vec3 f0=mix(vec3(coating.x),rgb,metalnessFactor);
#ifdef USE_SPECULAR
   specularColor=min(vec3(pow((ior-1.)/(ior+1.),2.))*specularTint,vec3(1.))*specularIntensity;
   specularF90=mix(specularIntensity,1.,metalnessFactor);
   f0=mix(specularColor,rgb,metalnessFactor);
#endif
   vec3 albedo=rgb*(1.-metalnessFactor);
   vec2 dfg=DFGLUT(rough,nv);
   float Ess=dfg.x+dfg.y;
   sN=normal;sV=V;sF0=f0;sSpecular=specularColor;sF90=specularF90;sRough=rough;sNV=nv;sMode=direction.w;
   sAlbedo=sMode==3.?rgb:albedo;
#ifdef USE_DIFFUSEROUGHNESS
   sDiffuseRoughness=clamp(sDiffuseRoughness,0.,1.);
   sBase=rgb;sDiffuseAmount=1.-metalnessFactor;
   sAlbedo=albedo=sDiffuseAmount*eonReflectance(rgb,sDiffuseRoughness,nv,0.,0.,true);
#endif
   sScatter=1.+f0*(1./Ess-1.);
   vec3 scatterF0=specularColor;
   // The metal's reflectance and the normal environment reflections bend to.
   vec3 scatterMetal=rgb;
   vec3 envNormal=normal;
#ifdef USE_CLEARCOAT
   clearcoat=clamp(clearcoat,0.,1.);
   sCoatN=nonPerturbedNormal;
   sCoatRough=min(1.,max(.045,clearcoatRoughness)+geo);
#endif
#ifdef USE_SHEEN
   sSheen=sheen;sSheenRough=sheenRoughness;
#endif
#ifdef USE_IRIDESCENCE
   {
    vec3 dielectric=evalIridescence(1.,iridescenceIOR,nv,iridescenceThickness,specularColor);
    vec3 metallic=evalIridescence(1.,iridescenceIOR,nv,iridescenceThickness,rgb);
    sIridescence=mix(dielectric,metallic,metalnessFactor);
    sIridescenceAmount=iridescence;
    scatterF0=mix(specularColor,schlickToF0(dielectric,nv),iridescence);
    scatterMetal=mix(rgb,schlickToF0(metallic,nv),iridescence);
   }
#endif
#ifdef USE_ANISOTROPY
   {
    vec2 along=anisotropy;
    float amount=length(along);
    if(amount==0.)along=vec2(1.,0.);else{along/=amount;amount=clamp(amount,0.,1.);}
    sAlphaT=mix(rough*rough,1.,amount*amount);
    vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition);
    vec2 ux=dFdx(baseUV),uy=dFdy(baseUV);
    vec3 a=cross(py,normal),b=cross(normal,px);
    vec3 T=a*ux.x+b*uy.x,B=a*ux.y+b*uy.y;
    float scale=max(dot(T,T),dot(B,B));
    scale=scale==0.?0.:inversesqrt(scale);
    T*=scale;B*=scale;
    sT=T*along.x+B*along.y;sB=B*along.x-T*along.y;
    envNormal=normalize(mix(normalize(cross(cross(sB,V),sB)),normal,pow(1.-amount*(1.-rough),4.)));
   }
#endif
   // Energy the specular lobe takes from ambient diffuse, with multiple scattering.
   vec3 single=scatterF0*dfg.x+specularF90*dfg.y;
   vec3 average=scatterF0+(1.-scatterF0)*.047619;
   vec3 ambientWeight=sMode>=2.?vec3(1.):1.-single-single*average*(1.-Ess)/(1.-(1.-Ess)*average);
   vec3 indirect=ambient.rgb;
   #include <lights_fragment_begin>
   #include <lights_fragment_maps>
   #include <lights_fragment_end>
   #include <aomap_fragment>
   vec3 diffuseLight=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;
#ifdef USE_TRANSMISSION
   {
    mat3 toWorld=transpose(mat3(viewMatrix));
    ${volumeScale}
    vec3 ray=normalize(toWorld*refract(-V,normal,1./ior))*thickness*scale;
    vec4 clip=projection*vec4(mat3(viewMatrix)*ray-vViewPosition,1.);
    float lod=log2(float(textureSize(transmissionMap,0).x))*rough*clamp(ior*2.-2.,0.,1.);
    vec4 behind=backdropSample(clip.xy/clip.w*.5+.5,lod);
    vec3 transmittance=albedo;
    if(attenuationDistance!=0.)transmittance*=exp(log(attenuationColor)/attenuationDistance*length(ray));
    vec3 through=(1.-(sSpecular*dfg.x+sF90*dfg.y))*transmittance*behind.rgb;
    diffuseLight=mix(diffuseLight,through,transmission);
   }
#endif
   rgb=diffuseLight+reflectedLight.directSpecular+reflectedLight.indirectSpecular;
#ifdef USE_CLEARCOAT
   rgb=rgb*(1.-clearcoat*(.04+.96*fresnelWeight(clamp(dot(sCoatN,V),0.,1.))))+(lightCoat+clearcoatSpecularIndirect)*clearcoat;
#endif
#ifdef USE_SHEEN
   rgb+=lightSheen;
#endif
   rgb+=totalEmissiveRadiance;
 }
 vec3 outgoingLight=rgb;
 #include <opaque_fragment>
 rgb=outgoingLight;
 #include <fog_fragment>
 resultColor=vec4(sun.w>=2.?rgb:toSRGB(rgb),diffuseColor.a);
 #include <dithering_fragment>
}`;
// What the anchors above stand for once hooks have seen them. The lights
// themselves are ShaderChunk.lights_fragment_begin, which hooks may edit.
const normalBegin = flat => `float faceDirection=gl_FrontFacing?1.:-1.;
 vec3 normal=${flat ? "normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)))" : "normalize(viewNormal)*faceDirection"};
 vec3 nonPerturbedNormal=normal;
 /*surface_frame*/`;
const environmentLight = `
#ifdef USE_RADIANCE
   mat3 envWorld=transpose(mat3(viewMatrix));
   iblIrradiance+=radianceSample(envWorld*normal,1.)*(radianceInfo.w*PI);
#ifdef RE_IndirectSpecular
   radiance+=radianceSample(envWorld*normalize(mix(reflect(-V,envNormal),envNormal,pow(rough,4.))),rough)*radianceInfo.w;
#endif
#ifdef USE_CLEARCOAT
   clearcoatRadiance+=radianceSample(envWorld*normalize(mix(reflect(-V,sCoatN),sCoatN,pow(sCoatRough,4.))),sCoatRough)*radianceInfo.w;
#endif
#endif
   /*environment*/`;
const reflectedIndirect = `
#ifndef RE_IndirectSpecular
   irradiance+=iblIrradiance;
#endif
   indirect=irradiance*RECIPROCAL_PI;
   vec3 indirectDiffuse=sAlbedo*indirect*ambientWeight,indirectSpecular=vec3(0.);
#ifdef RE_IndirectSpecular
   vec3 envIrradiance=iblIrradiance*RECIPROCAL_PI;
   {
    // Single and multiple scattering, for the dielectric and the metal, so a
    // rough metal's missing energy returns to its own blurred reflection.
    float Ems=1.-Ess;
    vec3 multi=single*average/(1.-Ems*average)*Ems;
    vec3 metalSingle=scatterMetal*dfg.x+specularF90*dfg.y;
    vec3 metalAverage=scatterMetal+(1.-scatterMetal)*.047619;
    vec3 metalMulti=metalSingle*metalAverage/(1.-Ems*metalAverage)*Ems;
    indirectSpecular=radiance*mix(single,metalSingle,metalnessFactor)+envIrradiance*mix(multi,metalMulti,metalnessFactor);
    indirectDiffuse+=albedo*(1.-single-multi)*envIrradiance;
   }
#ifdef USE_CLEARCOAT
   {
    vec2 coatDfg=DFGLUT(sCoatRough,clamp(dot(sCoatN,V),0.,1.));
    clearcoatSpecularIndirect+=clearcoatRadiance*(.04*coatDfg.x+coatDfg.y);
   }
#endif
#ifdef USE_SHEEN
   {
    float cover=sheenAlbedo(normal,V,sheenRoughness);
    float kept=1.-max(sheen.r,max(sheen.g,sheen.b))*cover;
    indirectDiffuse*=kept;
    indirectSpecular*=kept;
    lightSheen+=(indirect+envIrradiance)*sheen*cover*indirectAO;
   }
#endif
#endif
   reflectedLight.indirectDiffuse+=indirectDiffuse*indirectAO;
   reflectedLight.indirectSpecular+=indirectSpecular*indirectAO;`;
// Three's order puts the bind pose at begin_vertex and the skinned one after
// skinning_vertex. Hooks may move either. The deforming code reads the marks.
const hookedVertexAnchors = {
  morphnormal_vertex:"/*morph_normal*/", skinnormal_vertex:"/*skin_normal*/",
  defaultnormal_vertex:"vec3 transformedNormal=normalMatrix*objectNormal;", normal_vertex:"viewNormal=transformedNormal;",
  morphtarget_vertex:"/*morph_position*/", skinning_vertex:"/*skin_position*/",
};
// A batch's matrix is already part of modelMatrix, as it is for its items.
const plainAnchors=/#include\s*<(?:batching_(?:pars_)?vertex|(?:morphnormal|skinbase|skinnormal|defaultnormal|normal|morphtarget|skinning|displacementmap|shadowmap)_vertex|dithering_fragment)>/g;

const defaultFog = `
 if(options.z>0.)gl_FragColor.rgb=mix(gl_FragColor.rgb,fog.rgb,1.-exp(-options.z*options.z*vViewPosition.z*vViewPosition.z));
 else if(options.y>fog.w)gl_FragColor.rgb=mix(gl_FragColor.rgb,fog.rgb,smoothstep(fog.w,options.y,vViewPosition.z));`;
// Render the same distance fog inside a node output graph so a subclass
// can use the result of super.setupFog() in another operation.
const distanceFog=new Node("vec4",[],()=>`vec4(mix(nodeOutput.rgb,fog.rgb,
  options.z>0. ? 1.-exp(-options.z*options.z*vViewPosition.z*vViewPosition.z) :
  options.y>fog.w ? smoothstep(fog.w,options.y,vViewPosition.z) : 0.),nodeOutput.a)`);
const projection = `
 vec4 mv=modelView*vec4(transformed,1.);
 gl_Position=projection*mv;
 gl_PointSize=options.w;
 vec4 mvPosition=mv;`;

// Keep the real model matrix for TSL position, rotation and scale inputs.
// The aligned quad is offset in view space, regardless of parent rotation.
function spriteProjection({positionNode,rotationNode,scaleNode}={}) {
  return `
 vec4 mv=modelView*vec4(${positionNode ?? "vec3(0.)"},1.);
 vec2 spriteScale=vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));
 ${scaleNode ? "spriteScale*="+scaleNode+";" : ""}
 if(extra[3].w==0.&&!isOrthographic) spriteScale*=-mv.z;
 vec2 aligned=(position.xy+vec2(.5)-extra[3].yz)*spriteScale;
 float turn=${rotationNode ?? "extra[3].x"};
 float ca=cos(turn),sa=sin(turn);
 mv.xy+=mat2(ca,sa,-sa,ca)*aligned;
 gl_Position=projection*mv;
 gl_PointSize=1.;
 vec4 mvPosition=mv;`;
}

export const drawFloats = 256;
// How a program receives the copies of an InstancedMesh. Plain meshes have
// none. Otherwise the draw block holds one copy, or attributes hold them all.
export const Plain = 0,
  OneCopy = 1,
  AllCopies = 2;
// The block then describes the whole mesh. These names add the copy to it, so
// the rest of the shader reads the same either way.
const allCopies = {
  vertex: `layout(location=11) in mat4 instanceMatrix;
layout(location=15) in vec3 copyColor;
flat out vec3 copyTint;
mat4 copyNormalMatrix(){
 mat3 m=mat3(instanceMatrix),c=mat3(cross(m[1],m[2]),cross(m[2],m[0]),cross(m[0],m[1]));
 float volume=dot(m[0],c[0]);
 return mat4(mat3(meshNormalMatrix)*c/(volume==0.?1.:volume));
}
#define modelView (meshModelView*instanceMatrix)
#define normalMatrix copyNormalMatrix()
#define modelMatrix (objectToWorld*instanceMatrix)
#define materialColor vec4(meshColor.rgb*copyColor,meshColor.a)
`,
  fragment: `flat in vec3 copyTint;
#define materialColor vec4(meshColor.rgb*copyTint,meshColor.a)
`,
};
function sources(shader, copies) {
  const all = copies === AllCopies;
  const header =
    `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp samplerCube;
layout(std140) uniform Draw {
 mat4 projection,${all ? "meshModelView,meshNormalMatrix" : "modelView,normalMatrix"};
 vec4 ${all ? "meshColor" : "materialColor"},emission,ambient,sun,direction,fog,options,coating;
 mat4 ${all ? "objectToWorld" : "modelMatrix"};
 vec4 extra[8];
 ${all ? "vec4 reserved[32];" : "mat4 instanceMatrix,objectToWorld; vec4 reserved[24];"}
};\n` + (copies ? "#define USE_INSTANCING\n" : "");
  const attributes = [];
  function stage(text, vert) {
    text = text.replace(/#include\s*<packing>/g, () => ShaderChunk.packing);
    // Built-ins have already combined geometry and copy tints. Keep their
    // hook anchors available, and expand the chunks for user shaders.
    text = text.replace(/#include\s*<(color_(?:pars_)?(?:vertex|fragment))>/g,
      (_,key) => shader.custom ? ShaderChunk[key] : "");
    if (shader.custom && !/\bvec3\s+(?:inverseT|t)ransformDirection\s*\(/.test(text))
      text = text.replace("#include <common>", () => ShaderChunk.common);
    const io = vert ? "out" : "in";
    const varying = (type, name) => `${io} ${type} ${name};`;
    if (!shader.custom)
      text = text.replace(/\bnormalMatrix\b/g, "mat3(normalMatrix)");
    if (!shader.custom) {
      if (!vert) text = text.replace(/\bvMapUv\b/g, "baseUV");
      text = text
        .replace(/\bmap\b/g, "baseMap")
        .replace(/\bvColor\b/g, "vertexTint")
        .replace(/\bvNormal\b/g, "viewNormal")
        .replace(/\bNUM_DIR_LIGHTS\b/g, "1")
        .replace(/directionalLights\[0\]\.direction/g, "direction.xyz")
        .replace(/\bdirectionalLights\s*\[\s*0\s*\]/g, "DirectionalLight(direction.xyz,sun.rgb*PI)");
    }
    // The draw transform already folds in the instance. Shaders that apply it
    // themselves need the original object and instance separately.
    if (copies && vert && text.includes("instanceMatrix"))
      text = text
        .replace(/\bmodelMatrix\b/g, "objectToWorld")
        .replace(/\bmodelViewMatrix\b/g, "(viewMatrix*objectToWorld)");
    // A hook may request the base model matrix to compose its own copy.
    // The world-space shadow varying still needs the full draw transform.
    if (vert) text=text.replaceAll("cpp3DrawModel","modelMatrix");
    if (!shader.custom)
      text = text.replace(/\bmodelViewMatrix\b/g, "modelView")
        .replace(/\bprojectionMatrix\b/g, "projection");
    const log = shader.logDepth;
    if (!vert) text = text.replaceAll("#include <premultiplied_alpha_fragment>",
      shader.premultiplied ? "gl_FragColor.rgb*=gl_FragColor.a;" : "");
    if (!vert && text.includes("#include <colorspace_fragment>")) {
      text =
        fragment.slice(
          fragment.indexOf("vec3 toSRGB"),
          fragment.indexOf("// Correlated"),
        ) +
        text.replaceAll(
          "#include <colorspace_fragment>",
          "if(sun.w<2.)gl_FragColor.rgb=toSRGB(gl_FragColor.rgb);",
        );
    }
    if (!vert && /#include <tonemapping(_pars)?_fragment>/.test(text)) {
      const fn = toneName[shader.toneMapping];
      const exposure = "uniform float toneMappingExposure;\n" + (fn ?
        "#define TONE_MAPPING\n#define toneMapping " + fn + "\n" : "");
      text = exposure + toneFunctions.replace(/\bexposure\b/g, "toneMappingExposure") + text
        .replaceAll("#include <tonemapping_pars_fragment>", "")
        .replaceAll("#include <tonemapping_fragment>",
          fn ? "gl_FragColor.rgb="+fn+"(gl_FragColor.rgb);" : "");
    }
    const depthWrite =
      "gl_FragDepth=isOrthographic?gl_FragCoord.z:log2(max(1.e-6,vFragDepth))*logDepthBufFC*.5;";
    text = text
      .replace(
        /#include <logdepthbuf_pars_vertex>/g,
        log ? "varying float vFragDepth;" : "",
      )
      .replace(
        /#include <logdepthbuf_pars_fragment>/g,
        log ? "varying float vFragDepth; uniform float logDepthBufFC;" : "",
      )
      .replace(
        /#include <logdepthbuf_vertex>/g,
        log ? "vFragDepth=1.+gl_Position.w;" : "",
      )
      .replace(/#include <logdepthbuf_fragment>/g, log ? depthWrite : "");
    if (log && !shader.custom)
      text = vert
        ? "varying float vFragDepth;\n" +
          text.replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nvFragDepth=1.+gl_Position.w;",
          )
        : "varying float vFragDepth; uniform float logDepthBufFC;\n" + text;
    const shared = shader.custom
      ? ""
      : ["viewNormal", "vViewPosition", "vertexTint", "baseUV"]
          .map((name) => varying(name === "baseUV" ? "vec2" : "vec3", name))
          .join("\n");
    const sampler = vert || (shader.custom && !/\b(baseMap|tDiffuse)\b/.test(text))
      ? "" : "uniform sampler2D baseMap;\n";
    if (vert)
      text = text.replace(
        /attribute\s+(float|vec[234])\s+(\w+)\s*;/g,
        (_, type, name) => {
          const slot = attributes.length,
            size = type === "float" ? 1 : Number(type[3]);
          if (slot >= 12) throw Error("Too many shader attributes");
          attributes.push({ name, size });
          return `layout(location=${4 + slot}) in ${type} ${name};`;
        },
      );
    if (shader.custom) {
      const prefix = vert
        ? vertex.slice(0, vertex.indexOf("#include")).replace(
            "in vec3 tint;", shader.vertexColors && !shader.rgbaAttribute ? "in vec3 color;" : "in vec3 tint;",
          )
        : shader.declaresOutput ? "" : "layout(location=0) out vec4 resultColor;\n";
      const defines = Object.entries(shader.defines ?? {})
        .filter(([, v]) => v !== false)
        .map(([k, v]) => "#define " + k + " " + v + "\n")
        .join("");
      text =
        prefix +
        defines +
        text
          .replace(
            /uniform\s+sampler2D\s+tDiffuse\s*;/g,
            "\n#define tDiffuse baseMap\n",
          )
          .replace(/\bnormalMatrix\b/g, "mat3(normalMatrix)")
          .replace(/\bprojectionMatrix\b/g, "projection")
          .replace(/\bmodelViewMatrix\b/g, "modelView")
          .replace(/\bgl_FragColor\b/g, "resultColor")
          .replace(/\btexture2D\b/g, "texture");
    }
    text = text
      .replace(/\btexture2D\b/g, "texture")
      .replace(/\btextureCube\b/g, "texture");
    let body = text.replace(
      /varying\s+((?:(?:low|medium|high)p\s+)?(?:[iub]?vec[234]|mat[234]|float|uint|int))\s+([^;]+);/g,
      (_, type, names) =>
        names
          .split(",")
          .map((name) => varying(type, name.trim()))
          .join("\n"),
    );
    if (all && vert)
      body =
        body.replace(/void\s+main\s*\(/g, "void copyMain(") +
        "\nvoid main(){copyTint=copyColor;copyMain();}";
    const prefix =
      header +
      (all ? allCopies[vert ? "vertex" : "fragment"] : "") +
      (vert && shader.skinned ? "#define USE_SKINNING\n" : "") +
      (vert && copies ? "#define cpp3InstanceTransform instanceMatrix\n" : "") +
      (vert && shader.instanceColor ? "#define USE_INSTANCING_COLOR\n#define instanceColor " +
        (all ? "copyColor" : "(extra[1].yzw)") + "\n" : "") +
      (shader.rgbaAttribute ? "#define USE_COLOR_ALPHA\n" : "") +
      ((!vert && shader.instanceColor || shader.vertexColors) && !shader.defines?.USE_COLOR
        ? "#define USE_COLOR 1\n" : "") +
      (vert && shader.localInstances ? "#define cpp3BaseView " +
        (all ? "meshModelView" : "(viewMatrix*objectToWorld)")+"\n#define cpp3BaseNormal "+
        (all ? "mat3(meshNormalMatrix)" : "(mat3(normalMatrix)*transpose(mat3(instanceMatrix)))")+"\n" : "") +
      (body.includes("cpp3InstanceTint") ? "#define cpp3InstanceTint " +
        (all ? (vert ? "copyColor" : "copyTint") : "extra[1].yzw") + "\n" : "") +
      "layout(std140) uniform LocalLights {vec4 lights[1024];};\n" +
      "precision highp sampler3D;\nprecision highp sampler2DArray;\n#define saturate(x) clamp(x,0.0,1.0)\n#ifndef PI\n#define PI 3.141592653589793\n#endif\n" +
      (log ? "#define USE_LOGDEPTHBUF\n" : "") +
      (shader.useFog ? "#define USE_FOG\n" : "") +
      "uniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\n" +
      shared +
      "\n" +
      sampler;
    // Custom shaders have theirs above. STANDARD and PHYSICAL would promise
    // hooks Three's material struct, and the engine's own macros come first.
    const defines = shader.custom ? "" : Object.entries(shader.defines ?? {})
      .filter(([k, v]) => v !== false && k !== "STANDARD" && k !== "PHYSICAL" &&
        !new RegExp("#define[ \\t]+" + k + "\\b").test(prefix + body))
      .map(([k, v]) => "#define " + k + " " + v + "\n")
      .join("");
    return (
      prefix +
      defines +
      body
        .replace("#include <uv_vertex>", "vec2 vMapUv=uv;")
        .replace("#include <project_vertex>", shader.project ?? projection)
        .replace("#include <worldpos_vertex>", "vec4 worldPosition="+(shader.localInstances ? "objectToWorld" : "modelMatrix")+"*vec4(transformed,1.);")
        .replace(
          /#include <(common|opaque_fragment|uv_vertex|begin_vertex|color_fragment|roughnessmap_fragment|metalnessmap_fragment|normal_fragment_maps|emissivemap_fragment)>/g,
          "",
        )
    );
  }
  const vs = stage(shader.vertexShader, true),
    fs = stage(shader.fragmentShader, false);
  return { vs, fs, attributes };
}

// Lambert and Phong take ambient light from the scene's environment, too.
// Their own envMap is a plain reflection instead, see material-maps.js.
export const environmentLit = m => m.isMeshStandardMaterial ||
  (m.isMeshLambertMaterial || m.isMeshPhongMaterial) && !m.isNodeMaterial && !m.envMap;
// Optional lobes compile in only for materials that use them.
function features(m) {
  const on = (key) => (m[key] ?? 0) > 0 || !!m[key + "Node"];
  const list = ["clearcoat", "sheen", "iridescence", "anisotropy", "diffuseRoughness"]
    .filter(on)
    .map((key) => key.toUpperCase());
  if (m.isMeshPhongMaterial) list.push("PHONG");
  if (on("retroreflectivity")) list.push("RETROREFLECTION");
  const environment=classicEnvironment(m);
  if (environment) list.push(environment);
  if (m.thicknessColorNode) list.push("SSS");
  const tint = m.specularColor;
  if (
    m.isMeshPhysicalMaterial &&
    (m.specularColorMap || m.specularIntensityMap ||
      (m.specularIntensity ?? 1) !== 1 ||
      (tint && (tint.r !== 1 || tint.g !== 1 || tint.b !== 1)) ||
      m.iorNode ||
      m.specularIntensityNode ||
      m.specularColorNode)
  )
    list.push("SPECULAR");
  if (on("transmission")) {
    if (!list.includes("SPECULAR")) list.push("SPECULAR");
    list.push("TRANSMISSION");
  }
  return list;
}
// What lies behind a transmissive surface is read from a copy of the frame
// drawn so far, blurred by roughness through its mip chain as Three does.
const transmissionPars = `uniform highp sampler2D transmissionMap;
float bcW0(float a){return (1./6.)*(a*(a*(-a+3.)-3.)+1.);}
float bcW1(float a){return (1./6.)*(a*a*(3.*a-6.)+4.);}
float bcW2(float a){return (1./6.)*(a*(a*(-3.*a+3.)+3.)+1.);}
float bcW3(float a){return (1./6.)*(a*a*a);}
float bcG0(float a){return bcW0(a)+bcW1(a);}
float bcG1(float a){return bcW2(a)+bcW3(a);}
float bcH0(float a){return -1.+bcW1(a)/(bcW0(a)+bcW1(a));}
float bcH1(float a){return 1.+bcW3(a)/(bcW2(a)+bcW3(a));}
vec4 backdropBicubic(vec2 uv,float lod){
 vec2 size=vec2(textureSize(transmissionMap,int(lod))),texel=1./size;
 uv=uv*size+.5;
 vec2 iuv=floor(uv),fuv=fract(uv);
 float g0x=bcG0(fuv.x),g1x=bcG1(fuv.x),h0x=bcH0(fuv.x),h1x=bcH1(fuv.x),h0y=bcH0(fuv.y),h1y=bcH1(fuv.y);
 vec2 p0=(vec2(iuv.x+h0x,iuv.y+h0y)-.5)*texel,p1=(vec2(iuv.x+h1x,iuv.y+h0y)-.5)*texel;
 vec2 p2=(vec2(iuv.x+h0x,iuv.y+h1y)-.5)*texel,p3=(vec2(iuv.x+h1x,iuv.y+h1y)-.5)*texel;
 return bcG0(fuv.y)*(g0x*textureLod(transmissionMap,p0,lod)+g1x*textureLod(transmissionMap,p1,lod))
  +bcG1(fuv.y)*(g0x*textureLod(transmissionMap,p2,lod)+g1x*textureLod(transmissionMap,p3,lod));
}
vec4 backdropSample(vec2 uv,float lod){
 return mix(backdropBicubic(uv,floor(lod)),backdropBicubic(uv,ceil(lod)),fract(lod));
}
`;
function physicalInputs(m, shader, list) {
  // The cache key also tracks graph identity and color space. Only shader
  // features belong in GLSL, never ids or arbitrary cache-key strings.
  let header = list.filter(name=>/^[A-Z][A-Z_0-9]*$/.test(name))
    .map(name=>"#define USE_"+name+"\n").join(""),
    inputs = "";
  const bind = (name, read) => {
    const value = new Vector4();
    shader.uniforms[name] = {
      get value() {
        return value.set(...read());
      },
    };
    header += "uniform vec4 " + name + ";\n";
  };
  if (list.includes("DIFFUSEROUGHNESS")) {
    shader.uniforms.diffuseSigma = {get value() { return m.diffuseRoughness ?? 0; }};
    header += eon + "\nuniform float diffuseSigma;\n";
    inputs += "sDiffuseRoughness=diffuseSigma;";
  }
  if (list.includes("PHONG")) {
    bind("phongSurface", () => {
      const c = m.specular;
      return [c.r, c.g, c.b, m.shininess];
    });
    inputs += "sPhong=phongSurface.rgb;sShininess=phongSurface.w;sStrength=1.;";
  }
  if (list.includes("SHEEN")) {
    bind("physicalSheen", () => {
      const c = m.sheenColor ?? { r: 0, g: 0, b: 0 },
        k = m.sheen ?? 0;
      return [c.r * k, c.g * k, c.b * k, m.sheenRoughness ?? 1];
    });
    inputs +=
      "vec3 sheen=physicalSheen.rgb;float sheenRoughness=clamp(physicalSheen.a,.0001,1.);";
  }
  if (list.includes("IRIDESCENCE")) {
    bind("physicalIridescence", () => [
      m.iridescence ?? 0,
      m.iridescenceIOR ?? 1.3,
      m.iridescenceThicknessRange?.[1] ?? 400,
      m.iridescenceThicknessRange?.[0] ?? 100,
    ]);
    inputs +=
      "float iridescence=physicalIridescence.x,iridescenceIOR=physicalIridescence.y,iridescenceThickness=physicalIridescence.z;";
  }
  if (list.includes("ANISOTROPY")) {
    bind("physicalAnisotropy", () => {
      const k = m.anisotropy ?? 0,
        turn = m.anisotropyRotation ?? 0;
      return [k * Math.cos(turn), k * Math.sin(turn), 0, 0];
    });
    inputs += "vec2 anisotropy=physicalAnisotropy.xy;";
  }
  if (list.includes("SPECULAR")) {
    bind("physicalSpecular", () => {
      const c = m.specularColor ?? { r: 1, g: 1, b: 1 };
      return [c.r, c.g, c.b, m.specularIntensity ?? 1];
    });
    shader.uniforms.physicalIor = {
      get value() {
        return m.ior ?? 1.5;
      },
    };
    header += "uniform float physicalIor;\n";
    inputs +=
      "float ior=physicalIor,specularIntensity=physicalSpecular.a;vec3 specularTint=physicalSpecular.rgb;";
  }
  if (list.includes("TRANSMISSION")) {
    bind("physicalTransmission", () => [
      m.transmission ?? 0,
      m.thickness ?? 0,
      Number.isFinite(m.attenuationDistance) ? m.attenuationDistance : 0,
      0,
    ]);
    bind("physicalAttenuation", () => {
      const c = m.attenuationColor ?? { r: 1, g: 1, b: 1 };
      return [c.r, c.g, c.b, 0];
    });
    header += transmissionPars;
    inputs +=
      "float transmission=physicalTransmission.x,thickness=physicalTransmission.y,attenuationDistance=physicalTransmission.z;vec3 attenuationColor=physicalAttenuation.rgb;";
  }
  if (list.includes("PMREM_CUBE")) header += `
uniform highp samplerCube radianceMap;
uniform vec4 radianceInfo;
vec3 radianceSample(vec3 d,float r) {
  return textureLod(radianceMap,d,r*(2.-r)*radianceInfo.z).rgb;
}
`;
  else if (list.includes("RADIANCE")) header += radiancePars;
  shader.fragmentShader =
    header + shader.fragmentShader.replace("/*physical_inputs*/", inputs);
}

// Node slots and the template variable each one drives.
const nodeTypes = {
  fragmentNode: "vec4",
  colorNode: "vec4",
  opacityNode: "float",
  alphaTestNode: "float",
  depthNode: "float",
  maskNode: "bool",
  shadowAlphaNode: "vec4",
  shininessNode: "float",
  specularNode: "vec3",
  roughnessNode: "float",
  diffuseRoughnessNode: "float",
  metalnessNode: "float",
  emissiveNode: "vec3",
  iorNode: "float",
  clearcoatNode: "float",
  clearcoatRoughnessNode: "float",
  sheenNode: "vec3",
  sheenRoughnessNode: "float",
  specularIntensityNode: "float",
  specularColorNode: "vec3",
  anisotropyNode: "vec2",
  iridescenceNode: "float",
  iridescenceIORNode: "float",
  iridescenceThicknessNode: "float",
  transmissionNode: "float",
  thicknessNode: "float",
};
const scatterInputs = {
  thicknessColorNode:"scatterTint",
  thicknessDistortionNode:"scatterDistortion",
  thicknessAmbientNode:"scatterAmbient",
  thicknessAttenuationNode:"scatterAttenuation",
  thicknessPowerNode:"scatterPower",
  thicknessScaleNode:"scatterScale",
};
const nodeTargets = {
  shininessNode: "sShininess",
  specularNode: "sPhong",
  roughnessNode: "roughnessFactor",
  diffuseRoughnessNode: "sDiffuseRoughness",
  metalnessNode: "metalnessFactor",
  emissiveNode: "totalEmissiveRadiance",
  iorNode: "ior",
  clearcoatNode: "clearcoat",
  clearcoatRoughnessNode: "clearcoatRoughness",
  sheenNode: "sheen",
  sheenRoughnessNode: "sheenRoughness",
  specularIntensityNode: "specularIntensity",
  specularColorNode: "specularTint",
  anisotropyNode: "anisotropy",
  iridescenceNode: "iridescence",
  iridescenceIORNode: "iridescenceIOR",
  iridescenceThicknessNode: "iridescenceThickness",
  transmissionNode: "transmission",
  thicknessNode: "thickness",
};
// Places a depth hook may edit. The engine deforms vertices and tests
// coverage elsewhere, so what remains of these stands for nothing.
const depthAnchors=/#include\s*<(?:(?:uv|map|alphamap|alphatest|alphahash|displacementmap|morphtarget|skinning)_pars_(?:vertex|fragment)|(?:alphamap|alphatest|alphahash)_fragment)>/g;
// Lowers a material's node graph into the template at Three's anchors.
export function selectedLights(material,renderer,object) {
  if (material.isNodeMaterial && !material.fragmentNode &&
      (material.isVolumeNodeMaterial || material.backdropNode || overridesHook(material,"setupLighting") ||
       overridesHook(material,"setupOutgoingLight") || overridesHook(material,"setupLightingModel") ||
       overridesHook(material,"setupMaterialLightings") ||
       (material.emissiveNode && (material.isMeshBasicMaterial || !material.lights))))
    return material.lightsNode ?? renderer.lighting.getNode(renderer.nodeFrame.scene);
  if (material.fragmentShader || material.fragmentNode ||
      !(material.isMeshBasicMaterial || material.isShadowMaterial || material.isMeshLambertMaterial ||
        material.isMeshPhongMaterial || material.isMeshStandardMaterial)) return null;
  if (material.lightsNode) return material.lightsNode;
  const scene=renderer.nodeFrame.scene;
  const lights=renderer.lighting.getNode(scene);
  if (material.envNode || (material.isMeshStandardMaterial && (scene?.environmentNode || lights.hasAreaLight)) ||
      (!material.isMeshBasicMaterial && (lights.requiresNodes ||
        object?.receiveShadow && renderer.shadowMap.enabled && lights.hasShadow))) return lights;
  return null;
}
function hookStack(builder,build) {
  const stack=builder.addStack();
  try { stack.outputNode=build() ?? null; }
  finally { builder.removeStack(); }
  return stack;
}

function applyNodes(material, shader, renderer, mrt, instanced, object, clippingContext, selection) {
  const outputs = {};
  const methods=material.nodeMaterial ?? material;
  if (shader.nodeDepth) {
    outputs.depthHook={node:new Node("void",[],s=>{
      s.build(hookStack(s,()=>{ methods.setupDepth(s); }));
      return "";
    },true),type:"void"};
  }
  const struct = material.fragmentNode?.isOutputStructNode ? material.fragmentNode : null;
  const coatNormal=material.isMeshPhysicalNodeMaterial &&
    (material.clearcoatNormalNode || overridesHook(material,"setupClearcoatNormal"));
  if (material.isNodeMaterial && (material.normalNode || overridesHook(material,"setupNormal") || coatNormal)) {
    // Evaluate normal graphs against the unperturbed frame. Subsequent reads
    // in color, lighting and MRT graphs must see the new shading normal.
    outputs.normals={node:new Node("void",[],s=>{
      function build(name) {
        const stack=hookStack(s,()=>vec3(methods[name](s)));
        return s.isolated({normalBuild:true,getUV:null,getTextureLevel:null},stack);
      }
      if (material.normalNode || overridesHook(material,"setupNormal"))
        s.lines.push("normal="+build("setupNormal")+";");
      if (coatNormal) {
        s.lines.push("vec3 nodeCoatNormal="+build("setupClearcoatNormal")+";");
        s.link.coatNormal=true;
      }
      return "";
    },true),type:"void"};
    if (coatNormal) shader.fragmentShader=shader.fragmentShader.replace("sCoatN=nonPerturbedNormal;","sCoatN=nodeCoatNormal;");
  }
  for (const [key, type] of Object.entries(nodeTypes))
    if (material[key] != null && !(struct && key === "fragmentNode") &&
        !(material.isNodeMaterial && key==="depthNode"))
      outputs[key] = { node: material[key], type };
  if (material.thicknessColorNode)
    for (const key of Object.keys(scatterInputs))
      outputs[key]={node:material[key],type:key==="thicknessColorNode" ? "vec3" : "float"};
  if (material.isMeshNormalNodeMaterial && !material.fragmentNode)
    outputs.colorNode={node:vec4(sRGBTransferEOTF(normalView.mul(.5).add(.5)),1),type:"vec4"};
  const wide=material.isLine2NodeMaterial && material.setupLine(renderer,object?.geometry);
  if (wide) {
    for (const key of ["maskNode","opacityNode","colorNode"])
      if (wide[key]) outputs[key]={node:wide[key],type:nodeTypes[key]};
  }
  if (material.isLineDashedMaterial && !wide)
    for (const key of ["offsetNode","dashSizeNode","gapSizeNode"])
      if (material[key]!=null) outputs[key]={node:material[key],type:"float"};
  // TSL sees local coordinates after applying the instance. Classic
  // materials keep folding this into modelView in the standard draw path.
  const localInstances=shader.localInstances=!!object?.isInstancedMesh && !!material.isNodeMaterial && !material.isSpriteMaterial;
  const textures = [], link = { material:material._sourceMaterial ?? material,renderer,instanced,object,localInstances,clippingContext };
  if (shader.inspect) { shader.link=link;link.nodes=new Set(); }
  const customDiffuse=material.isNodeMaterial && !material.fragmentNode && overridesHook(material,"setupDiffuseColor");
  const variants=material.isNodeMaterial && !material.fragmentNode &&
    (overridesHook(material,"setupVariants") || material.isMeshStandardMaterial && overridesHook(material,"setupSpecular"));
  let fields="";
  if (customDiffuse || variants) {
    outputs.surface={node:new Node("void",[],s=>{
      // Place hook assignments after map/alpha processing and before either
      // the template or graph lighting reads the resulting surface.
      if (variants) fields=prepareSurfaceFields(material,shader,link);
      s.context.inputDiffuse=new Node("vec4",[],()=>"nodeDiffuse",true);
      const stack=hookStack(s,()=>{
        if (customDiffuse) methods.setupDiffuseColor(s);
        if (variants) methods.setupVariants(s);
      });
      const begin=s.lines.length;
      s.isolated({},stack);
      link.surfaceBody=s.lines.splice(begin).join("\n");
      link.replacedDiffuse=customDiffuse && !s.context.baseDiffuse;
      return "";
    },true),type:"void"};
  }
  const frag = compileNodes(outputs, false, textures, link, material);
  if (link.replacedDiffuse) shader.fragmentShader=shader.fragmentShader.replace(
    /\/\*node_alpha\*\/[\s\S]*?\/\*node_surface\*\//,"/*node_surface*/");
  if (fields || link.surfaceBody) shader.fragmentShader=shader.fragmentShader.replace("/*node_surface*/",
    fields+"{vec4 nodeDiffuse=diffuseColor;\n"+link.surfaceBody+"\n}");
  const last = {};
  const selective=shader.graphLighting=!!selection;
  if (selective) {
    // Evaluate after assigning the surface inputs. Keep the result available
    // for a subsequent outputNode or MRT attachment in the same scope.
    last.lighting={node:new Node("void",[],s=>{
      const scene=renderer.nodeFrame.scene;
      s.lightsNode=selection;
      s.environmentNode=scene?.environmentNode ?? (scene?.environment && texture(scene.environment));
      const stack=hookStack(s,()=>vec3(lightingSurface(material).setupLighting(s)));
      s.lines.push("nodeOutput.rgb="+s.build(stack)+";");
      if (material.isShadowMaterial) s.lines.push("nodeOutput.a=diffuseColor.a;");
      return "";
    },true),type:"void"};
    shader.fragmentShader=shader.fragmentShader.replace("if(direction.w>.5){","if(false){");
  }
  const customOutput=!material.fragmentNode && (material.outputNode ||
    material.contextNode?.getFlowContextData?.().getOutput || renderer.contextNode?.getFlowContextData?.().getOutput);
  if ((shader.outputHooks || customOutput) && !struct) {
    last.surfaceOutput={node:new Node("void",[],s=>{
      s.fogNode=shader.fogNode ?? (shader.useFog ? distanceFog : null);
      function assignResult(build) {
        const stack=hookStack(s,()=>vec4(build()));
        s.lines.push("nodeOutput="+s.isolated({},stack)+";");
      }
      if (shader.outputHooks) assignResult(()=>methods.setupOutput(s,surfaceOutput));
      if (customOutput) {
        // output refers to the post-fog surface within the custom graph.
        // Material and context overrides feed later MRT, tone and direct passes.
        const value=material.outputNode ?? surfaceOutput;
        assignResult(()=>s.context.getOutput ? s.context.getOutput(value,s) : value);
      }
      return "";
    },true),type:"void"};
  }
  if (shader.direct) {
    // Material output becomes the input of the pipeline graph. Isolate the
    // second evaluation so cached expressions cannot read pre-effect output.
    const pipeline=shader.direct;
    last.direct={node:new Node("void",[],s=>{
      const value=s.isolated({renderPipeline:pipeline},vec4(pipeline.outputNode));
      s.lines.push("nodeOutput="+value+";");
      return "";
    },true),type:"void"};
  }
  const declarations = [], writes = [];
  if (mrt || struct) {
    const attachments = renderer.getRenderTarget()?.textures ?? [null];
    for (const [i,t] of attachments.entries()) {
      const name = t?.name || (i === 0 ? "output" : String(i));
      const node = struct?.members[i] ?? struct?.get?.(name) ??
        material.mrtNode?.get(name) ?? mrt?.get(name);
      if (!node) {
        if (i === 0) continue;
        throw Error("No MRT node for attachment " + name);
      }
      const key = "nodeAttachment" + i;
      last[key] = {node,type:"vec4"};
      if (i) declarations.push("layout(location=" + i + ") out vec4 " + key + ";");
      writes.push([key,i]);
    }
  }
  if (shader.customTone) {
    const rgb=new Node("vec3",[],()=>"nodeOutput.rgb",true);
    last.tone={node:shader.customTone(rgb,toneMappingExposure),type:"vec3"};
  }
  const final = compileNodes(last, false, textures, link);
  const vertexOutputs = {};
  for (const [key,type] of [["positionNode","vec3"],["vertexNode","vec4"],["sizeNode","float"]])
    if (material[key] != null) vertexOutputs[key] = { node:material[key],type };
  if (material.isPointsNodeMaterial && !object?.isPoints) delete vertexOutputs.sizeNode;
  if (material.isSpriteMaterial) {
    if (material.rotationNode!=null) vertexOutputs.rotationNode={node:material.rotationNode,type:"float"};
    if (material.scaleNode!=null) vertexOutputs.scaleNode={node:material.scaleNode,type:"vec2"};
  }
  const vertexHook=material.isNodeMaterial && !wide && (material.geometryNode ||
    (material.vertexNode && material.positionNode) ||
    ["setupVertex","setupPosition","setupPositionView","setupModelViewProjection"].some(k=>overridesHook(material,k)));
  if (vertexHook) {
    delete vertexOutputs.positionNode;
    vertexOutputs.vertexNode={node:new Node("vec4",[],s=>{
      let view,projection;
      s.context.setupPositionView=()=>view ??= methods.setupPositionView(s);
      s.context.setupModelViewProjection=()=>projection ??= methods.setupModelViewProjection(s);
      const stack=hookStack(s,()=>{
        if (material.geometryNode) s.stack.addToStack(material.geometryNode);
        const projected=methods.setupVertex(s);
        return s.context.clipSpace=material.vertexNode ?? projected;
      });
      return s.build(stack);
    },true),type:"vec4"};
    if (overridesHook(material,"setupPositionView"))
      vertexOutputs.view={node:positionView,type:"vec3"};
  }
  if (wide) vertexOutputs.vertexNode={node:wide.vertexNode,type:"vec4"};
  if (material.isLineDashedMaterial && !wide && material.dashScaleNode!=null)
    vertexOutputs.dashScaleNode={node:material.dashScaleNode,type:"float"};
  for (const [v, name] of link.varyings)
    if (v.node) vertexOutputs[name] = { node:v.node, type:v.nodeType };
  const vert = compileNodes(vertexOutputs, true, textures, link, material);
  shader.clipProgram = link.clipProgram;
  const r = frag.results;
  let assign = "";
  const alpha=shader.vertexAlpha ? "vertexAlpha*" : "";
  if (r.colorNode)
    assign += `diffuseColor=${r.colorNode}*vec4(vertexTint,${alpha}${r.opacityNode ? "1." : "materialColor.a"});\n`;
  if (material.isMeshBasicNodeMaterial && !r.fragmentNode && !selective)
    assign += "diffuseColor.rgb*=indirectAO;\n";
  if (r.gi)
    shader.fragmentShader=shader.fragmentShader.replace("vec3 indirect=ambient.rgb;",
      "vec3 indirect=ambient.rgb;indirect+=("+r.gi+")/PI;");
  if (r.opacityNode)
    assign += r.colorNode || material._castNode
      ? `diffuseColor.a*=${r.opacityNode};\n`
      : `diffuseColor.a=${alpha}texture(baseMap,baseUV).a*${r.opacityNode};\n`;
  if (r.shadowAlphaNode) assign+="diffuseColor.a*="+r.shadowAlphaNode+".a;\n";
  if (r.alphaTestNode && !link.replacedDiffuse)
    assign += `if(diffuseColor.a<=${r.alphaTestNode})discard;\n`;
  if (r.depthNode) assign += `gl_FragDepth=${r.depthNode};\n`;
  if (r.maskNode && !link.replacedDiffuse) assign += `if(!(${r.maskNode}))discard;\n`;
  for (const [key, target] of Object.entries(nodeTargets))
    if (r[key]) assign += `${target}=${r[key]};\n`;
  if (material.thicknessColorNode)
    for (const [key,target] of Object.entries(scatterInputs))
      assign+=target+"="+r[key]+";\n";
  const varyings = [];
  if (localInstances) {
    shader.project=projection.replace("modelView*","cpp3BaseView*");
    shader.vertexShader=shader.vertexShader.replace("viewNormal=normalMatrix*objectNormal;",
      "viewNormal=cpp3BaseNormal*objectNormal;");
  }
  if (link.instanceTint) {
    varyings.push(["vec3","nodeInstanceTint",link.instanceTint]);
  }
  if (material.isSpriteMaterial) shader.project=spriteProjection(vert.results);
  if (material.isLineDashedMaterial && !wide) {
    varyings.push(["float","nodeLineDistance","uv.x*("+(vert.results.dashScaleNode ?? "extra[0].x")+")"]);
    const dash=r.dashSizeNode ?? "extra[0].y",gap=r.gapSizeNode ?? "extra[0].z";
    const offset=r.offsetNode ?? "extra[3].x";
    assign+="if(mod(nodeLineDistance+("+offset+"),("+dash+")+("+gap+"))>"+dash+")discard;\n";
  }
  for (const [name, expr] of [
    ["nodePositionLocal", "transformed"],
    ["nodePositionGeometry", "cpp3GeometryPosition"],
    ["nodePositionWorld", "("+(localInstances ? "objectToWorld" : "cpp3DrawModel")+"*vec4(transformed,1.)).xyz"],
    ["nodeNormalLocal", "cpp3GeometryNormal"],
    ["nodeNormalGeometry", "cpp3GeometryNormal"],
  ])
    if ([frag,final].some(s => s.inputs.has(name[4].toLowerCase() + name.slice(5))))
      varyings.push(["vec3", name, expr]);
  if (frag.inputs.has("clipSpace") || final.inputs.has("clipSpace")) {
    // Interpolate the final clip coordinates after the vertex override.
    // The template still uses the GL [-w,w] depth convention at this point.
    varyings.push(["vec4","nodeClipSpace","vec4(gl_Position.xy,(gl_Position.z+gl_Position.w)*.5,gl_Position.w)"]);
  }
  const interpolated = new Map([...frag.attributes,...final.attributes]);
  for (const [name, type] of interpolated)
    varyings.push([type, "nodeAttribute_" + name, name]);
  const weights=new Set();
  for (const [v,name] of link.varyings) {
    const mode=link.interpolation?.get(name);
    const weight=mode?.weight;
    if (weight && !weights.has(weight)) {
      weights.add(weight);
      varyings.push(["float",weight,"gl_Position.w",mode.qualifier]);
    }
    const expr=vert.results[name];
    varyings.push([v.nodeType,name,weight ? "("+expr+")*gl_Position.w" : expr,mode?.qualifier]);
  }
  const attributes = new Map([...interpolated, ...vert.attributes]);
  shader.storageReads=link.storageReads ? Array.from(link.storageReads.keys()) : null;
  shader.nodeAttributes = new Map();
  for (const [node,name] of link.buffers) {
    if (node.resolveAttribute) {
      shader.nodeAttributes.set(name,node.resolveAttribute);
      continue;
    }
    node.setup();
    shader.nodeAttributes.set(name,node.getObjectAttribute());
  }
  let shared = "precision highp int;\n";
  for (const [type, name, , qualifier] of varyings)
    shared += (qualifier ?? (/^(?:int|uint|[iu]vec)/.test(type) ? "flat " : "")) + `varying ${type} ${name};\n`;
  const precision=node=>/^(?:low|medium|high)$/.test(node.precision) ? node.precision+"p " : "";
  for (const [node, name] of link.parameters) {
    const type=node.isUniformArrayNode ? node.bufferType : node.nodeType;
    shared += "uniform " + precision(node) + type + " " + name + (node.count ? "[" + node.count + "]" : "") + ";\n";
    shader.uniforms[name] = node;
  }
  shader.nodeUpdates = [...link.updateNodes];
  const previous=link.previous && previousVertex(shader,object,link.previousIndex);
  shader.geometryInputs = link.geometryInputs;
  shader.pipelineEvents = link.pipelineEvents;
  textures.forEach((node, i) => {
    shared += `uniform ${precision(node)}${node.samplerType} nodeTexture${i};\n`;
    shader.uniforms["nodeTexture" + i] = node;
  });
  shader.nodePasses = link.passes;
  if (material.outputColorTransform === false || shader.direct?.outputColorTransform===false)
    shader.fragmentShader = shader.fragmentShader.replace("sun.w>=2.?rgb:toSRGB(rgb)","rgb");
  let output = r.fragmentNode ? "outgoingLight="+r.fragmentNode+".rgb;diffuseColor.a="+r.fragmentNode+".a;" : "";
  if (last.lighting || last.surfaceOutput || last.direct || final.results.tone || writes.length) {
    output += "{vec4 nodeOutput=vec4(outgoingLight,diffuseColor.a);\n" + final.body + "\n";
    for (const [key,i] of writes)
      output += (i ? key : "nodeOutput") + "=" + final.results[key] + ";";
    if (final.results.tone) output += "nodeOutput.rgb="+final.results.tone+";";
    output += "outgoingLight=nodeOutput.rgb;diffuseColor.a=nodeOutput.a;}";
  }
  shader.subgroups = link.subgroups && !renderer.backend.isWebGPUBackend;
  shader.fragmentShader =
    declarations.join("\n") + "\n" + shared +
    final.functions +
    shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n" + frag.body + "\n" + assign,
    ).replace("#include <opaque_fragment>", output + "\n#include <opaque_fragment>");
  shader.vertexShader =
    [...attributes]
      .map(([name, type]) => `attribute ${type} ${name};\n`)
      .join("") +
    shared +
    vert.functions +
    shader.vertexShader
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n" +
          (previous ? "vec3 nodePreviousLocal="+previous+";\n" : "") +
          (localInstances ? instanceTransform("cpp3InstanceTransform") : "") +
          vert.body +
          (vert.results.positionNode && !material.isSpriteMaterial
            ? "\ntransformed=" + vert.results.positionNode + ";"
            : ""),
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n" +
          (vert.results.view ? "mvPosition.xyz="+vert.results.view+";" : "") +
          (vert.results.vertexNode ? "gl_Position="+vert.results.vertexNode+";gl_Position.z=2.*gl_Position.z-gl_Position.w;" : "") +
          (vert.results.sizeNode ? "gl_PointSize="+vert.results.sizeNode+";" : "") +
          varyings.filter(v => v[2]).map(([, name, expr]) => name + "=" + expr + ";").join(""),
      );
  if (link.instanceTint)
    shader.fragmentShader=shader.fragmentShader.replaceAll("cpp3InstanceTint","nodeInstanceTint");
  return textures.length;
}

// Point lights look up one of six atlas tiles by dominant axis; spot lights
// project into a single tile. Both take five rotated disc taps, each a
// hardware comparison with bilinear filtering.
const localShadow = `uniform highp sampler2DShadow localShadowMap;
uniform vec4 localShadowTile[8],localShadowRange[8],localShadowFilter[8];
uniform mat4 localShadowMatrix[8];
uniform vec3 localShadowAxes[18];
uniform float localShadowOn;
float localShadowTap(int s,vec2 at,vec2 cell,float depth){
 vec4 tile=localShadowTile[s];
 float edge=localShadowFilter[s].z;
 return texture(localShadowMap,vec3(tile.xy+(cell+clamp(at,edge,1.-edge))*tile.zw,depth));
}
float localShadowCube(int s,vec3 d,float depth){
 vec3 a=abs(d);
 int f=a.x>=a.y&&a.x>=a.z?(d.x>0.?0:1):a.y>=a.z?(d.y>0.?2:3):(d.z>0.?4:5);
 vec2 at=vec2(dot(d,localShadowAxes[f*3]),dot(d,localShadowAxes[f*3+1]))/-dot(d,localShadowAxes[f*3+2]);
 return localShadowTap(s,at*.5+.5,vec2(float(f%3),float(f/3)),depth);
}
float localShadowed(int s,float kind,vec3 delta,vec3 N){
 vec4 range=localShadowRange[s],filt=localShadowFilter[s];
 float turn=6.28318530718*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float lit=1.;
 if(kind==1.){
  vec3 d=transpose(mat3(viewMatrix))*(N*range.w-delta);
  vec3 a=abs(d);
  float z=max(a.x,max(a.y,a.z));
  if(z<=range.y&&z>=range.x){
   float depth=range.y*(z-range.x)/((range.y-range.x)*z)+range.z;
   vec3 dir=normalize(d),ad=abs(dir);
   vec3 tangent=normalize(cross(dir,ad.x>ad.z?vec3(0.,1.,0.):vec3(1.,0.,0.)));
   vec3 bitangent=cross(dir,tangent);
   lit=0.;
   for(int i=0;i<5;i++){
    float angle=float(i)*2.399963229728653+turn;
    vec2 o=vec2(cos(angle),sin(angle))*sqrt((float(i)+.5)/5.)*filt.x;
    lit+=localShadowCube(s,dir+tangent*o.x+bitangent*o.y,depth);
   }
   lit*=.2;
  }
 }else{
  vec4 c=localShadowMatrix[s]*vec4(N*range.w-vViewPosition,1.);
  vec3 p=c.xyz/c.w*.5+.5;
  if(c.w>0.&&all(greaterThanEqual(p.xy,vec2(0.)))&&all(lessThanEqual(p,vec3(1.)))){
   lit=0.;
   for(int i=0;i<5;i++){
    float angle=float(i)*2.399963229728653+turn;
    vec2 o=vec2(cos(angle),sin(angle))*sqrt((float(i)+.5)/5.)*filt.x;
    lit+=localShadowTap(s,p.xy+o,vec2(0.),p.z+range.z);
   }
   lit*=.2;
  }
 }
 return mix(1.,lit,filt.y);
}
`;

export function materialPrograms(backend, inspect=false) {
  // Objects sharing a material can each need another program: for copies and
  // their colours, a morph or skin, lights, fog or the render target. Keep
  // them all until the material's version changes, not just the last one.
  const cache = new WeakMap(), variants = new Map();
  // Keys name graphs, contexts and environments by id, so replacing those
  // adds keys. Drop what was not drawn since the last sweep. The limit leaves
  // room for twice the programs in use, whatever their number.
  function sweep(saved) {
    if (saved.variants.size<saved.limit) return;
    for (const [key,variant] of saved.variants)
      if (variant.used) variant.used=false;
      else saved.variants.delete(key);
    saved.limit=Math.max(32,2*saved.variants.size);
  }
  // A material has one set of hook uniforms, as in Three: the last hook call
  // supplies them, and setting one there reaches programs built before it.
  function shareUniforms(saved,shader,before) {
    const latest=shader.uniforms;
    saved.hooked=latest;
    const names=Object.keys(latest).filter(name=>latest[name]!==before[name]);
    if (!names.length) return;
    for (const {layouts} of saved.variants.values()) for (const {hooked,values} of layouts.values())
      for (const target of new Set([hooked,values])) {
        if (target===latest) continue;
        for (const name of names) if (Object.hasOwn(target,name))
          Object.defineProperty(target,name,{enumerable:true,configurable:true,
            get:()=>saved.hooked[name],set:value=>{ saved.hooked[name]=value; }});
      }
  }
  // Specialize only for attributes the graph actually queries. A material
  // shared by meshes with and without tangents can reuse both variants.
  function layout(inputs,object) {
    let key="";
    for (const name of inputs) key+=(object?.geometry?.attributes[name]?.itemSize ?? 0)+",";
    return key;
  }
  return (material, renderer, d, copies = Plain, morph = null, fog = null, clip = null, object = null) => {
    let saved = cache.get(material);
    if (saved?.version !== material.version)
      cache.set(material, saved = { version:material.version, variants:new Map(), limit:32 });
    // Transmission reads the frame behind it, which a backend must provide.
    const lobes = features(material).filter(
      (name) => name !== "TRANSMISSION" || backend.backdrop,
    );
    // Test coverage before discarding an opaque material's authored alpha.
    // Fragment and output nodes can still write their own final alpha.
    const opaque=!material.transparent && material.blending===NormalBlending && !material.alphaToCoverage;
    if (opaque) lobes.push("OPAQUE");
    const tint=material.vertexColors && !material.isShaderMaterial;
    const rgbaAttribute=material.vertexColors && object?.geometry?.attributes.color?.itemSize===4;
    const instanceColor=!!(copies && object?.instanceColor && !material.isRawShaderMaterial);
    if (instanceColor) lobes.push("instanceColor");
    const tintTargets=tint && morph?.atlas && object.geometry.morphAttributes.color?.length ?
      object.geometry.morphAttributes.color : null;
    const vertexAlpha=rgbaAttribute || (material.isNodeMaterial && tintTargets?.[0].itemSize===4);
    if (rgbaAttribute) lobes.push("RGBA");
    if (tintTargets) lobes.push("MORPH_COLOR");
    const pointUV=material.isPointsMaterial && !object?.geometry?.attributes.uv &&
      !!(material.map || material.alphaMap);
    if (pointUV) lobes.push("POINT_UV");
    if (material.isPointsNodeMaterial && !object?.isPoints)
      lobes.push("POINT_SPRITE_"+!!(material.sizeAttenuation && !renderer.nodeFrame.camera?.isOrthographicCamera));
    const depthPass=material.isMeshDepthMaterial || material.isMeshDistanceMaterial;
    const displaced=material.displacementMap && (depthPass || !material.isShaderMaterial);
    if (displaced) lobes.push("HEIGHT_"+(material.displacementMap.channel ?? 0));
    if (depthPass) {
      if (material.map) lobes.push("COVERAGE_"+(material.map.channel ?? 0));
      if (material.alphaMap) lobes.push("CUTOUT_"+(material.alphaMap.channel ?? 0));
    }
    const indexedPoints = backend.isWebGPUBackend && object?.isPoints &&
      (object.geometry.index || object.geometry.isInstancedBufferGeometry);
    if (indexedPoints) lobes.push("INDEXED_POINTS");
    if (object?._batchOwner) lobes.push("BATCH");
    if (material.isLine2NodeMaterial)
      lobes.push("line"+[+!!material.worldUnits,+!!material.dashed,+!!material.vertexColors,
        +!!object?.geometry?.attributes.instanceColorStart,+!!material.alphaToCoverage,renderer.currentSamples,material.blending].join("_"));
    const cascades = renderer._cascades?.count ?? 0;
    const target = renderer.getRenderTarget();
    const mrt = target && !material.isShaderMaterial ? renderer.getMRT() : null;
    const attachmentNames = mrt || material.mrtNode || material.fragmentNode?.isOutputStructNode
      ? target?.textures.map(t => t.name).join("\0") : "";
    const nodeDepth=material.isNodeMaterial && !material.isVolumeNodeMaterial &&
      (material.depthWrite || material.depthTest) && (target ? target.depthBuffer : renderer.depth!==false) &&
      (material.depthNode || mrt?.has("depth") || renderer.capabilities.logarithmicDepthBuffer ||
        overridesHook(material,"setupDepth"));
    if (nodeDepth) lobes.push(renderer.nodeFrame.camera?.isOrthographicCamera ? "depthOrtho" : "depthPerspective");
    const useFog = !!fog && material.fog !== false;
    const fogNode=material.isNodeMaterial && material.fog && renderer.nodeFrame.scene?.fogNode || null;
    const outputHooks=!!(material.isNodeMaterial && !material.fragmentNode?.isOutputStructNode &&
      (fogNode || material.premultipliedAlpha || overridesHook(material,"setupOutput") ||
        overridesHook(material,"setupPremultipliedAlpha") || overridesHook(material,"setupFog")));
    if (fogNode) lobes.push("fogNode"+fogNode.id+"_"+fogNode.version);
    const direct=!material.fragmentShader && renderer._activeDirect();
    if (direct) lobes.push("direct"+direct._version+"_"+direct.outputNode.version);
    const toneMapping = material.toneMapped !== false && material.outputColorTransform !== false &&
      direct?.outputColorTransform!==false &&
      (!target || target === renderer.getOutputRenderTarget?.() || target.isXRRenderTarget) ?
      renderer.toneMapping : 0;
    const selection=selectedLights(material,renderer,object);
    const customTone=toneMapping && !toneName[toneMapping] && !material.fragmentShader ?
      renderer.library.getToneMappingFunction(toneMapping) : null;
    if (toneMapping) lobes.push("tone"+toneMapping+(customTone ? "_graph" : ""));
    if (material.isNodeMaterial || selection || direct) {
      lobes.push("output"+renderer.outputColorSpace);
      if (renderer.shadowMap.enabled) lobes.push("shadow"+renderer.shadowMap.type+"_"+!!object?.receiveShadow);
      for (const context of [renderer.contextNode,material.contextNode])
        if (context) lobes.push("context"+context.id+"_"+context.version);
      if (material.transparent) lobes.push("transparent");
      if (selection) {
        const lights=selection.getScope(),scene=renderer.nodeFrame.scene;
        lobes.push("lights"+selection.id+":"+lights.customCacheKey?.()+":"+renderer.lighting.enabled);
        const env=material.envNode ?? (material.envMap ? null : scene?.environmentNode ?? scene?.environment);
        lobes.push("environment"+(env?.id ?? (material.envMap ? "material" : "off")));
      }
    }
    if (material.premultipliedAlpha) lobes.push("premultiplied");
    if (material.alphaHash) lobes.push("hashed");
    if (material.dithering) lobes.push("dither");
    if (useFog) lobes.push("FOG");
    if (clip) lobes.push("clip_"+clip.key+(material.alphaToCoverage && (!material.isNodeMaterial || renderer.currentSamples>1) ? "_aa" : ""));
    if (renderer._lightFeatures) lobes.push("lights_"+renderer._lightFeatures);
    if (cascades) lobes.push("CASCADE_" + cascades);
    // Image-based lighting compiles in only while the scene has an environment.
    if (!selection && environmentLit(material) && !material.fragmentShader) {
      const environment = material.envMap ?? renderer._radiance?.texture;
      if (environment?.isPMREMTexture && environment.isCubeTexture)
        lobes.push("RADIANCE","PMREM_CUBE");
      else if (material.envMap ? renderer._envLighting(material.envMap) : renderer._radiance)
        lobes.push("RADIANCE");
    }
    const variantKey = [copies, morph?.key ?? "", mrt?.id ?? "", attachmentNames, lobes.join()].join("|");
    let variant = saved.variants.get(variantKey);
    if (variant && variant.mrtVersion !== mrt?.version) {
      // An edited output graph retires every program built from it.
      for (const [key,{mrtId,mrtVersion}] of saved.variants)
        if (mrtId===mrt.id && mrtVersion!==mrt.version) saved.variants.delete(key);
      variant = null;
    }
    let entry = variant?.layouts.get(layout(variant.inputs,object));
    if (entry) variant.used = true;
    else {
      const shader = {
        inspect, nodeDepth, useFog, fogNode, outputHooks, toneMapping, customTone, direct, premultiplied:material.premultipliedAlpha,
        uniforms: depthPass || inspect ? {...material.uniforms} : material.uniforms ?? {},
        vertexColors: material.vertexColors, vertexAlpha, rgbaAttribute, instanceColor,
        defines: material.defines,
        vertexShader: material.vertexShader ?? (material.isShaderMaterial
          ? shaderDefaults.vertexShader : (material.map ? "#define USE_MAP\n" : "") + vertex),
        fragmentShader: material.fragmentShader ?? (material.isShaderMaterial
          ? shaderDefaults.fragmentShader : "#include <fog_pars_fragment>\n" + fragment),
      };
      if (material.isPointsMaterial) {
        // Use the projected vertex depth, including positionNode edits.
        // extra[0].w is zero for constant screen sizes.
        shader.vertexShader=shader.vertexShader.replace("#include <worldpos_vertex>",
          "gl_PointSize*=extra[1].x;\n"+
          "if(extra[0].w>0.&&!isOrthographic) gl_PointSize*=extra[0].w/max(1.e-6,-mvPosition.z);\n"+
          "#include <worldpos_vertex>");
      }
      if (material.isSpriteMaterial) shader.project=spriteProjection();
      if (material.isLineDashedMaterial && !material.isNodeMaterial && !mrt)
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          "if(mod(baseUV.x*extra[0].x,extra[0].y+extra[0].z)>extra[0].y)discard;",
        );
      if (material.isSpecularGlossiness) {
        shader.uniforms.sgColor = { value: material.specularColor };
        shader.fragmentShader =
          "uniform vec3 sgColor;\n" +
          shader.fragmentShader
            .replace(
              "float indirectAO=",
              "vec3 specularFactor=sgColor;float indirectAO=",
            )
            .replace(
              "vec3 f0=mix(vec3(coating.x),rgb,metalnessFactor);",
              "vec3 f0=specularFactor;specularColor=f0;metalnessFactor=max(max(f0.r,f0.g),f0.b);",
            );
      }
      if (!material.isShaderMaterial && renderer._lightFeatures) {
        const area = renderer._lightFeatures & 1, probe = renderer._lightFeatures & 2;
        shader.fragmentShader = shader.fragmentShader
          .replace("void main(){", (area ? solidAngle + "\n" + panelLight : "") + "\n" + (probe ? probeLight : "") + "\nvoid main(){");
        shader.extendedLights =
          (area ? "if(source.w==4.){shadePanel(source.xyz+vViewPosition,power.xyz,axis.xyz,params.xyz);continue;}\n" : "") +
          (probe ? "if(source.w==5.){indirect+=probeLight(k,transpose(mat3(viewMatrix))*normal);i+=2;continue;}" : "");
      }
      if (material.isMeshNormalMaterial && !material.isMeshNormalNodeMaterial)
        shader.fragmentShader = shader.fragmentShader.replace("vec3 outgoingLight=rgb;",
          "vec3 outgoingLight=normal*.5+.5;");
      if (material.isMeshMatcapMaterial) {
        if (material.matcap) {
          shader.uniforms.matcapLut = {get value() { return material.matcap; }};
          shader.fragmentShader = "uniform sampler2D matcapLut;\n" + shader.fragmentShader;
        }
        shader.fragmentShader = shader.fragmentShader.replace("vec3 outgoingLight=rgb;", `
          vec3 eyeDirection=normalize(vViewPosition);
          vec3 tangentX=normalize(vec3(eyeDirection.z,0.,-eyeDirection.x));
          vec3 tangentY=cross(eyeDirection,tangentX);
          vec2 capUV=vec2(dot(tangentX,normal),dot(tangentY,normal))*.495+.5;
          vec3 outgoingLight=diffuseColor.rgb*${material.matcap
            ? "texture(matcapLut,capUV).rgb" : "vec3(mix(.2,.8,capUV.y))"};`);
      }
      if (!material.fragmentShader && opaque)
        shader.fragmentShader=shader.fragmentShader.replace("/*opaque_alpha*/","diffuseColor.a=1.;");
      if ((!material.fragmentShader || depthPass) && material.alphaHash) {
        shader.vertexShader = "varying vec3 hashPosition;\n" + shader.vertexShader.replace(
          "#include <project_vertex>", "hashPosition=position;\n#include <project_vertex>");
        shader.fragmentShader = "varying vec3 hashPosition;\n"+coverage+"\n"+shader.fragmentShader.replace(
          "if(diffuseColor.a<options.x)discard;",
          "if(diffuseColor.a<options.x || diffuseColor.a<coverageThreshold(hashPosition))discard;");
      }
      if (material.isNodeMaterial && !material.fragmentShader)
        shader.fragmentShader=shader.fragmentShader.replace("diffuseColor.a<options.x",
          material.alphaTestNode ? "false" : "(options.x>0. && diffuseColor.a<=options.x)");
      if (!material.fragmentShader && (material.premultipliedAlpha || material.dithering)) {
        const suffix = (material.premultipliedAlpha && !outputHooks ? "resultColor.rgb*=resultColor.a;" : "") +
          (material.dithering ? "float noiseDither=fract(dot(gl_FragCoord.xy,vec2(.754877666,.569840296)));" +
            "resultColor.rgb+=vec3(1.,-1.,1.)*(noiseDither-.5)/255.;" : "");
        shader.fragmentShader = shader.fragmentShader.replace("#include <dithering_fragment>",suffix+"\n#include <dithering_fragment>");
      }
      if (!material.fragmentShader && toneName[toneMapping])
        shader.fragmentShader = "#include <tonemapping_pars_fragment>\n" +
          shader.fragmentShader.replace("#include <fog_fragment>",
            "#include <fog_fragment>\nrgb="+toneName[toneMapping]+"(rgb);");
      if (!material.fragmentShader) physicalInputs(material, shader, lobes);
      if (material.isNodeMaterial || selection || material._castNode || mrt || customTone || direct) applyNodes(material, shader, renderer, mrt, copies === AllCopies, object, clip, selection);
      if (tint) vertexColors(shader,material,tintTargets);
      if (depthPass || displaced) vertexMaps(shader,material,depthPass);
      // Expose the upstream spelling at the hook boundary. A number of
      // hooks insert locals by matching the entire main declaration.
      if (!material.isShaderMaterial) {
        shader.vertexShader = shader.vertexShader.replace("void main(){", "void main() {");
        shader.fragmentShader = shader.fragmentShader.replace("void main(){", "void main() {");
      }
      const unhooked = {...shader.uniforms}, unhookedFragment = shader.fragmentShader, unhookedVertex = shader.vertexShader;
      material.onBeforeCompile(shader, renderer);
      const hooked = shader.uniforms;
      if (!inspect) shareUniforms(saved, shader, unhooked);
      if (depthPass) for (const stage of ["vertexShader","fragmentShader"])
        shader[stage]=shader[stage].replace(depthAnchors,"");
      if (!material.isShaderMaterial || depthPass) {
        // Graphs and untouched shaders read a position deformed beforehand.
        const node = (material._sourceMaterial ?? material).isNodeMaterial || material._castNode;
        shader.hookedVertex = !node && shader.vertexShader !== unhookedVertex;
        shader.skinned = shader.hookedVertex && !!morph?.skeleton;
        if (shader.hookedVertex) {
          for (const [name,text] of Object.entries(hookedVertexAnchors))
            shader.vertexShader = shader.vertexShader.replace("#include <"+name+">", text);
          if (!depthPass) shader.vertexShader = shader.vertexShader.replace("viewNormal=normalMatrix*objectNormal;", "");
        }
        shader.vertexShader = shader.vertexShader.replace(plainAnchors,"");
      }
      if (!material.isShaderMaterial) {
        shader.vertexShader = shader.vertexShader.replace(/void\s+main\s*\(\s*\)\s*\{/, "void main(){");
        shader.fragmentShader = shader.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, "void main(){");
      }
      shader.logDepth = renderer.capabilities.logarithmicDepthBuffer && !material.isNodeMaterial;
      // Resolve chunks after onBeforeCompile so applications can override a
      // single material or provide a shared atmosphere for the scene.
      shader.vertexShader = shader.vertexShader.replace(
        /#include <(fog_pars_vertex|fog_vertex)>/g,
        (_, key) => useFog ? ShaderChunk[key] ?? "" : "",
      );
      shader.fragmentShader = shader.fragmentShader
        .replaceAll("#include <fog_pars_fragment>", useFog ? ShaderChunk.fog_pars_fragment ?? "" : "")
        .replaceAll("#include <fog_fragment>", !useFog || outputHooks ? "" :
          (ShaderChunk.fog_fragment ?? defaultFog)
            .replace(/gl_FragColor\.rgb/g, material.isShaderMaterial ? "gl_FragColor.rgb" : "rgb"));
      shader.vertexShader = shader.vertexShader
        .replace("#include <begin_vertex>", "vec3 transformed=position;")
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal=normal;");
      if (!material.isShaderMaterial) {
        shader.hookedFragment = shader.fragmentShader !== unhookedFragment;
        shader.replacedMaps = replacedMaps(unhookedFragment, shader.fragmentShader);
        if (shader.hookedFragment && /\bgl_FragColor\b/.test(shader.fragmentShader))
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <opaque_fragment>", "resultColor=vec4(outgoingLight,diffuseColor.a);")
            .replace("rgb=outgoingLight;", "rgb=resultColor.rgb;diffuseColor.a=resultColor.a;")
            .replace(/\bgl_FragColor\b/g, "resultColor");
        shader.fragmentShader = (material.isMeshStandardMaterial ? "#define RE_IndirectSpecular\n" : "") + shader.fragmentShader
          .replace("#include <normal_fragment_begin>", normalBegin(material.flatShading))
          .replace("#include <lights_fragment_begin>", () => ShaderChunk.lights_fragment_begin)
          .replace("#include <lights_fragment_maps>", environmentLight)
          .replace("#include <lights_fragment_end>", reflectedIndirect)
          .replace("/*extended_lights*/", shader.extendedLights ?? "")
          .replace(plainAnchors,"");
      }
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <map_fragment>", "")
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor=metalness;")
        .replace(
          "#include <roughnessmap_fragment>",
          "float roughnessFactor=emission.w;",
        )
        .replace("#include <aomap_fragment>", "");
      // A projection hook still uses the native varyings and lit fragment.
      shader.custom = material.isShaderMaterial ||
        !shader.vertexShader.includes(vertex.trimStart().split("\n", 1)[0]);
      if (!shader.custom && shader.fragmentShader.includes("inverseTransformDirection(") &&
          !/vec3\s+inverseTransformDirection\s*\(/.test(shader.fragmentShader))
        shader.fragmentShader = "vec3 inverseTransformDirection(vec3 d,mat4 m){return normalize((vec4(d,0.)*m).xyz);}" +
          "\n" + shader.fragmentShader;
      for (const stage of ["vertexShader","fragmentShader"]) {
        shader[stage] = shader[stage]
          .replace(/#include\s*<clipping_planes_(?:pars_)?(?:vertex|fragment)>/g,"")
          .replace(/\bNUM_CLIPPING_PLANES\b/g,String(clip?.count ?? 0))
          .replace(/\bUNION_CLIPPING_PLANES\b/g,String(clip?.union ?? 0));
      }
      if (material.isShaderMaterial) shaderInterface(material,shader);
      if (backend.bindSamplers && !shader.custom)
        shader.fragmentShader = mappedFragment(shader, material, lobes);
      let made = sources(shader, copies),
        together = copies === AllCopies;
      // Fragments only receive a copy's colour, and copies need five of the
      // attribute locations. Draw the rest one at a time.
      if (
        together &&
        (made.attributes.length > 7 ||
          lobes.includes("TRANSMISSION") ||
          /\b(modelMatrix|modelView|modelViewMatrix|normalMatrix|instanceMatrix|objectToWorld)\b/.test(
            shader.fragmentShader.replace(volumeScale, ""),
          ))
      ) {
        together = false;
        made = sources(shader, OneCopy);
      }
      let { vs, fs, attributes } = made;
      if (morph) vs = morphVertex(vs, morph, attributes, shader.morphRGBA, shader.hookedVertex);
      vs=vs.replaceAll("cpp3GeometryPosition","position").replaceAll("cpp3GeometryNormal","normal");
      if (material.isShadowMaterial && !shader.graphLighting) {
        // The receiver contributes opacity only where a shadow map occludes
        // the light. Keep the common fog, opacity and output transforms.
        fs = fs.replace(/if\(direction\.w>\.5\)\{[\s\S]*?vec3 outgoingLight=rgb;/, `
 float sunLight=1.;
 /*sun_shadow*/
 for(int i=0;i<int(coating.w);i++){
   int k=i*4;
   vec4 source=lights[k],params=lights[k+3];
   vec3 delta=source.xyz+vViewPosition;
   float atten=1.;
   /*light_shadow*/
   sunLight*=atten;
 }
 diffuseColor.a*=1.-sunLight;
 vec3 outgoingLight=rgb;`);
      }
      if (backend.shadow && !shader.custom && !material.isMeshBasicMaterial) {
        fs = fs
          .replace(
            "void main(){",
            cascades ? cascadeShader(cascades) : `uniform highp sampler2D sunDepth;
uniform mat4 sunMatrix;
uniform vec4 sunParams;
float shadowVisibility(vec3 pos,vec3 N){
  if(sunParams.x<=0.)return 1.;
  vec3 uvw=(sunMatrix*vec4(pos+N*sunParams.z,1.)).xyz*.5+.5;
  if(any(lessThan(uvw,vec3(0.)))||any(greaterThan(uvw,vec3(1.))))return 1.;
  vec2 texel=sunParams.w/vec2(textureSize(sunDepth,0));
  float s=0.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    s+=step(uvw.z+sunParams.y,texture(sunDepth,uvw.xy+vec2(i,j)*texel).r);
  }
  return mix(1.,s/9.,sunParams.x);
}
void main(){`,
          )
          .replace(
            "/*sun_shadow*/",
            "sunLight=shadowVisibility(-vViewPosition,nonPerturbedNormal);",
          );
      }
      if (backend.localShadows && fs.includes("/*light_shadow*/")) {
        fs = fs
          .replace("void main(){", localShadow + "void main(){")
          .replace(
            "/*light_shadow*/",
            "if(params.z>0.&&localShadowOn>0.)atten*=localShadowed(int(params.z)-1,source.w,delta,nonPerturbedNormal);",
          );
      }
      if (
        backend.environment &&
        material.isMeshStandardMaterial &&
        !shader.custom
      ) {
        fs = fs
          .replace(
            "void main(){",
            `uniform highp samplerCube probeMap;
uniform vec2 probeParams;
uniform mat4 probeView;
void main(){`,
          )
          .replace(
            "/*environment*/",
            `if(probeParams.y>0.){
     mat3 world=transpose(mat3(probeView));
     radiance+=probeParams.y*textureLod(probeMap,world*reflect(-V,normal),rough*probeParams.x).rgb;
     iblIrradiance+=probeParams.y*PI*textureLod(probeMap,world*normal,probeParams.x).rgb;
   }`,
          );
      }
      if (clip) ({vs,fs} = clipShader(vs,fs,clip,material.alphaToCoverage,shader.clipProgram));
      if (shader.subgroups) fs = fs.replace("#version 300 es", "#version 300 es\n"+subgroupExtensions);
      if (indexedPoints) vs = vs.replace("#version 300 es", "#version 300 es\n#define CPP3_INDEXED_POINTS");
      if (inspect) return {vs,fs,shader,attributes};
      const key = vs + "\n" + fs;
      let id = variants.get(key);
      if (id === undefined) {
        id = variants.size;
        backend.compile(id, vs, fs);
        variants.set(key, id);
        const program = backend.programHandle?.(id);
        const ext =
          program && renderer.extensions.get("KHR_parallel_shader_compile");
        renderer.info.programs.push({
          id,
          program,
          hardwareClippingPlanes:clip?.hardware ? clip.union : 0,
          isReady: () =>
            !ext ||
            renderer
              .getContext()
              .getProgramParameter(program, ext.COMPLETION_STATUS_KHR),
        });
      }
      entry = {
        nodePasses:shader.nodePasses,
        graphLighting:shader.graphLighting,
        pipelineEvents:shader.pipelineEvents,
        hooked,
        id,
        together,
        attributes,
        nodeAttributes: shader.nodeAttributes,
        storageReads: shader.storageReads,
        nodeUpdates: shader.nodeUpdates,
        values: shader.uniforms,
      };
      // A hook may itself ask for an update. That covers this program too.
      if (saved.version !== material.version) {
        saved.version = material.version;
        saved.variants.clear();
        variant = null;
      }
      const inputs = new Set([...variant?.inputs ?? [], ...shader.geometryInputs ?? []]);
      if (inputs.size !== variant?.inputs.size) {
        sweep(saved);
        variant = { mrtId:mrt?.id, mrtVersion:mrt?.version, inputs, layouts:new Map() };
        saved.variants.set(variantKey, variant);
      }
      variant.used = true;
      variant.layouts.set(layout(inputs,object), entry);
    }
    if (saved.current !== entry) {
      saved.current = entry;
      Object.assign(renderer.properties.get(material), {
        currentProgram: renderer.info.programs[entry.id],
        uniforms: entry.values,
      });
    }
    return entry;
  };
}
