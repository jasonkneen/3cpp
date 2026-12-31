import { DataTexture, RGBAFormat, UnsignedByteType } from "./render-target.js";
import { FloatType, IntType, UnsignedIntType, ShortType, UnsignedShortType, ByteType,
  RedFormat, RGFormat, RGBFormat, RedIntegerFormat, RGIntegerFormat, RGBIntegerFormat,
  RGBAIntegerFormat } from "./constants.js";

const texel=new Map([
  [Float32Array,[FloatType,2,"float"]],[Int32Array,[IntType,3,"int"]],[Uint32Array,[UnsignedIntType,4,"uint"]],
  [Int16Array,[ShortType,5,"int"]],[Uint16Array,[UnsignedShortType,6,"uint"]],
  [Int8Array,[ByteType,7,"int"]],[Uint8Array,[UnsignedByteType,8,"uint"]],
  [Uint8ClampedArray,[UnsignedByteType,8,"uint"]],
]);
const formats=[RedFormat,RGFormat,RGBFormat,RGBAFormat];
const integers=[RedIntegerFormat,RGIntegerFormat,RGBIntegerFormat,RGBAIntegerFormat];

// WebGL2 has no shader storage bindings. Mirror a formatted attribute as
// nearest-filtered texels, keeping padding out of the user's typed array.
export function pboTexture(node,TextureNode) {
  const a=node.value;
  if (a.pboNode) return a.pboNode;
  const {array,itemSize,count}=a;
  const info=texel.get(array.constructor);
  if (!info || !Number.isInteger(count) || count<1 || itemSize<1 || itemSize>4 || node.structTypeNode)
    throw TypeError("WebGL2 indexed storage requires one to four numeric components");
  const [type,kind,component]=info;
  const width=2**Math.ceil(Math.log2(Math.sqrt(count))),height=Math.ceil(count/width);
  const length=width*height*itemSize;
  const data=length===array.length ? array : new array.constructor(length);
  const format=(component==="float" ? formats : integers)[itemSize-1];
  const t=new DataTexture(data,width,height,format,type);
  t.isPBOTexture=true;
  t.pboAttribute=a;
  t.pboKind=kind;
  t.pboComponent=component;
  const sampler=new TextureNode(t).setPrecision("high");
  if (component!=="float") sampler.samplerType=component[0]+"sampler2D";
  let version;
  function refresh() {
    if (version===a.version) return;
    if (a.array.constructor!==array.constructor || a.count!==count || a.itemSize!==itemSize)
      throw Error("Storage layout changed. Rebuild the buffer node.");
    if (data!==a.array) data.set(a.array);
    t.needsUpdate=true;
    version=a.version;
  }
  function dispose() {
    a.removeEventListener("dispose",dispose);
    delete a.pbo;
    delete a.pboNode;
    t.dispose();
  }
  refresh();
  sampler.onObjectUpdate(refresh);
  a.addEventListener("dispose",dispose);
  a.pbo=t;
  return a.pboNode=sampler;
}

export function texelRead(builder,element,name,width) {
  const {node,indexNode}=element, a=node.value;
  const index=indexNode.build(builder,"uint");
  const coords="ivec2(("+index+")%"+width+",("+index+")/"+width+")";
  const texel="texelFetch("+name+","+coords+",0)."+"xyzw".slice(0,a.itemSize);
  const from=builder.getTypeFromLength(a.itemSize,a.pbo.pboComponent);
  return builder.format(texel,from,element.getNodeType(builder));
}
