import { Node } from "./tsl-core.js";

// A material input is read-only (and can be a sampled texture). Its surface
// property is writable during setupVariants and must stay live for all lights
// and outputs. Ordinary graphs can still read the original expression.
export function surfaceProperty(key,source) {
  return new Node(source.nodeType,[],s=>
    (!s.vertex && s.link.surfaceFields?.[key]) || s.build(source),true);
}

export function prepareSurfaceFields(material,shader,link) {
  if (material.isMeshPhongMaterial) {
    link.surfaceFields={shininess:"sShininess",specularColor:"sPhong"};
    return "";
  }
  if (!material.isMeshStandardMaterial) return "";
  const fields=link.surfaceFields={
    specularColor:"nodeSpecular",specularColorBlended:"nodeF0",specularF90:"nodeF90",
    diffuseContribution:"nodeAlbedo",ior:"nodeIOR",
  };
  const active=name=>material[name]>0 || material[name+"Node"]!=null;
  if (active("clearcoat")) {
    fields.clearcoat="clearcoat";
    fields.clearcoatRoughness="clearcoatRoughness";
  }
  if (active("diffuseRoughness")) fields.diffuseRoughness="sDiffuseRoughness";
  if (active("sheen")) Object.assign(fields,{sheen:"sheen",sheenRoughness:"sheenRoughness"});
  if (active("iridescence")) Object.assign(fields,{
    iridescence:"iridescence",iridescenceIOR:"iridescenceIOR",iridescenceThickness:"iridescenceThickness",
  });
  if (active("transmission")) Object.assign(fields,{
    transmission:"transmission",thickness:"thickness",
    attenuationDistance:"attenuationDistance",attenuationColor:"attenuationColor",
  });
  // Both lighting paths consume the same post-hook values. Geometric
  // roughness has already been added, including on the clearcoat layer.
  shader.fragmentShader=shader.fragmentShader
    .replace("float rough=min(1.,max(.045,roughnessFactor)+geo);","float rough=roughnessFactor;")
    .replace("sCoatRough=min(1.,max(.045,clearcoatRoughness)+geo);","sCoatRough=clearcoatRoughness;")
    .replace("vec3 albedo=rgb*(1.-metalnessFactor);",
      "specularColor=nodeSpecular;specularF90=nodeF90;f0=nodeF0;vec3 albedo=nodeAlbedo;");
  return "vec3 nodeSpecular=vec3(.04),nodeF0=vec3(.04),nodeAlbedo=diffuseColor.rgb;"+
    "float nodeF90=1.,nodeIOR=1.5;\n";
}
