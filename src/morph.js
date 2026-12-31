import { DataTexture, RGBAFormat } from "./core.js";
import { FloatType } from "./constants.js";
import { values } from "./engine.js";

// Targets are immutable between attribute version bumps. Cache a packed
// RGBA32F atlas per geometry. Weight changes never upload the mesh again.
const atlases = new WeakMap();
const fields = { position: "position", normal: "normal", color: "tint" };
function atlasFor(g) {
  const records = [];
  for (const field in fields) {
    const targets = g.morphAttributes[field];
    if (!targets) continue;
    targets.forEach((attr, index) => records.push({
      field, index, attr, version: (attr.data ?? attr).version,
    }));
  }
  if (!records.length) return null;
  const cached = atlases.get(g);
  const count = g.attributes.position.count;
  if (cached && cached.count === count && cached.records.length === records.length &&
      cached.records.every((r,i) => r.attr === records[i].attr && r.version === records[i].version &&
        r.index === records[i].index && r.field === records[i].field))
    return cached;
  if (cached) cached.dispose();
  const width = Math.min(count, 2048), rows = Math.ceil(count / width);
  if (rows * records.length > 8192) throw RangeError("Morph target atlas too large");
  const data = new Float32Array(4 * width * rows * records.length);
  for (const [slot, { attr }] of records.entries()) {
    if (attr.count !== count || attr.itemSize < 3)
      throw RangeError("Inconsistent morph target vertex count or dimensions");
    const pixels=values(attr,4,Float32Array,count,[0,0,0,records[slot].field==="color" ? 1 : 0]);
    data.set(pixels,4*width*rows*slot);
  }
  const texture = new DataTexture(data, width, rows * records.length, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  function dispose() {
    texture.dispose();
    atlases.delete(g);
    g.removeEventListener("dispose", dispose);
  }
  const layout = records.map(r => fields[r.field] + r.index + "x" + r.attr.itemSize).join("_");
  const packed = { count, records, texture, rows, layout, dispose };
  g.addEventListener("dispose", dispose);
  atlases.set(g, packed);
  return packed;
}

// Morph vertices in bind space, then skin in the vertex stage. Geometry,
// including joint indices and weights, is immutable between version changes.
export function morphInputs(o, updated) {
  const skeleton = o.isSkinnedMesh && o.skeleton;
  if (!skeleton && !o.morphTargetInfluences?.length && !o.morphTexture) return null;
  const g = o.geometry;
  const count = g.attributes.position?.count;
  if (!count) return null;
  const atlas = atlasFor(g);
  if (!atlas && !skeleton) return null;
  const weights = atlas && o.morphTexture;
  const relative = g.morphTargetsRelative;
  const uniforms = {};
  if (atlas) uniforms.morphRows = { value: atlas.rows };
  if (weights) uniforms.morphInstance = { value: 0 };
  else if (atlas) o.morphTargetInfluences.forEach((value,i) => {
    uniforms["morphWeight" + i] = { value };
  });
  if (skeleton) {
    const { skinIndex, skinWeight } = g.attributes;
    if ([skinIndex, skinWeight].some(a => a?.itemSize !== 4 || a.count !== count))
      throw Error("Invalid joint data");
    if (!skeleton.bones.length) throw Error("Skeleton has no bones");
    if (updated && !updated.has(skeleton)) {
      if (!skeleton.boneTexture) skeleton.computeBoneTexture();
      skeleton.update();
      updated.add(skeleton);
    }
    o.bindMatrixInverse.copy(o.bindMode === "detached" ? o.bindMatrix : o.matrixWorld).invert();
    uniforms.skinBind = { value: o.bindMatrix };
    uniforms.skinInverse = { value: o.bindMatrixInverse };
  }
  const key = (atlas?.layout ?? "") + (weights ? "_instances" : "") +
    (relative ? "_relative" : "") + (skeleton ? "_skin" : "");
  return { atlas, weights, relative, uniforms, key, skeleton };
}

// Promote the color stream only for RGBA inputs. Keep vertexColor() raw
// and pass the morphed result independently to the material.
export function vertexColors(shader,material,targets) {
  if (!targets && !shader.vertexAlpha) return;
  const useAlpha=shader.vertexAlpha;
  const hasAlpha=shader.rgbaAttribute;
  let input=hasAlpha ? "color" : "vec4(tint,1.)";
  if (hasAlpha && !/attribute\s+vec4\s+color\s*;/.test(shader.vertexShader))
    shader.vertexShader="attribute vec4 color;\n"+shader.vertexShader;
  if (targets) {
    shader.morphRGBA=targets[0].itemSize===4 || (!material.isNodeMaterial && hasAlpha);
    input="cpp3MorphColor("+input+")";
  }
  shader.vertexShader=shader.vertexShader.replace("vertexTint=mix(vec3(1.),tint,mod(sun.w,2.));",
    "vec4 meshTint="+input+";vertexTint=meshTint.rgb;"+(useAlpha ? "vertexAlpha=meshTint.a;" : ""));
  if (useAlpha) {
    const alpha="varying float vertexAlpha;\n";
    shader.vertexShader=alpha+shader.vertexShader;
    shader.fragmentShader=alpha+shader.fragmentShader.replace("vec4(vertexTint,1.)","vec4(vertexTint,vertexAlpha)");
  }
}

// Hooked shaders keep the attributes as they are and deform transformed and
// objectNormal at Three's places instead, marked for this by the materials.
export function morphVertex(source, { atlas, weights, relative, skeleton }, attributes, rgba, hooked = false) {
  let defs = "", start = "";
  const moved = {position:"",normal:""}, sums = {position:"1.",normal:"1."};
  const local = {position:"transformed",normal:"objectNormal"};
  if (atlas) {
    defs = "uniform highp sampler2D morphAtlas;\nuniform int morphRows;\n";
    if (weights) defs += "uniform highp sampler2D morphWeights;\nuniform int morphInstance;\n";
    start = "int morphWidth=textureSize(morphAtlas,0).x;\n" +
      "ivec2 morphUV=ivec2(gl_VertexID%morphWidth,gl_VertexID/morphWidth);\n";
  }
  const colored=source.includes("cpp3MorphColor(");
  if (colored) {
    defs+="vec4 morphSum;\nfloat morphBase;\nvec4 cpp3MorphColor(vec4 c){return "+
      (rgba ? "c*morphBase+morphSum" : "vec4(c.rgb*morphBase+morphSum.rgb,c.a)")+";}\n";
    start+="morphSum=vec4(0.);morphBase=1.;\n";
  }
  const repeat={};
  for (const field of ["position","normal"]) {
    const prefix="cpp3"+field[0].toUpperCase()+field.slice(1);
    if (source.includes(prefix+"Delta")) {
      repeat[field]=prefix;
      start+="float "+prefix+"Base=1.;\n";
    }
  }
  const inputs = new Set(), indices = new Set();
  function writable(name) {
    const base = "base_" + name;
    if (!inputs.has(name)) {
      inputs.add(name);
      source = source.replace("in vec3 " + name + ";", "in vec3 " + base + ";\nvec3 " + name + ";");
      start += name + "=" + base + ";\n";
    }
    return base;
  }
  atlas?.records.forEach(({field,index},slot) => {
    const name = field === "color" && source.includes("in vec3 color;") ? "color" : fields[field];
    const weight = "morphWeight" + index;
    if (!indices.has(index)) {
      indices.add(index);
      if (weights) start += "float " + weight + "=texelFetch(morphWeights,ivec2(" + (index+1) +
        ",gl_InstanceID+morphInstance),0).r;\n";
      else defs += "uniform float " + weight + ";\n";
    }
    const sample="texelFetch(morphAtlas,morphUV+ivec2(0," + slot + "*morphRows),0)";
    if (field==="color" && colored) {
      if (!relative) start+="morphBase-="+weight+";\n";
      start+="morphSum+="+sample+"*"+weight+";\n";
      return;
    }
    if (field==="color" && !source.includes("in vec3 color;")) return;
    if (hooked && field!=="color") {
      if (!relative) sums[field]+="-"+weight;
      moved[field]+=local[field]+"+="+sample+".xyz*"+weight+";\n";
      return;
    }
    const base = writable(name);
    if (repeat[field] && !relative) start+=repeat[field]+"Base-="+weight+";\n";
    start += name + "+=("+sample+".xyz" +
      (relative ? "" : "-" + base) + ")*" + weight + ";\n";
  });
  // Retain the weighted offsets only if a graph applies another pass.
  // A second application reuses the atlas reads and the same bone pose.
  for (const [field,prefix] of Object.entries(repeat))
    start+="vec3 "+prefix+"Delta="+field+"-base_"+field+"*"+prefix+"Base;\n";
  if (hooked) for (const field of ["position","normal"]) if (moved[field])
    source=source.replace("/*morph_"+field+"*/",local[field]+"*=("+sums[field]+")"+";\n"+moved[field]);
  if (skeleton) {
    if (!hooked) {
      writable("position");
      writable("normal");
    }
    for (const name of ["skinIndex", "skinWeight"]) {
      if (attributes.some(a => a.name === name)) continue;
      if (attributes.length === 12) throw RangeError("No free vertex attributes for skinning");
      defs += "layout(location=" + (4 + attributes.length) + ") in vec4 " + name + ";\n";
      attributes.push({ name, size: 4 });
    }
    defs += `uniform highp sampler2D skinBones;
uniform mat4 skinBind;
uniform mat4 skinInverse;
mat4 bonePose(float index){
 int w=textureSize(skinBones,0).x;
 int b=int(index)*4;
 ivec2 p=ivec2(b%w,b/w);
 return mat4(texelFetch(skinBones,p,0),texelFetch(skinBones,p+ivec2(1,0),0),
   texelFetch(skinBones,p+ivec2(2,0),0),texelFetch(skinBones,p+ivec2(3,0),0));
}
`;
    start += `mat4 blendSkin=bonePose(skinIndex.x)*skinWeight.x+
 bonePose(skinIndex.y)*skinWeight.y+
 bonePose(skinIndex.z)*skinWeight.z+
 bonePose(skinIndex.w)*skinWeight.w;
 mat4 skinTransform=skinInverse*blendSkin*skinBind;
`;
    if (hooked) source=source
      .replace("/*skin_normal*/","objectNormal=mat3(skinTransform)*objectNormal;")
      .replace("/*skin_position*/","transformed=(skinTransform*vec4(transformed,1.)).xyz;");
    else start += "position=(skinTransform*vec4(position,1.)).xyz;\nnormal=mat3(skinTransform)*normal;\n";
  }
  // Velocity uses the bind-space input before this frame's morph and skin.
  if (inputs.has("position")) source=source.replace(/vec3 nodePreviousLocal=[^;]+;/,line=>
    line.replace(/\bposition\b/g,"base_position"));
  if (inputs.has("position")) source=source.replaceAll("cpp3GeometryPosition","base_position");
  if (inputs.has("normal")) source=source.replaceAll("cpp3GeometryNormal","base_normal");
  return source.replace(/void\s+(?:copyMain|main)\s*\(\s*(?:void)?\s*\)\s*\{/,entry=>defs+entry+"\n"+start);
}
