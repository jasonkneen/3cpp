// Normalize the public shader declarations before inserting the engine's
// uniform block. Raw GLSL may provide its own version, attributes and outputs.
// A partial ShaderMaterial needs its own other stage. The lit mesh
// templates rely on an additional inter-stage interface and cannot fill in.
export const shaderDefaults = {
  vertexShader: "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
  fragmentShader: "void main(){gl_FragColor=vec4(1.,0.,0.,1.);}",
};

const builtins = new Set(["projectionMatrix","modelViewMatrix","normalMatrix",
  "modelMatrix","viewMatrix","cameraPosition","isOrthographic","instanceMatrix"]);
const fixed = {position:"vec3",normal:"vec3",tint:"vec3",uv:"vec2"};

function declarations(source,vertex,shader) {
  let text = source.replace(/^\s*#version\s+\d+(?:\s+es)?\s*$/gm,"");
  if (shader.raw) {
    text = text.replace(/\buniform\s+((?:(?:high|medium|low)p\s+)?(?:mat[34]|vec3|bool))\s+([\w,\s]+);/g,
      (_, type, names) => {
        const keep = names.split(",").map(s=>s.trim()).filter(k=>!builtins.has(k));
        return keep.length ? "uniform " + type + " " + keep.join(",") + ";" : "";
      });
  }
  if (vertex) {
    const attrs = /\b(?:layout\s*\(\s*location\s*=\s*\d+\s*\)\s*)?(?:attribute|in)\s+(?:(?:low|medium|high)p\s+)?(float|vec[234])\s+([\w,\s]+);/g;
    text = text.replace(attrs,(_,type,names) => names.split(",").map(n => {
      const name = n.trim();
      if (fixed[name] === type || (name === "color" && shader.vertexColors && type === "vec3") ||
          (name === "instanceColor" && shader.instanceColor && type === "vec3")) return "";
      return "attribute " + type + " " + name + ";";
    }).join("\n"));
  } else {
    shader.declaresOutput = !/\bgl_FragColor\b/.test(text) && /\bout\s+(?:(?:low|medium|high)p\s+)?vec4\s+\w+\s*;/.test(text);
    if (shader.declaresOutput && !/\blayout\s*\([^)]*location/.test(text))
      text = text.replace(/\bout\s+((?:(?:low|medium|high)p\s+)?vec4\s+\w+\s*;)/,"layout(location=0) out $1");
  }
  return text;
}

// Named uniform blocks use the same dynamically updated uniform packing as
// ordinary ShaderMaterial uniforms. A UBO instance may qualify member names.
function groups(text,shader,blocks) {
  if (!blocks?.length) return text;
  const block = /(?:layout\s*\([^)]*\)\s*)?uniform\s+(\w+)\s*\{([^}]+)\}\s*(\w*)\s*;/g;
  const renames = [];
  text = text.replace(block, (whole,name,body,instance) => {
    const group = blocks.find(g => g.name === name);
    if (!group) return whole;
    const fields = body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,"")
      .split(";").map(f=>f.trim()).filter(Boolean);
    if (fields.length !== group.uniforms.length)
      throw Error("Wrong number of uniforms in " + name);
    return fields.map((f,index) => {
      const match = f.match(/^((?:(?:high|medium|low)p\s+)?\w+)\s+(\w+)(\s*\[\s*\d+\s*\])?$/);
      if (!match) throw Error("Unsupported uniform block member " + f);
      const [,type,member,array] = match;
      const key = "group_" + name + "_" + member;
      const value = group.uniforms[index];
      shader.uniforms[key] = Array.isArray(value) ?
        {get value() { return value.map(u=>u.value); }} : value;
      const path = instance ? instance + "\\s*\\.\\s*" + member : member;
      renames.push([new RegExp("\\b"+path+"\\b","g"),key]);
      return "uniform " + type + " " + key + (array ?? "") + ";";
    }).join("\n");
  });
  for (const [pattern,value] of renames) text = text.replace(pattern,value);
  return text;
}

// The engine's draw blocks are anonymous in GLSL. A shader can legally
// declare e.g. a blur direction or a sky sun without knowing those fields.
// Rename only declared user uniforms, before injecting the engine preamble.
const drawFields = new Set([
  "projection","modelView","meshModelView","meshNormalMatrix","materialColor","meshColor",
  "emission","ambient","sun","direction","fog","options","coating","extra","reserved",
  "objectToWorld","lights","tint","copyColor","copyTint","gpuFrame","resultColor",
]);

function separateUniforms(shader) {
  const source=shader.vertexShader+"\n"+shader.fragmentShader;
  const declarations=/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+([^;{}]+);/g;
  const clashes=new Set();
  for (const [,names] of source.matchAll(declarations)) {
    for (const field of names.split(",")) {
      const name=field.trim().match(/^\w+/)?.[0];
      if (drawFields.has(name)) clashes.add(name);
    }
  }
  if (!clashes.size) return;
  const original=shader.uniforms;
  shader.uniforms={...original};
  for (const name of clashes) {
    let alias="cpp3User_"+name;
    while (source.includes(alias) || alias in shader.uniforms) alias+="_";
    Object.defineProperty(shader.uniforms,alias,{enumerable:true,get:()=>original[name]});
    const word=new RegExp("(?<!\\.)\\b"+name+"\\b","g");
    shader.vertexShader=shader.vertexShader.replace(word,alias);
    shader.fragmentShader=shader.fragmentShader.replace(word,alias);
  }
}

export function shaderInterface(material,shader) {
  shader.raw = material.isRawShaderMaterial;
  if (material.uniformsGroups?.length) shader.uniforms = {...shader.uniforms};
  for (const key of ["vertexShader","fragmentShader"]) {
    const source = groups(shader[key],shader,material.uniformsGroups);
    shader[key] = declarations(source,key === "vertexShader",shader);
  }
  separateUniforms(shader);
  if (shader.rgbaAttribute && !/attribute\s+vec4\s+color\s*;/.test(shader.vertexShader))
    shader.vertexShader = "attribute vec4 color;\n" + shader.vertexShader;
}
