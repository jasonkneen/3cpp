export const SIZE = { bool: 1, int: 1, uint: 1, float: 1, vec2: 2, vec3: 3, vec4: 4 };
for (const n of [2, 3, 4]) {
  for (const prefix of ["i", "u", "b"]) SIZE[prefix + "vec" + n] = n;
  SIZE["mat" + n] = n * n;
}
export const scalarType = type => {
  if (type.startsWith("ivec")) return "int";
  if (type.startsWith("uvec")) return "uint";
  if (type.startsWith("bvec")) return "bool";
  return SIZE[type] === 1 ? type : "float";
};
export const vectorType = (base, size) => size === 1 ? base :
  ({float:"", int:"i", uint:"u", bool:"b"}[base] + "vec" + size);
export const VECTOR = [null, "float", "vec2", "vec3", "vec4"];
export const isInteger = (type) => type === "int" || type === "uint";
