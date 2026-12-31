import { addMethodChaining, nodeObject } from "./tsl-core.js";
import { context } from "./tsl-flow.js";

// Contexts apply to opaque draws. Keep existing AO and irradiance inputs
// when screen-space lighting is composed with a material's own maps.
function occlusion(ao) {
  return (input,{material})=>material.transparent ? input : input ? input.mul(ao) : ao;
}
export function builtinAOContext(value,node=null) {
  return context(node,{getAO:occlusion(nodeObject(value))});
}
export function builtinGIContext(aoValue,giValue,node=null) {
  const ao=nodeObject(aoValue).max(.001),gi=nodeObject(giValue).div(ao);
  return context(node,{
    getAO:occlusion(ao),
    getGI(input,{material}) { return material.transparent ? input : input ? input.add(gi) : gi; },
  });
}
addMethodChaining("builtinAOContext",(node,ao)=>builtinAOContext(ao,node));
addMethodChaining("builtinGIContext",(node,ao,gi)=>builtinGIContext(ao,gi,node));

export function builtinShadowContext(value,light,node=null) {
  const multiplier=nodeObject(value);
  return context(node,{
    getShadow(source) {
      return source.light===light ? source.shadowColorNode.mul(multiplier) : source.shadowColorNode;
    },
  });
}
addMethodChaining("builtinShadowContext",(node,value,light)=>builtinShadowContext(value,light,node));
