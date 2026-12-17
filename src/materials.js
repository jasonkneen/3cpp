// One shader template for WebGL and Metal. Preserve Three's insertion points so
// game materials can inject code and retain live references to their uniforms.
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
const fragment = `
#include <common>
layout(location=0) out vec4 resultColor;
vec3 toSRGB(vec3 x){
 x=max(x,vec3(0.));
 return mix(12.92*x,1.055*pow(x,vec3(1./2.4))-.055,step(vec3(.0031308),x));
}
// Correlated Smith visibility and GGX distribution. Light intensities in
// the draw block already include the reciprocal pi for Lambertian diffuse.
vec3 specularBRDF(vec3 f0,float rough,float nl,float nv,float nh,float vh){
 float alpha=rough*rough, a2=alpha*alpha;
 float denominator=nh*nh*(a2-1.)+1.;
 float distribution=a2/(denominator*denominator);
 float visibility=.5/max(1.e-6,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 vec3 fresnel=mix(f0,vec3(1.),exp2((-5.55473*vh-6.98316)*vh));
 return fresnel*visibility*distribution;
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
   vec3 f0=mix(vec3(coating.x),rgb,metalnessFactor);
   vec3 spec=specularBRDF(f0,rough,nl,nv,nh,vh);
   if(direction.w==2.)spec=vec3(0.);
   vec3 albedo=rgb*(1.-metalnessFactor);
   struct ReflectedLight {vec3 directSpecular;vec3 indirectSpecular;vec3 indirectDiffuse;};
   ReflectedLight reflectedLight=ReflectedLight(spec,vec3(1.),vec3(1.));
   #include <aomap_fragment>
   spec=reflectedLight.directSpecular;
   rgb=rgb*(1.-metalnessFactor)*(ambient.rgb*indirectAO*reflectedLight.indirectDiffuse+sun.rgb*nl)+spec*sun.rgb*nl+totalEmissiveRadiance;
   for(int i=0;i<int(coating.w);i++){
     int k=i*4;
     vec4 source=lights[k], power=lights[k+1], axis=lights[k+2], params=lights[k+3];
     if(source.w==0.){
       rgb+=albedo*indirectAO*mix(axis.xyz,power.xyz,.5+.5*dot(normal,source.xyz));
       continue;
     }
     vec3 delta=source.xyz+vViewPosition;
     float dist=length(delta);
     vec3 l=delta/max(dist,.00001);
     float atten=1./max(pow(dist,params.y),.01);
     if(power.w>0.)atten*=pow(max(0.,1.-pow(dist/power.w,4.)),2.);
     if(source.w==2.)atten*=smoothstep(axis.w,params.x,dot(l,axis.xyz));
     if(source.w==3.){l=source.xyz;atten=1.;}
     float cosine=max(dot(normal,l),0.);
     vec3 halfV=normalize(l+V);
     vec3 highlight=direction.w==2.?vec3(0.):specularBRDF(f0,rough,cosine,nv,max(0.,dot(normal,halfV)),max(0.,dot(V,halfV)));
     rgb+=(albedo+highlight)*power.rgb*cosine*atten;
   }
   if(coating.y>0.){
     float amount=coating.y;
     float reflection=.04+.96*exp2((-5.55473*nv-6.98316)*nv);
     float coatRough=min(1.,max(.0525,coating.z)+geo);
     rgb=rgb*(1.-amount*reflection)+amount*sun.rgb*nl*specularBRDF(vec3(.04),coatRough,nl,nv,nh,vh);
   }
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
function sources(shader, metal) {
  const header =
    (metal ? "#version 450\n" : "#version 300 es\nprecision highp float;\n") +
    (metal ? "layout(std140,binding=1)" : "layout(std140)") +
    ` uniform Draw {
 mat4 projection,modelView,normalMatrix;
 vec4 materialColor,emission,ambient,sun,direction,fog,options,coating;
 mat4 modelMatrix;
 vec4 extra[8];
 ${metal ? "vec4 lights[32];" : "mat4 instanceMatrix,objectToWorld; vec4 reserved[24];"}
};\n`;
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
      if (vert && text.includes("instanceMatrix")) {
        // The draw transform already folds in the instance. Shader hooks
        // also need access to the original object and instance separately.
        text = text
          .replace(/\bmodelMatrix\b/g, "objectToWorld")
          .replace(/\bmodelViewMatrix\b/g, "(viewMatrix*objectToWorld)");
      }
    }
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
    return (
      header +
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

export function materialPrograms(backend) {
  const cache = new WeakMap(),
    variants = new Map();
  return (material, renderer, d) => {
    let entry = cache.get(material);
    if (!entry || entry.version !== material.version) {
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
              "vec3 f0=specularFactor;metalnessFactor=max(max(f0.r,f0.g),f0.b);",
            );
      }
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
      let { vs, fs, uniforms, attributes } = sources(
        shader,
        backend.name === "Metal",
      );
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
            "vec3 spec=specularBRDF",
            "nl*=shadowVisibility(-vViewPosition,geometryNormal);\nvec3 spec=specularBRDF",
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
            "spec*sun.rgb*nl+totalEmissiveRadiance;",
            `spec*sun.rgb*nl+totalEmissiveRadiance;
   if(probeParams.y>0.){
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
        id,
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
