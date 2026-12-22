// One shader template for WebGL and Metal. Preserve Three's insertion points so
// game materials can inject code and retain live references to their uniforms.
import dfg from "./shaders/dfg.glsl";
import { radiancePars } from "./environment.js";
import { compileNodes } from "./tsl.js";
import { Vector4 } from "./spatial.js";
const vertex = `
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tint;
layout(location=3) in vec2 uv;
#include <common>
void main(){
 vertexTint=mix(vec3(1.),tint,mod(sun.w,2.));
 #include <beginnormal_vertex>
 #include <uv_vertex>
 #include <begin_vertex>
 #include <project_vertex>
}`;
// The one place fragments read a draw's own matrix.
const volumeScale =
  "vec3 scale=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz));";
const fragment = `
#include <common>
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
// Surface state shared by every light. Mode 2 is Lambert and 3 is toon.
vec3 sN,sV,sAlbedo,sF0,sSpecular,sScatter;
float sRough,sF90,sNV,sMode;
vec3 lightDiffuse=vec3(0.),lightSpecular=vec3(0.);
#ifdef USE_CLEARCOAT
vec3 sCoatN,lightCoat=vec3(0.);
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
 if(sMode==3.){
  float band=dot(sN,L)*.5+.5,soft=fwidth(band)*.5;
  lightDiffuse+=radiance*sAlbedo*mix(.7,1.,smoothstep(.7-soft,.7+soft,band));
  return;
 }
 float nl=clamp(dot(sN,L),0.,1.);
 vec3 irradiance=nl*radiance;
 if(sMode==2.){lightDiffuse+=irradiance*sAlbedo;return;}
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
 vec3 F=sF0*(1.-w)+w;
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
 lightDiffuse+=irradiance*sAlbedo*(1.-(sSpecular*(1.-w)+sF90*w));
 lightSpecular+=irradiance*F*visibility*distribution*sScatter;
}
void main(){
 #include <logdepthbuf_fragment>
 vec4 diffuseColor=materialColor*vec4(vertexTint,1.)*texture(baseMap,baseUV);
 #include <map_fragment>
 float metalnessFactor=ambient.w;
 vec3 totalEmissiveRadiance=emission.rgb;
 float faceDirection=gl_FrontFacing?1.:-1.;
 float roughness=emission.w;
 vec3 normal=normalize(viewNormal)*faceDirection;
 float indirectAO=1.;
 vec3 geometryNormal=normal;
 float clearcoat=coating.y,clearcoatRoughness=coating.z;
 /*physical_inputs*/
 #include <color_fragment>
 #include <roughnessmap_fragment>
 #include <metalnessmap_fragment>
 #include <normal_fragment_maps>
 #include <emissivemap_fragment>
 vec3 rgb=diffuseColor.rgb;
 if(direction.w>.5){
   vec3 V=normalize(vViewPosition),L=direction.xyz,H=normalize(V+L);
   float nl=max(dot(normal,L),0.),nv=max(dot(normal,V),0.);
   float nh=max(dot(normal,H),0.),vh=max(dot(V,H),0.);
   vec3 gradient=max(abs(dFdx(geometryNormal)),abs(dFdy(geometryNormal)));
   float geo=max(gradient.x,max(gradient.y,gradient.z));
   float rough=min(1.,max(.0525,roughnessFactor)+geo);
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
   sScatter=1.+f0*(1./Ess-1.);
   vec3 scatterF0=specularColor;
   // The metal's reflectance and the normal environment reflections bend to.
   vec3 scatterMetal=rgb;
   vec3 envNormal=normal;
#ifdef USE_CLEARCOAT
   sCoatN=geometryNormal;
   sCoatRough=min(1.,max(.0525,clearcoatRoughness)+geo);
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
   float sunLight=1.;
   /*sun_shadow*/
   shade(L,sun.rgb*sunLight);
   for(int i=0;i<int(coating.w);i++){
     int k=i*4;
     vec4 source=lights[k], power=lights[k+1], axis=lights[k+2], params=lights[k+3];
     if(source.w==0.){
       indirect+=mix(axis.xyz,power.xyz,.5+.5*dot(normal,source.xyz));
       continue;
     }
     vec3 delta=source.xyz+vViewPosition;
     float dist=length(delta);
     vec3 l=delta/max(dist,.00001);
     float atten=1./max(pow(dist,params.y),.01);
     if(power.w>0.)atten*=pow(max(0.,1.-pow(dist/power.w,4.)),2.);
     if(source.w==2.)atten*=smoothstep(axis.w,params.x,dot(l,axis.xyz));
     if(source.w==3.){l=source.xyz;atten=1.;}
     /*light_shadow*/
     shade(l,power.rgb*atten);
   }
   vec3 spec=lightSpecular;
   struct ReflectedLight {vec3 directSpecular;vec3 indirectSpecular;vec3 indirectDiffuse;};
   ReflectedLight reflectedLight=ReflectedLight(spec,vec3(1.),vec3(1.));
   #include <aomap_fragment>
   spec=reflectedLight.directSpecular;
   vec3 indirectDiffuse=sAlbedo*indirect*ambientWeight*indirectAO*reflectedLight.indirectDiffuse;
#ifdef USE_RADIANCE
   vec3 envIrradiance,envSpecular;
   mat3 envWorld=transpose(mat3(viewMatrix));
   {
    vec3 R=normalize(mix(reflect(-V,envNormal),envNormal,pow(rough,4.)));
    vec3 radiance=radianceSample(envWorld*R,rough)*radianceInfo.w;
    envIrradiance=radianceSample(envWorld*normal,1.)*radianceInfo.w;
    // Single and multiple scattering, for the dielectric and the metal.
    float Ems=1.-Ess;
    vec3 multi=single*average/(1.-Ems*average)*Ems;
    vec3 metalSingle=scatterMetal*dfg.x+specularF90*dfg.y;
    vec3 metalAverage=scatterMetal+(1.-scatterMetal)*.047619;
    vec3 metalMulti=metalSingle*metalAverage/(1.-Ems*metalAverage)*Ems;
    envSpecular=(radiance*mix(single,metalSingle,metalnessFactor)+envIrradiance*mix(multi,metalMulti,metalnessFactor))*indirectAO*reflectedLight.indirectSpecular;
    indirectDiffuse+=albedo*(1.-single-multi)*envIrradiance*indirectAO*reflectedLight.indirectDiffuse;
   }
#endif
#ifdef USE_SHEEN
   {
    float cover=sheenAlbedo(normal,V,sheenRoughness);
    indirectDiffuse*=1.-max(sheen.r,max(sheen.g,sheen.b))*cover;
    lightSheen+=indirect*sheen*cover*indirectAO;
#ifdef USE_RADIANCE
    lightSheen+=envIrradiance*sheen*cover*indirectAO;
    envSpecular*=1.-max(sheen.r,max(sheen.g,sheen.b))*cover;
#endif
   }
#endif
   vec3 diffuseLight=lightDiffuse+indirectDiffuse;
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
   rgb=diffuseLight+spec;
#ifdef USE_RADIANCE
   rgb+=envSpecular;
#endif
   /*environment*/
#ifdef USE_CLEARCOAT
#ifdef USE_RADIANCE
   {
    float coatNV=clamp(dot(sCoatN,V),0.,1.);
    vec2 coatDfg=DFGLUT(sCoatRough,coatNV);
    vec3 R=normalize(mix(reflect(-V,sCoatN),sCoatN,pow(sCoatRough,4.)));
    lightCoat+=radianceSample(envWorld*R,sCoatRough)*radianceInfo.w*(.04*coatDfg.x+coatDfg.y);
   }
#endif
   rgb=rgb*(1.-clearcoat*(.04+.96*fresnelWeight(clamp(dot(sCoatN,V),0.,1.))))+lightCoat*clearcoat;
#endif
#ifdef USE_SHEEN
   rgb+=lightSheen;
#endif
   rgb+=totalEmissiveRadiance;
 }
 if(options.z>0.)rgb=mix(rgb,fog.rgb,1.-exp(-options.z*options.z*vViewPosition.z*vViewPosition.z));
 else if(options.y>fog.w)rgb=mix(rgb,fog.rgb,smoothstep(fog.w,options.y,vViewPosition.z));
 if(diffuseColor.a<options.x)discard;
 resultColor=vec4(sun.w>=2.?rgb:toSRGB(rgb),diffuseColor.a);
}`;

