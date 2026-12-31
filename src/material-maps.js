import { Matrix3, Matrix4 } from "./math.js";
import { ShaderChunk } from "./core.js";
import {
  CubeRefractionMapping, EquirectangularReflectionMapping, EquirectangularRefractionMapping,
  AddOperation, MixOperation,
} from "./constants.js";
import { ObjectSpaceNormalMap, RGFormat, RG11_EAC_Format, RED_GREEN_RGTC2_Format } from "./constants.js";

export function classicEnvironment(m) {
  if (!m.envMap || !(m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return;
  if (m.envMap.isCubeTexture) return "CLASSIC_CUBE";
  if (m.envMap.mapping===EquirectangularReflectionMapping || m.envMap.mapping===EquirectangularRefractionMapping)
    return "CLASSIC_EQ";
}

// Maps whose include a hook replaced. The engine leaves sampling them to it.
const mapChunks={map:"map_fragment",roughnessMap:"roughnessmap_fragment",
  metalnessMap:"metalnessmap_fragment",normalMap:"normal_fragment_maps"};
// Maps whose macro, sampler and coordinate hooks can use by Three's names.
const namedMaps=["map","alphaMap","aoMap","lightMap","emissiveMap","roughnessMap","metalnessMap",
  "normalMap","bumpMap","specularMap"];
export function replacedMaps(before,after) {
  const has=(source,key)=>source.includes("#include <"+mapChunks[key]+">");
  return new Set(Object.keys(mapChunks).filter(key=>has(before,key) && !has(after,key)));
}

// Share the UV transform and sample across channels of packed textures.
// Samplers are assigned by the same program reflection as node and hook
// textures, leaving room for skin, morph, environment and shadow bindings.
export function mappedFragment(shader, m, lobes) {
  let source = shader.fragmentShader, header = "", sample = "", shading = "";
  const textures = new Map(), samplers = [], coords = new Set();
  function uniform(name,type,read) {
    header += "uniform " + type + " " + name + ";\n";
    shader.uniforms[name] = { get value(){ return read(); } };
  }
  // Attribute zero uses the base varying. glTF light maps and packed
  // textures may use a separate UV set from the diffuse surface.
  function coordinates(channel) {
    if (!channel) return lobes.includes("POINT_UV") ?
      "vec2(gl_PointCoord.x,1.-gl_PointCoord.y)" : "baseUV";
    if (!Number.isInteger(channel) || channel < 0) throw RangeError("Invalid texture channel");
    const name = "uv"+channel;
    if (!coords.has(channel)) {
      coords.add(channel);
      const varying = "varying vec2 surfaceUV"+channel+";\n";
      const attribute = new RegExp("attribute\\s+vec2\\s+"+name+"\\s*;").test(shader.vertexShader)
        ? "" : "attribute vec2 "+name+";\n";
      shader.vertexShader = attribute + varying + shader.vertexShader.replace(
        "#include <project_vertex>", "surfaceUV"+channel+"="+name+";\n#include <project_vertex>");
      header += varying;
    }
    return "surfaceUV"+channel;
  }
  function register(key) {
    const t = m[key];
    if (!t) return;
    if (textures.has(t)) return textures.get(t);
    const i = textures.size;
    textures.set(t,i);
    header += "uniform mat3 uvTransform" + i + ";\n";
    shader.uniforms["uvTransform"+i] = {
      get value() {
        const texture = m[key];
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        return texture.matrix;
      },
    };
    // A hook may read the coordinates in a function of its own.
    if (shader.hookedFragment) header += "vec2 coord" + i + ";\n";
    sample += (shader.hookedFragment ? "" : "vec2 ") + "coord" + i + "=(uvTransform" + i +
      "*vec3("+coordinates(t.channel)+",1.)).xy;\n";
    let name = "baseMap";
    if (key !== "map") {
      name = "detailMap" + i;
      header += "uniform highp sampler2D " + name + ";\n";
      shader.uniforms[name] = {get value(){return m[key];}};
    }
    samplers[i] = name;
    sample += "vec4 texel" + i + "=texture(" + name + ",coord" + i + ");\n";
    return i;
  }
  const replaced = shader.replacedMaps;
  if (replaced?.has("map")) source = source.replace("*texture(baseMap,baseUV)", "");
  if (m.map) {
    register("map");
    source = source.replaceAll("texture(baseMap,baseUV)", "texel0").replace(/\bvMapUv\b/g, "coord0");
  }
  if (shader.hookedFragment) for (const key of namedMaps) if (m[key]) {
    const i = register(key), name = key[0].toUpperCase()+key.slice(1);
    header += "#define USE_"+key.toUpperCase()+"\n";
    if (key==="normalMap") header += "#define USE_NORMALMAP_"+
      (m.normalMapType===ObjectSpaceNormalMap ? "OBJECTSPACE" : "TANGENTSPACE")+"\n";
    // The shared template already renames the base map.
    if (key!=="map") header += "#define "+key+" "+samplers[i]+"\n#define v"+name+"Uv coord"+i+"\n";
  }
  if (m.isSpecularGlossiness && m.specularGlossinessMap) {
    const i = register("specularGlossinessMap");
    shading += `specularFactor*=texel${i}.rgb;roughnessFactor=1.-(1.-roughnessFactor)*texel${i}.a;\n`;
  }
  if (m.roughnessMap && !replaced?.has("roughnessMap")) shading += "roughnessFactor*=texel" + register("roughnessMap") + ".g;\n";
  if (m.metalnessMap && !replaced?.has("metalnessMap")) shading += "metalnessFactor*=texel" + register("metalnessMap") + ".b;\n";
  if (m.aoMap || m.normalMap) {
    header += "uniform highp vec3 mapStrength;\n";
    shader.uniforms.mapStrength = {
      get value() { return [m.normalScale?.x ?? 1,m.normalScale?.y ?? 1,m.aoMapIntensity ?? 1]; },
    };
  }
  if (m.aoMap && !m.isNodeMaterial) shading += "indirectAO=mix(1.,texel" + register("aoMap") + ".r,mapStrength.z);\n";
  if (m.emissiveMap) shading += "totalEmissiveRadiance*=texel" + register("emissiveMap") + ".rgb;\n";
  // Node materials convert the sampled vec4 to a scalar. The classic
  // shaders explicitly use green for extra precision in RGB565 textures.
  if (m.alphaMap && !m.opacityNode)
    shading += "diffuseColor.a*=texel" + register("alphaMap") + (m.isNodeMaterial ? ".r;\n" : ".g;\n");
  if (m.isMeshPhongMaterial && m.specularMap) shading += "sStrength=texel" + register("specularMap") + ".r;\n";
  if (!shader.graphLighting && (lobes.includes("CLASSIC_CUBE") || lobes.includes("CLASSIC_EQ"))) {
    const cube=lobes.includes("CLASSIC_CUBE");
    const inverse=new Matrix4(),rotation=new Matrix3();
    uniform("reflectionMap",cube ? "highp samplerCube" : "highp sampler2D",()=>m.envMap);
    uniform("reflectionRotation","mat3",()=>
      rotation.setFromMatrix4(inverse.makeRotationFromEuler(m.envMapRotation).transpose()));
    const controls=new Float32Array(4);
    uniform("reflectionControl","vec4",()=>{
      const map=m.envMap;
      const refract=map.mapping===CubeRefractionMapping || map.mapping===EquirectangularRefractionMapping;
      controls[0]=m.reflectivity;
      controls[1]=refract ? m.refractionRatio : -1;
      controls[2]=m.combine;
      controls[3]=cube && !map.isRenderTargetTexture ? -1 : 1;
      return controls;
    });
    const strength=m.specularMap ? "texel"+register("specularMap")+".r*" : "";
    const at=cube ? "worldRay" :
      "vec2(atan(worldRay.z,worldRay.x)/6.28318530718,asin(clamp(worldRay.y,-1.,1.))/PI)+.5";
    source=source.replace("vec3 outgoingLight=rgb;",`vec3 outgoingLight=rgb;
    {
      vec3 eyeRay=isOrthographic?vec3(0.,0.,-1.):normalize(-vViewPosition);
      vec3 ray=reflectionControl.y<0.?reflect(eyeRay,normal):refract(eyeRay,normal,reflectionControl.y);
      vec3 worldRay=reflectionRotation*transpose(mat3(viewMatrix))*ray;
      worldRay.x*=reflectionControl.w;
      vec3 envColor=texture(reflectionMap,${at}).rgb;
      float amount=${strength}reflectionControl.x;
      if(reflectionControl.z==${AddOperation}.) outgoingLight+=envColor*amount;
      else outgoingLight=mix(outgoingLight,reflectionControl.z==${MixOperation}.?envColor:outgoingLight*envColor,amount);
    }`);
  }
  if (m.lightMap && !shader.graphLighting) {
    const baked = "texel" + register("lightMap") + ".rgb*(bakedScale/PI)";
    uniform("bakedScale","float",()=>m.lightMapIntensity ?? 1);
    if (m.isMeshBasicMaterial) shading += "diffuseColor.rgb*=" + baked + ";\n";
    else source = source.replace("vec3 indirect=ambient.rgb;", "vec3 indirect=ambient.rgb+"+baked+";");
  }
  if (m.isMeshBasicMaterial && !m.isNodeMaterial && m.aoMap) shading += "diffuseColor.rgb*=indirectAO;\n";

  // Channel assignments follow the physical surface parameters. Skip
  // textures for disabled lobes so they don't consume sampler bindings.
  const multiply = (slot,field,mask) => {
    if (m[slot]) shading += field + "*=texel" + register(slot) + "." + mask + ";\n";
  };
  if (lobes.includes("DIFFUSEROUGHNESS")) multiply("diffuseRoughnessMap","sDiffuseRoughness","r");
  if (lobes.includes("SPECULAR")) {
    multiply("specularColorMap","specularTint","rgb");
    multiply("specularIntensityMap","specularIntensity","a");
  }
  if (lobes.includes("CLEARCOAT")) {
    multiply("clearcoatMap","clearcoat","r");
    multiply("clearcoatRoughnessMap","clearcoatRoughness","g");
    if (m.clearcoatNormalMap) {
      uniform("coatScale","vec2",()=>m.clearcoatNormalScale ?? [1,1]);
      source = source.replace("sCoatN=nonPerturbedNormal;", "sCoatN=nonPerturbedNormal;\n" +
        perturb("sCoatN",register("clearcoatNormalMap"),"coatScale",false));
    }
  }
  if (lobes.includes("SHEEN")) {
    multiply("sheenColorMap","sheen","rgb");
    multiply("sheenRoughnessMap","sheenRoughness","a");
  }
  if (lobes.includes("TRANSMISSION")) {
    multiply("transmissionMap","transmission","r");
    multiply("thicknessMap","thickness","g");
  }
  if (lobes.includes("IRIDESCENCE")) {
    multiply("iridescenceMap","iridescence","r");
    if (m.iridescenceThicknessMap)
      shading += "iridescenceThickness=mix(physicalIridescence.w,iridescenceThickness,texel" +
        register("iridescenceThicknessMap") + ".g);\n";
  }
  if (lobes.includes("ANISOTROPY") && m.anisotropyMap) {
    const v = "texel"+register("anisotropyMap");
    shading += `anisotropy=mat2(anisotropy,vec2(-anisotropy.y,anisotropy.x))*
      normalize(2.*${v}.rg-1.)*${v}.b;\n`;
  }
  if (m.normalMap) {
    const n = register("normalMap");
    const rg = [RGFormat,RG11_EAC_Format,RED_GREEN_RGTC2_Format].includes(m.normalMap.format);
    if (replaced?.has("normalMap") ||
        (shader.hookedFragment && m.normalMapType !== ObjectSpaceNormalMap && /\btbn\b/.test(source))) {
      header += "#define normalScale mapStrength.xy\n" + (rg ? "#define USE_PACKED_NORMALMAP\n" : "");
      source = source.replace("/*surface_frame*/", `mat3 tbn=mat3(vec3(0.),vec3(0.),normal);
        ${frame("normal",n,"tbn[0]=tangent*basisScale;tbn[1]=bitangent*basisScale;")}`);
      // A hook edits the frame but leaves the map to the engine.
      if (!replaced?.has("normalMap")) shading += ShaderChunk.normal_fragment_maps;
    } else if (m.normalMapType === ObjectSpaceNormalMap)
      shading += `normal=normalize(normalMatrix*(texel${n}.xyz*2.-1.))*faceDirection;\n`;
    else shading += perturb("normal",n,"mapStrength.xy",rg);
  } else if (m.bumpMap) {
    const n = register("bumpMap");
    uniform("heightScale","float",()=>m.bumpScale ?? 1);
    // Forward differences in texture coordinates, including the wrap and
    // filtering mode. The signed determinant keeps back faces consistent.
    shading += `{
      vec3 dx=normalize(dFdx(-vViewPosition)),dy=normalize(dFdy(-vViewPosition));
      vec3 u=cross(dy,normal),v=cross(normal,dx);
      float area=dot(dx,u)*faceDirection;
      float dhx=texture(${samplers[n]},coord${n}+dFdx(coord${n})).r-texel${n}.r;
      float dhy=texture(${samplers[n]},coord${n}+dFdy(coord${n})).r-texel${n}.r;
      if(abs(area)>1.e-12)
        normal=normalize(abs(area)*normal-heightScale*sign(area)*(dhx*u+dhy*v));
    }\n`;
  }
  return header + source
    .replace("vec4 diffuseColor=", sample + "vec4 diffuseColor=")
    .replace(replaced?.has("normalMap") ? "/*surface_maps*/" : "#include <normal_fragment_maps>", shading);
}

// Derivative cotangent frame shared by the base and clearcoat surfaces.
// Reconstruct the positive Z hemisphere for two-channel normal maps.
function perturb(target,n,scale,rg) {
  return frame(target,n,`
      vec3 detail=texel${n}.xyz*2.-1.;
      ${rg ? "detail.z=sqrt(max(0.,1.-dot(detail.xy,detail.xy)));" : ""}
      detail.xy*=${scale}*basisScale;
      ${target}=normalize(tangent*detail.x+bitangent*detail.y+${target}*detail.z);`);
}
function frame(target,n,use) {
  return `{
    vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
    vec2 stx=dFdx(coord${n}),sty=dFdy(coord${n});
    vec3 a=cross(dy,${target}),b=cross(${target},dx);
    vec3 tangent=a*stx.x+b*sty.x,bitangent=a*stx.y+b*sty.y;
    float basisLength=max(dot(tangent,tangent),dot(bitangent,bitangent));
    if(basisLength>1.e-24){
      float basisScale=inversesqrt(basisLength)*faceDirection;
      ${use}
    }
  }\n`;
}

// Runs after graph lowering so an attribute already requested by a node
// can be reused. UV transforms and height controls remain live uniforms.
export function vertexMaps(shader,m,depth) {
  let declarations="",fragment="",start="",alpha="";
  const inputs=new Set();
  function coord(key,prefix) {
    const channel=m[key].channel ?? 0;
    if (!Number.isInteger(channel) || channel<0) throw RangeError("Invalid texture channel");
    const uv=channel ? "uv"+channel : "uv";
    if (channel && !inputs.has(uv) &&
        !new RegExp("\\battribute\\s+vec2\\s+"+uv+"\\s*;").test(shader.vertexShader)) {
      inputs.add(uv);
      declarations+="attribute vec2 "+uv+";\n";
    }
    const matrix=prefix+"Matrix";
    declarations+="uniform mat3 "+matrix+";\n";
    shader.uniforms[matrix]={get value(){
      const texture=m[key];
      if (texture.matrixAutoUpdate) texture.updateMatrix();
      return texture.matrix;
    }};
    return "("+matrix+"*vec3("+uv+",1.)).xy";
  }
  if (m.displacementMap) {
    const uv=coord("displacementMap","heightUV");
    declarations+="uniform highp sampler2D heightField;\nuniform vec2 heightRange;\n";
    shader.uniforms.heightField={get value(){return m.displacementMap;}};
    shader.uniforms.heightRange={get value(){return [m.displacementScale ?? 1,m.displacementBias ?? 0];}};
    start+="transformed+=normalize(objectNormal)*(textureLod(heightField,"+uv+",0.).r*heightRange.x+heightRange.y);\n";
  }
  if (depth) {
    for (const [key,name,sampler,component] of [
      ["map","coverageUV","baseMap","a"],["alphaMap","cutoutUV","cutoutMap",m._sourceMaterial?.isNodeMaterial ? "r" : "g"],
    ]) {
      if (!m[key] || (key==="alphaMap" && m.opacityNode)) continue;
      const varying="varying vec2 "+name+";\n";
      declarations+=varying;
      fragment+=varying;
      start+=name+"="+coord(key,name)+";\n";
      if (key==="alphaMap") {
        fragment+="uniform highp sampler2D cutoutMap;\n";
        shader.uniforms.cutoutMap={get value(){return m.alphaMap;}};
      }
      alpha+="diffuseColor.a*=texture("+sampler+","+name+")."+component+";\n";
    }
    shader.fragmentShader=fragment+shader.fragmentShader.replace("/*depth_alpha*/",alpha);
  }
  // Graphs read the displaced position. Hooks see it after skinning.
  const anchor=(m._sourceMaterial ?? m).isNodeMaterial ? "begin_vertex" : "displacementmap_vertex";
  if (start) shader.vertexShader=declarations+shader.vertexShader.replace(
    "#include <"+anchor+">","#include <"+anchor+">\n"+start);
}
