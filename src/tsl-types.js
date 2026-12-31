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

// Plain numeric literals adapt to the explicitly typed operands. Preserve
// signedness only when every literal fits the corresponding 32-bit range.
const ranks={bool:0,uint:1,int:2,float:3};
export function promotedComponent(nodes,builder) {
  let component=null, low=Infinity, high=-Infinity;
  for (const node of nodes) {
    if (node==null) continue;
    if (node.isWeak) {
      const n=Math.trunc(node.value);
      low=Math.min(low,n);
      high=Math.max(high,n);
    } else {
      const type=builder ? builder.getComponentType(node.getNodeType(builder)) : scalarType(node.nodeType);
      if (!component || ranks[type]>ranks[component]) component=type;
    }
  }
  if (!component || (component==="bool" && low!==Infinity)) return "float";
  if (component==="uint" && !(low>=0 && high<=0xffffffff)) component="int";
  if (component==="int" && !(low>=-0x80000000 && high<=0x7fffffff)) return "float";
  return component;
}
