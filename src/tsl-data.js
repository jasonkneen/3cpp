import {Node, nodeObject, nodeProxyConstructor, addMethodChaining} from "./tsl-core.js";
import {NodeUtils} from "./tsl-utils.js";
import {SIZE} from "./tsl-types.js";

function glslType(type) {
  if (type?.isStructTypeNode) return type.glslName;
  if (type === "color") return "vec3";
  if (!Object.hasOwn(SIZE,type)) throw TypeError("Unknown shader value type " + type);
  return type;
}

function initializer(type, value, builder) {
  if (type?.isStructTypeNode) {
    type.declare(builder);
    if (value == null) return type.zero(builder);
    if (value.structTypeNode?.glslName !== type.glslName) throw TypeError("Incompatible struct value");
    return builder.build(value);
  }
  const t = glslType(type);
  return value == null ? t + "(0)" : value.build(builder,t);
}

export class ArrayNode extends Node {
  constructor(nodeType, count, values = null) {
    if (!Number.isSafeInteger(count) || count < 1 || (values && values.length !== count))
      throw RangeError("Expected a non-empty shader array");
    const items = values?.map(v => nodeObject(v));
    const type = nodeType ?? items[0].structTypeNode ?? items[0].nodeType;
    const t = glslType(type);
    super(t, items ?? [], s => {
      const name = s.unique("array");
      const init = Array.from({length:count},(_,i) => initializer(type,items?.[i],s));
      s.lines.push(t+" "+name+"["+count+"]="+t+"["+count+"]("+init.join(",")+");");
      return name;
    },true);
    this.isArrayNode = true;
    this.count = count;
    this.values = items ?? null;
    if (type.isStructTypeNode) this.structTypeNode = type;
  }
  getMemberType(builder,name) { return this.structTypeNode?.getMemberType(builder,name) ?? "void"; }
}
export const array = (type,count) => Array.isArray(type) ?
  new ArrayNode(null,type.length,type) : new ArrayNode(type,count);
addMethodChaining("toArray",(node,count)=>array(Array(count).fill(node)));

function identifier(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name.startsWith("gl_"))
    throw TypeError("Invalid shader name " + name);
  return name;
}
export class StructTypeNode extends Node {
  constructor(layout,name=null) {
    super("struct",[],s=>this.declare(s),true);
    this.name = name;
    this.glslName = name ? identifier(name) : "NodeStruct" + this.id;
    this.membersLayout = Object.entries(layout).map(([key,entry]) => {
      const type = entry?.isStructTypeNode ? entry : entry?.type ?? entry;
      glslType(type);
      return {name:identifier(key),type,atomic:!!entry?.atomic};
    });
    if (!this.membersLayout.length) throw TypeError("Expected at least one struct member");
    this.isStructTypeNode = true;
  }
  getMemberType(builder,name) { return this.membersLayout.find(m=>m.name===name)?.type ?? "void"; }
  // Offsets and the final array stride are measured in 32-bit words. A
  // vec3 aligns to four words but the fourth word can hold a scalar.
  layout() {
    let offset = 0, alignment = 1;
    for (const {type} of this.membersLayout) {
      const nested = type.isStructTypeNode ? type.layout() : null;
      const align = nested?.alignment ?? NodeUtils.getAlignmentFromType(type);
      alignment = Math.max(alignment,align);
      offset = Math.ceil(offset / align) * align + (nested?.length ?? NodeUtils.getMemoryLengthFromType(type));
    }
    return {alignment, length:Math.ceil(offset / alignment)*alignment};
  }
  getLength() { return this.layout().length; }
  declare(s) {
    const fields = this.membersLayout.map(({type,name}) =>
      (type.isStructTypeNode ? type.declare(s) : glslType(type))+" "+name+";");
    const code = "struct "+this.glslName+"{"+fields.join("")+"};";
    if (s.structs.has(this.glslName) && s.structs.get(this.glslName)!==code)
      throw TypeError("Conflicting shader layouts for "+this.glslName);
    s.structs.set(this.glslName,code);
    return this.glslName;
  }
  zero(s) {
    return this.declare(s)+"("+this.membersLayout.map(m=>initializer(m.type,null,s)).join(",")+")";
  }
}
export class StructNode extends Node {
  constructor(structTypeNode,values=null) {
    const t = structTypeNode.glslName;
    const items = structTypeNode.membersLayout.map(({type,name}) =>
      values?.[name] == null ? null : nodeObject(values[name],glslType(type)));
    super(t,items.filter(Boolean),s=>{
      structTypeNode.declare(s);
      const init = structTypeNode.membersLayout.map((m,i)=>initializer(m.type,items[i],s));
      const name = s.unique("struct");
      s.lines.push(t+" "+name+"="+t+"("+init.join(",")+");");
      return name;
    },true);
    this.structTypeNode = structTypeNode;
    this.values = values;
    this.isStructNode = true;
  }
  getMemberType(builder,name) { return this.structTypeNode.getMemberType(builder,name); }
}
export function struct(layout,name=null) {
  const type = new StructTypeNode(layout,name);
  const factory = (...args) => {
    if (args.length === 0) return new StructNode(type);
    if (args.length === 1 && args[0]?.constructor === Object && !args[0].isNode)
      return new StructNode(type,args[0]);
    if (args.length > type.membersLayout.length) throw RangeError("Too many struct arguments");
    return new StructNode(type,Object.fromEntries(args.map((v,i)=>[type.membersLayout[i].name,v])));
  };
  return nodeProxyConstructor(factory,type);
}
