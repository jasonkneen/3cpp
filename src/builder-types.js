import { SIZE, scalarType, vectorType, promotedComponent } from "./tsl-types.js";
import { NodeUtils } from "./tsl-utils.js";
import { NormalBlending } from "./constants.js";
import { TextureBuilder } from "./tsl-sampling.js";

const buffers=new Map([
  [Float32Array,"float"],[Uint8Array,"uint"],[Uint16Array,"uint"],[Uint32Array,"uint"],
  [Int8Array,"int"],[Int16Array,"int"],[Int32Array,"int"],
]);
const textures=new Set(["texture","cubeTexture","storageTexture","texture3D"]);
const references=new Set(["void","property","sampler","samplerComparison","depthTexture",...textures]);

// Keep node types in the portable TSL spelling up to the final language
// conversion. Attribute normalization changes the shader's component type.
export class BuilderTypes extends TextureBuilder {
  isFlatShading() { return !!this.material?.flatShading || !this.geometry?.hasAttribute("normal"); }
  isOpaque() {
    const m=this.material;
    return !!m && !m.transparent && m.blending===NormalBlending && !m.alphaToCoverage;
  }
  isInteger(type) { return /^(?:[iu]vec[234]|u?int)$/.test(type); }
  isMatrix(type) { return /^mat[234]$/.test(type); }
  isVector(type) { return /^[biu]?vec[234]$/.test(type); }
  isScalar(type) { return SIZE[type]===1; }
  isReference(type) { return references.has(type); }
  getType(type) { return type==="color" ? "vec3" : type; }
  getVectorType(type) { return type==="color" ? "vec3" : textures.has(type) ? "vec4" : type; }
  getPromotedComponentType(...nodes) { return promotedComponent(nodes,this); }
  getComponentType(type) {
    const name=this.getVectorType(type);
    if (SIZE[name]) return scalarType(name);
    return null;
  }
  getTypeLength(type) { return SIZE[this.getVectorType(type)] ?? 0; }
  getTypeFromLength(length,component="float") {
    if (length===9 || length===16) return "mat"+Math.sqrt(length);
    if (length===4 && component==="mat2") return "mat2";
    return length>0 && length<=4 ? vectorType(component,length) : undefined;
  }
  getTypeFromArray(array) { return buffers.get(array.constructor); }
  getTypeFromAttribute(attr) {
    const buffer=attr.isInterleavedBufferAttribute ? attr.data : attr;
    const component=attr.normalized || attr.isFloat16BufferAttribute ? "float" : this.getTypeFromArray(buffer.array);
    return this.getTypeFromLength(attr.itemSize,component);
  }
  getElementType(type) { return this.isMatrix(type) ? this.getVectorFromMatrix(type) : this.getComponentType(type); }
  getVectorFromMatrix(type) { return type.replace("mat","vec"); }
  getOutputType(index=0) {
    const texture=this.renderer?.getRenderTarget?.()?.textures[index];
    return texture ? NodeUtils.getTextureType(texture) : "vec4";
  }
  getComponentTypeFromTexture(texture) { return this.getComponentType(NodeUtils.getTextureType(texture)); }
  changeComponentType(type,component) { return this.getTypeFromLength(this.getTypeLength(type),component); }
  getIntegerType(type) { return this.isInteger(type) ? type : this.changeComponentType(type,"int"); }
  getMethod(method) { return method; }
  getPropertyName(value) { return value.name; }
  getDeclarationName(value,stage) { return this.getPropertyName(value,stage); }
  getFloatPackingMethod(encoding,layout="2x16") { return this.getMethod("floatpack_"+encoding+"_"+layout); }
  getFloatUnpackingMethod(encoding,layout="2x16") { return this.getMethod("floatunpack_"+encoding+"_"+layout); }
  getTernary(cond,a,b) { return cond+" ? "+a+" : "+b; }
  getVectorSelect(cond,a,b,type) {
    if (this.getComponentType(type)==="float") return "mix( "+b+", "+a+", "+cond+" )";
    const values=Array.from("xyzw".slice(0,this.getTypeLength(type)),c=>
      this.getTernary("("+cond+")."+c,"("+a+")."+c,"("+b+")."+c));
    return this.getType(type)+"( "+values.join(", ")+" )";
  }
  generateArray(type,count,values=null) {
    const parts=Array.from({length:count},(_,i)=>values?.[i]?.build(this,type) ?? this.generateConst(type));
    return this.generateArrayDeclaration(type,count)+"( "+parts.join(", ")+" )";
  }
  generateStruct(type,layout,values=null) {
    const fields=layout.map(({type,name})=>values?.[name]?.build?.(this,type) ?? this.generateConst(type));
    return type+"( "+fields.join(", ")+" )";
  }
  generateArrayDeclaration(type,count) { return this.getType(type)+"[ "+count+" ]"; }
  getVar(type,name,count=null) {
    return (count==null ? this.getType(type) : this.generateArrayDeclaration(type,count))+" "+name;
  }
  generateVarStatement(...args) { return this.getVar(...args); }
  generateConstStatement(type,name) { return "const "+this.getVar(type,name); }
  generateLetStatement(type,name) { return this.getVar(type,name); }
  generateConst(type,value) {
    type=this.getVectorType(type);
    const size=this.getTypeLength(type);
    if (!size) throw TypeError("Invalid constant type "+type);
    if (size===1) {
      if (type==="bool") return value ? "true" : "false";
      if (type==="uint") return (value>>>0)+"u";
      if (type==="int") return String(value|0);
      if (Number.isNaN(value)) return "(0.0 / 0.0)";
      if (value===Infinity || value===-Infinity) return (value<0 ? "-" : "")+"(1.0 / 0.0)";
      const text=String(value ?? 0);
      return /[.e]/i.test(text) ? text : text+".0";
    }
    const v=value ?? NodeUtils.getValueFromType(type);
    const data=v?.elements ?? v?.toArray?.() ?? v;
    const component=this.getComponentType(type);
    const values=Array.from({length:size},(_,i)=>this.generateConst(component,
      typeof data==="number" || typeof data==="boolean" ? data : data?.[i]));
    return this.getType(type)+"( "+values.join(", ")+" )";
  }
}
