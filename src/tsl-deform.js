import { Node, vec4, varying } from "./tsl-core.js";

// The atlas is evaluated once per vertex. A graph may supply its own
// starting color without changing what vertexColor() reads from geometry.
export function morphColor(color) {
  const base=vec4(color);
  return varying(new Node("vec4",[base],s=>{
    const value=s.build(base);
    return s.geometry?.morphAttributes.color?.length && s.material?.vertexColors ?
      "cpp3MorphColor("+value+")" : value;
  },true));
}
