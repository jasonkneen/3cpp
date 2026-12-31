import { SIZE } from "./tsl-types.js";

// Uniform arrays have a 16-byte element alignment. For mat3 the unused
// column and row form an identity extension, so the shader can read mat3(m).
export function paddedType(type,gl) {
  if (type==="mat2") return gl ? "vec4" : "mat2";
  if (type.startsWith("mat")) return "mat4";
  if (type.startsWith("i")) return "ivec4";
  if (type.startsWith("u")) return "uvec4";
  return "vec4";
}
export function uniformArrayData(node) {
  const {array,elementType,nodeType,bufferType}=node;
  const stride=SIZE[bufferType],width=SIZE[nodeType];
  const Type=bufferType==="ivec4" ? Int32Array : bufferType==="uvec4" ? Uint32Array : Float32Array;
  if (!(node.value instanceof Type) || node.value.length!==array.length*stride)
    node.value=new Type(array.length*stride);
  node.bufferCount=array.length;
  const data=node.value;
  for (let i=0;i<array.length;i++) {
    const offset=i*stride,v=array[i];
    if (width===1) data[offset]=v;
    else if (elementType==="mat3") {
      const m=v.elements ?? v;
      for (let col=0;col<3;col++)
        for (let row=0;row<3;row++) data[offset+4*col+row]=m[3*col+row];
      data[offset+15]=1;
    } else if (v.toArray) v.toArray(data,offset);
    else {
      const values=v.elements ?? v;
      for (let j=0;j<width;j++) data[offset+j]=values[j];
    }
  }
}
export function unpackUniform(node,expr) {
  const type=node.nodeType;
  if (type===node.bufferType) return expr;
  if (type==="mat2") return "mat2("+expr+".xy,"+expr+".zw)";
  if (type==="mat3") return "mat3("+expr+")";
  const parts=SIZE[type]===4 ? expr : expr+"."+"xyzw".slice(0,SIZE[type]);
  return /^b/.test(type) ? type+"("+parts+")" : parts;
}