const projection = `
 vec4 mv=modelView*vec4(transformed,1.);
 gl_Position=projection*mv;
 gl_PointSize=options.w;
 viewNormal=mat3(normalMatrix)*objectNormal;
 vViewPosition=-mv.xyz;
 vec4 mvPosition=mv;
 baseUV=vMapUv;`;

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
function sources(shader, metal, copies) {
  const all = copies === AllCopies;
  const header =
    (metal ? "#version 450\n" : "#version 300 es\nprecision highp float;\n") +
    (metal ? "layout(std140,binding=1)" : "layout(std140)") +
    ` uniform Draw {
 mat4 projection,${all ? "meshModelView,meshNormalMatrix" : "modelView,normalMatrix"};
 vec4 ${all ? "meshColor" : "materialColor"},emission,ambient,sun,direction,fog,options,coating;
 mat4 ${all ? "objectToWorld" : "modelMatrix"};
 vec4 extra[8];
 ${metal ? "vec4 lights[32];" : all ? "vec4 reserved[32];" : "mat4 instanceMatrix,objectToWorld; vec4 reserved[24];"}
};\n` +
    (copies ? "#define USE_INSTANCING\n" : "");
  const attributes = [];
  const varyings = new Map(),
    uniforms = new Map();
  function stage(text, vert) {
    const io = vert ? "out" : "in";
    function varying(type, name) {
      if (!varyings.has(name)) varyings.set(name, varyings.size);
      return (
        (metal ? "layout(location=" + varyings.get(name) + ") " : "") +
        io +
        " " +
        type +
        " " +
        name +
        ";"
      );
    }
    if (!shader.custom)
      text = text.replace(/\bnormalMatrix\b/g, "mat3(normalMatrix)");
    if (!shader.custom && !metal) {
      text = text
        .replace(/\bmap\b/g, "baseMap")
        .replace(/\bvColor\b/g, "vertexTint")
        .replace(/\bNUM_DIR_LIGHTS\b/g, "1")
        .replace(/directionalLights\[0\]\.direction/g, "direction.xyz");
    }
    // The draw transform already folds in the instance. Shaders that apply it
    // themselves need the original object and instance separately.
    if (copies && vert && text.includes("instanceMatrix"))
      text = text
        .replace(/\bmodelMatrix\b/g, "objectToWorld")
        .replace(/\bmodelViewMatrix\b/g, "(viewMatrix*objectToWorld)");
    if (!shader.custom)
      text = text.replace(/\bmodelViewMatrix\b/g, "modelView");
    const log = shader.logDepth && !metal;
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
    if (!vert && text.includes("#include <tonemapping_fragment>")) {
      text =
        `uniform float toneMappingExposure;
      vec3 filmic(vec3 c){
        c=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*c*(toneMappingExposure/.6);
        c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.432951)+.238081);
        return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*c,0.,1.);
      }\n` +
        text.replaceAll(
          "#include <tonemapping_fragment>",
          "if(sun.w<2.)gl_FragColor.rgb=filmic(gl_FragColor.rgb);",
        );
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
    const sampler = vert
      ? ""
      : (metal ? "layout(binding=0) " : "") + "uniform sampler2D baseMap;\n";
    // Instance data grows backwards from the end of the light block.
    if (vert)
      text = text.replace(
        /attribute\s+(float|vec[234])\s+(\w+)\s*;/g,
        (_, type, name) => {
          const slot = attributes.length,
            size = type === "float" ? 1 : Number(type[3]);
          if (slot >= 32) throw Error("Too many instanced attributes");
          attributes.push({ name, size });
          if (!metal)
            return (
              "layout(location=" +
              (4 + slot) +
              ") in " +
              type +
              " " +
              name +
              ";"
            );
          return (
            "\n#define " +
            name +
            " lights[" +
            (31 - slot) +
            "]." +
            "xyzw".slice(0, size) +
            "\n"
          );
        },
      );
    if (shader.custom) {
      const prefix = vert
        ? vertex.slice(0, vertex.indexOf("#include"))
        : "layout(location=0) out vec4 resultColor;\n";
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
      if (vert && metal)
        text =
          text.replace(/void\s+main\s*\(/, "void userMain(") +
          "\nvoid main(){userMain();gl_Position.z=.5*(gl_Position.z+gl_Position.w);}";
    }
    text = text
      .replace(/\btexture2D\b/g, "texture")
      .replace(/\btextureCube\b/g, "texture");
    let body = text.replace(
      /varying\s+(vec[234]|mat[234]|float)\s+([^;]+);/g,
      (_, type, names) =>
        names
          .split(",")
          .map((name) => varying(type, name.trim()))
          .join("\n"),
    );
    if (metal)
      body = body.replace(
        /uniform\s+(float|vec[234])\s+(\w+)\s*;/g,
        (_, type, name) => {
          if (!uniforms.has(name))
            uniforms.set(name, {
              index: uniforms.size,
              type,
              ref: shader.uniforms[name],
            });
          const u = uniforms.get(name);
          if (!u.ref || u.index >= 8 || u.type !== type)
            throw Error("Unsupported shader uniform " + name);
          return (
            "\n#define " +
            name +
            " extra[" +
            u.index +
            "]." +
            "xyzw".slice(0, type === "float" ? 1 : Number(type[3])) +
            "\n"
          );
        },
      );
    if (all && vert)
      body =
        body.replace(/void\s+main\s*\(/g, "void copyMain(") +
        "\nvoid main(){copyTint=copyColor;copyMain();}";
    return (
      header +
      (all ? allCopies[vert ? "vertex" : "fragment"] : "") +
      (metal
        ? ""
        : "layout(std140) uniform LocalLights {vec4 lights[1024];};\n") +
      (metal
        ? ""
        : "precision highp sampler3D;\n#define saturate(x) clamp(x,0.0,1.0)\n#ifndef PI\n#define PI 3.141592653589793\n#endif\n" +
          (log ? "#define USE_LOGDEPTHBUF\n" : "")) +
      (metal
        ? ""
        : "uniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\n") +
      shared +
      "\n" +
      sampler +
      body
        .replace("#include <uv_vertex>", "vec2 vMapUv=uv;")
        .replace(
          "#include <project_vertex>",
          projection +
            (metal ? "\ngl_Position.z=.5*(gl_Position.z+gl_Position.w);" : ""),
        )
        .replace(
          /#include <(common|uv_vertex|begin_vertex|color_fragment|roughnessmap_fragment|metalnessmap_fragment|normal_fragment_maps|emissivemap_fragment)>/g,
          "",
        )
    );
  }
  const vs = stage(shader.vertexShader, true),
    fs = stage(shader.fragmentShader, false);
  return { vs, fs, attributes, uniforms: [...uniforms.values()] };
}

// WebGL map variants. A shared occlusion/roughness/metalness atlas is
// fetched once, including when two rather than all three slots alias it.
export const mapSlots = [
  "map",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "normalMap",
  "specularGlossinessMap",
];
function mappedFragment(source, units, flat) {
  let header = "uniform highp vec3 mapStrength;\n",
    sample = "";
  units.forEach((unit, i) => {
    if (unit !== i) return;
    header += "uniform mat3 uvTransform" + i + ";\n";
    if (i) header += "uniform sampler2D detailMap" + i + ";\n";
    sample +=
      "vec2 coord" + i + "=(uvTransform" + i + "*vec3(baseUV,1.)).xy;\n";
    if (i)
      sample +=
        "vec4 texel" + i + "=texture(detailMap" + i + ",coord" + i + ");\n";
  });
  let shading = "";
  if (flat)
    shading +=
      "normal=geometryNormal=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));\n";
  if (units[5] >= 0)
    shading +=
      "specularFactor*=texel" +
      units[5] +
      ".rgb;roughnessFactor=1.-(1.-roughnessFactor)*texel" +
      units[5] +
      ".a;\n";
  if (units[1] >= 0) shading += "roughnessFactor*=texel" + units[1] + ".g;\n";
  if (units[2] >= 0) shading += "metalnessFactor*=texel" + units[2] + ".b;\n";
  if (units[3] >= 0)
    shading += "indirectAO=mix(1.,texel" + units[3] + ".r,mapStrength.z);\n";
  const n = units[4];
  if (n >= 0)
    shading += `
 // Cotangent frame from screen-space derivatives, including mirrored charts.
 vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
 vec2 stx=dFdx(coord${n}),sty=dFdy(coord${n});
 vec3 a=cross(dy,normal),b=cross(normal,dx);
 vec3 tangent=a*stx.x+b*sty.x,bitangent=a*stx.y+b*sty.y;
 float basisLength=max(dot(tangent,tangent),dot(bitangent,bitangent));
 if(basisLength>1.e-24){
   vec3 perturb=texel${n}.xyz*2.-1.;
   perturb.xy*=mapStrength.xy*inversesqrt(basisLength);
   normal=normalize(tangent*perturb.x+bitangent*perturb.y+normal*perturb.z);
 }
 `;
  if (units[0] === 0)
    source = source.replace(
      "texture(baseMap,baseUV)",
      "texture(baseMap,coord0)",
    );
  return (
    header +
    source
      .replace("vec4 diffuseColor=", sample + "vec4 diffuseColor=")
      .replace("#include <normal_fragment_maps>", shading)
  );
}

// Optional lobes compile in only for materials that use them.
function features(m) {
  const on = (key) => (m[key] ?? 0) > 0 || !!m[key + "Node"];
  const list = ["clearcoat", "sheen", "iridescence", "anisotropy"]
    .filter(on)
    .map((key) => key.toUpperCase());
  const tint = m.specularColor;
  if (
    m.isMeshPhysicalMaterial &&
    ((m.specularIntensity ?? 1) !== 1 ||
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
  let header = list.map((name) => "#define USE_" + name + "\n").join(""),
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
  if (list.includes("SHEEN")) {
    bind("physicalSheen", () => {
      const c = m.sheenColor ?? { r: 0, g: 0, b: 0 },
        k = m.sheen ?? 0;
      return [c.r * k, c.g * k, c.b * k, m.sheenRoughness ?? 1];
    });
    inputs +=
      "vec3 sheen=physicalSheen.rgb;float sheenRoughness=physicalSheen.a;";
  }
  if (list.includes("IRIDESCENCE")) {
    bind("physicalIridescence", () => [
      m.iridescence ?? 0,
      m.iridescenceIOR ?? 1.3,
      m.iridescenceThicknessRange?.[1] ?? 400,
      0,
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
  if (list.includes("RADIANCE")) header += radiancePars;
  shader.fragmentShader =
    header + shader.fragmentShader.replace("/*physical_inputs*/", inputs);
}

// Node slots and the template variable each one drives.
const nodeTypes = {
  colorNode: "vec4",
  opacityNode: "float",
  alphaTestNode: "float",
  normalNode: "vec3",
  roughnessNode: "float",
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
const nodeTargets = {
  roughnessNode: "roughnessFactor",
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
// Time counts from the first frame that reads it, as Three's does.
let started;
const clock = {
  get value() {
    return (performance.now() - (started ??= performance.now())) / 1000;
  },
};
// Lowers a material's node graph into the template at Three's anchors.
function applyNodes(material, shader) {
  const outputs = {};
  for (const [key, type] of Object.entries(nodeTypes))
    if (material[key] != null) outputs[key] = { node: material[key], type };
  const textures = [];
  const frag = compileNodes(outputs, false, textures);
  const vert = compileNodes(
    material.positionNode
      ? { positionNode: { node: material.positionNode, type: "vec3" } }
      : {},
    true,
    textures,
  );
  const r = frag.results;
  let assign = "";
  if (r.colorNode)
    assign += `diffuseColor=${r.colorNode}*vec4(vertexTint*materialColor.rgb,${r.opacityNode ? "1." : "materialColor.a"});\n`;
  if (r.opacityNode)
    assign += r.colorNode
      ? `diffuseColor.a*=${r.opacityNode};\n`
      : `diffuseColor.a=texture(baseMap,baseUV).a*${r.opacityNode};\n`;
  if (r.alphaTestNode)
    assign += `if(diffuseColor.a<=${r.alphaTestNode})discard;\n`;
  if (r.normalNode) assign += `normal=normalize(${r.normalNode});\n`;
  for (const [key, target] of Object.entries(nodeTargets))
    if (r[key]) assign += `${target}=${r[key]};\n`;
  const varyings = [];
  for (const [name, expr] of [
    ["nodePositionLocal", "transformed"],
    ["nodePositionWorld", "(modelMatrix*vec4(transformed,1.)).xyz"],
    ["nodeNormalLocal", "normal"],
  ])
    if (frag.inputs.has(name[4].toLowerCase() + name.slice(5)))
      varyings.push(["vec3", name, expr]);
  for (const [name, type] of frag.attributes)
    varyings.push([type, "nodeAttribute_" + name, name]);
  const attributes = new Map([...frag.attributes, ...vert.attributes]);
  let shared = "precision highp int;\n";
  for (const [type, name] of varyings) shared += `varying ${type} ${name};\n`;
  if (frag.inputs.has("time") || vert.inputs.has("time")) {
    shared += "uniform float nodeTime;\n";
    shader.uniforms.nodeTime = clock;
  }
  textures.forEach((value, i) => {
    shared += `uniform sampler2D nodeTexture${i};\n`;
    shader.uniforms["nodeTexture" + i] = { value };
  });
  shader.fragmentShader =
    shared +
    frag.functions +
    shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n" + frag.body + "\n" + assign,
    );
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
          vert.body +
          (vert.results.positionNode
            ? "\ntransformed=" + vert.results.positionNode + ";"
            : ""),
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n" +
          varyings.map(([, name, expr]) => name + "=" + expr + ";").join(""),
      );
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

export function materialPrograms(backend) {
  const caches = [new WeakMap(), new WeakMap(), new WeakMap()],
    variants = new Map();
  return (material, renderer, d, copies = Plain) => {
    // One material can cover plain meshes and copies at the same time.
    const cache = caches[copies];
    let entry = cache.get(material);
    // Transmission reads the frame behind it, which a backend must provide.
    const lobes = features(material).filter(
      (name) => name !== "TRANSMISSION" || backend.backdrop,
    );
    // Image-based lighting compiles in only while the scene has an environment.
    if (
      renderer._radiance &&
      material.isMeshStandardMaterial &&
      !material.fragmentShader
    )
      lobes.push("RADIANCE");
    if (
      !entry ||
      entry.version !== material.version ||
      entry.lobes !== lobes.join()
    ) {
      const shader = {
        uniforms: material.uniforms ?? {},
        defines: material.defines,
        vertexShader:
          material.vertexShader ??
          (material.map ? "#define USE_MAP\n" : "") + vertex,
        fragmentShader: material.fragmentShader ?? fragment,
      };
      if (material.isLineDashedMaterial)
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
      if (!material.fragmentShader) physicalInputs(material, shader, lobes);
      const nodeTextures = material.isNodeMaterial
        ? applyNodes(material, shader)
        : 0;
      material.onBeforeCompile(shader, renderer);
      shader.logDepth = renderer.capabilities.logarithmicDepthBuffer;
      shader.vertexShader = shader.vertexShader
        .replace("#include <begin_vertex>", "vec3 transformed=position;")
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal=normal;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <map_fragment>", "")
        .replace(
          "#include <roughnessmap_fragment>",
          "float roughnessFactor=emission.w;",
        )
        .replace("#include <aomap_fragment>", "");
      shader.custom =
        material.isShaderMaterial ||
        !shader.vertexShader.includes("#include <project_vertex>");
      let units;
      if (
        backend.maps &&
        !shader.custom &&
        (material.map || material.isMeshStandardMaterial)
      ) {
        const maps = mapSlots.map((key) => material[key]);
        units = maps.map((t, i) => (t ? (i ? maps.indexOf(t, 1) : 0) : -1));
        if (units.some((i) => i >= 0) || material.flatShading)
          shader.fragmentShader = mappedFragment(
            shader.fragmentShader,
            units,
            material.flatShading,
          );
        else units = undefined;
      }
      if (units && nodeTextures)
        throw Error("Texture nodes cannot be combined with material maps");
      const metal = backend.name === "Metal";
      let made = sources(shader, metal, copies),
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
        made = sources(shader, metal, OneCopy);
      }
      let { vs, fs, uniforms, attributes } = made;
      if (backend.shadow && !shader.custom && !material.isMeshBasicMaterial) {
        fs = fs
          .replace(
            "void main(){",
            `uniform highp sampler2D sunDepth;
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
            "sunLight=shadowVisibility(-vViewPosition,geometryNormal);",
          );
      }
      if (backend.localShadows && fs.includes("/*light_shadow*/")) {
        fs = fs
          .replace("void main(){", localShadow + "void main(){")
          .replace(
            "/*light_shadow*/",
            "if(params.z>0.&&localShadowOn>0.)atten*=localShadowed(int(params.z)-1,source.w,delta,geometryNormal);",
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
     vec3 R=world*reflect(-V,normal);
     vec3 reflected=textureLod(probeMap,R,rough*probeParams.x).rgb;
     vec3 irradiance=textureLod(probeMap,world*normal,probeParams.x).rgb;
     vec4 coeff=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
     float v=min(coeff.x*coeff.x,exp2(-9.28*nv))*coeff.x+coeff.y;
     vec2 ab=vec2(-1.04,1.04)*v+coeff.zw;
     vec3 specWeight=f0*ab.x+ab.y;
     rgb+=probeParams.y*indirectAO*(albedo*irradiance*reflectedLight.indirectDiffuse*(1.-specWeight)+reflected*specWeight*reflectedLight.indirectSpecular);
   }`,
          );
      }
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
          isReady: () =>
            !ext ||
            renderer
              .getContext()
              .getProgramParameter(program, ext.COMPLETION_STATUS_KHR),
        });
      }
      entry = {
        version: material.version,
        lobes: lobes.join(),
        id,
        together,
        uniforms,
        attributes,
        units,
        values: shader.uniforms,
      };
      Object.assign(renderer.properties.get(material), {
        currentProgram: renderer.info.programs[id],
        uniforms: shader.uniforms,
      });
      cache.set(material, entry);
    }
    for (const { index, ref, type } of entry.uniforms) {
      const offset = 96 + 4 * index;
      if (type === "float") d[offset] = ref.value;
      else ref.value.toArray(d, offset);
    }
    return entry;
  };
}
