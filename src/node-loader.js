import { Loader, FileLoader } from "./loaders.js";
import { MaterialLoader } from "./material-loader.js";
import * as N from "./tsl-core.js";
import { NodeUtils } from "./tsl-utils.js";
import { readInputs } from "./node-document.js";

const operations=new Set("+ - * / % & | ^ ~ << >> < <= > >= == != && || ^^ !".split(" "));
const own=(dictionary,key)=>dictionary instanceof Map ? dictionary.get(key) :
  Object.hasOwn(dictionary,key) ? dictionary[key] : undefined;
function shaderType(type) {
  if (type!=null && !/^(?:float|int|uint|bool|color|[biu]?vec[234]|mat[234])$/.test(type))
    throw TypeError("Invalid shader type "+type);
  return type;
}
function literal(d) {
  const value=d.value;
  const type=shaderType(d.valueType ?? d.nodeType);
  return Array.isArray(value) ? NodeUtils.getValueFromType(type,...value) : value ?? 0;
}
function attribute(d) {
  const name=d._attributeName ?? d.attributeName;
  if (name==="uv" && (!d.scope || d.scope==="uv")) return N.uv();
  const scope=d.scope ?? (name==="position" ? "positionGeometry" : name==="normal" ? "normalGeometry" : null);
  if (scope) {
    const source=own(N,scope==="viewDirection" ? "positionViewDirection" : scope);
    if (source?.isNode && source.inputName===scope) {
      // The document's UUID must never replace a global input's UUID.
      return Object.assign(new N.Node(source.nodeType,[],source.emit,true),{inputName:scope});
    }
  }
  return new N.AttributeNode(name,d.nodeType ?? (/^uv\d+$/.test(name) ? "vec2" : "vec3"));
}
function sampledTexture(d,i,textures) {
  const value=own(textures,d.value);
  if (!value?.isTexture) throw Error("Unknown node texture "+d.value);
  const node=new N[d.type](value,i.uvNode,i.levelNode,i.biasNode);
  for (const key of ["depthNode","compareNode","gradNode","offsetNode","gatherNode"])
    if (i[key]) node[key]=i[key];
  if (i.compareNode || i.gatherNode) node.nodeType=i.compareNode ? "float" : "vec4";
  node.updateMatrix=d.updateMatrix ?? node.updateMatrix;
  node.sampler=d.sampler ?? true;
  return node;
}

// Reconstruct expressions with the regular, typed constructors. In particular,
// an operator's return type depends on both operands, so resolving references
// only after zero-argument construction would produce incorrect shaders.
function builtin(d,i,textures) {
  switch (d.type) {
    case "Node": return new N.Node();
    case "ConstNode": case "UniformNode": case "InputNode": {
      const node=new N[d.type](literal(d),shaderType(d.nodeType ?? d.valueType));
      if (i.groupNode) node.groupNode=i.groupNode;
      if (d.precision) node.precision=d.precision;
      if (d.isWeak!=null) node.isWeak=d.isWeak;
      return node;
    }
    case "UniformGroupNode": return new N.UniformGroupNode(d.name,d.shared,d.order);
    case "OperatorNode":
      if (!operations.has(d.op)) throw Error("Unknown shader operator "+d.op);
      return new N.OperatorNode(d.op,i.aNode,i.bNode);
    case "MathNode":
      if (d.method==="mod") return N.mod(i.aNode,i.bNode);
      if (!N.MathNode.isMethod(d.method)) throw Error("Unknown shader math operation "+d.method);
      return new N.MathNode(d.method,i.aNode,i.bNode,i.cNode);
    case "TextureNode": case "Texture3DNode": case "CubeTextureNode":
      return sampledTexture(d,i,textures);
    case "AttributeNode": return attribute(d);
    case "JoinNode": return new N.JoinNode(i.nodes,shaderType(d.nodeType));
    case "SplitNode": return new N.SplitNode(i.node,d.components);
    case "SetNode": return new N.SetNode(i.sourceNode,d.components,i.targetNode);
    case "FlipNode": return new N.FlipNode(i.sourceNode,d.components);
    case "ConvertNode":
      d.convertTo.split("|").forEach(shaderType);
      return new N.ConvertNode(i.node,d.convertTo);
    case "SubBuild": return new N.ConvertNode(i.node,i.node.nodeType);
    case "ConditionalNode": return new N.ConditionalNode(i.condNode,i.ifNode,i.elseNode);
    case "ArrayElementNode": return new N.ArrayElementNode(i.node,i.indexNode);
    case "VarNode": return new N.VarNode(i.node,d.name,d.readOnly);
    case "VaryingNode": return new N.VaryingNode(i.node,d.name);
    case "PropertyNode": return new N.PropertyNode(shaderType(d.nodeType ?? "float"),d.name,d.varying);
    case "ReferenceNode": case "MaterialReferenceNode": case "UserDataNode":
      if (!["texture","cubeTexture"].includes(d.uniformType)) shaderType(d.uniformType);
      return new N[d.type](d.property,d.uniformType,null,d.count);
    default: throw Error("Node type not found: "+d.type);
  }
}
export class NodeLoader extends Loader {
  constructor(manager) {
    super(manager);
    this.nodes={};
    this.textures={};
  }
  setNodes(classes) { this.nodes=classes; return this; }
  setTextures(textures) { this.textures=textures; return this; }
  load(url,onLoad,onProgress,onError) {
    const file=new FileLoader(this.manager).setPath(this.path).setRequestHeader(this.requestHeader)
      .setWithCredentials(this.withCredentials).setPriority(this.priority).setCache(this.cache);
    file.load(url,text=>{
      try { onLoad?.(this.parse(JSON.parse(text))); }
      catch (error) {
        this.manager.itemError(url);
        if (onError) onError(error);
        else console.error(error);
      }
    },onProgress,onError);
  }
  createNodeFromType(type) {
    const Class=own(this.nodes,type) ?? own(N,type);
    if (typeof Class!=="function" || !(Class===N.Node || Class.prototype instanceof N.Node))
      throw Error("Node type not found: "+type);
    return new Class();
  }
  parseNodes(items) {
    const nodes=Object.create(null),meta={nodes,textures:this.textures};
    const pending=new Set();
    for (const d of items ?? []) {
      const id=d.uuid;
      if (!id || typeof id!=="string" || Object.hasOwn(nodes,id)) throw Error("Invalid node UUID "+id);
      Object.defineProperty(nodes,id,{enumerable:true,configurable:true,get:()=>{
        if (pending.has(id)) throw Error("Cyclic shader graph at "+id);
        pending.add(id);
        try {
          const Class=own(this.nodes,d.type);
          let node;
          if (Class && Class!==own(N,d.type)) {
            node=this.createNodeFromType(d.type);
            node.uuid=id;
            node.deserialize({...d,meta});
          } else {
            node=builtin(d,readInputs(d.inputNodes,nodes),this.textures);
            if (d.name!=null) node.name=d.name;
            node.uuid=id;
          }
          Object.defineProperty(nodes,id,{enumerable:true,value:node});
          return node;
        } finally { pending.delete(id); }
      }});
    }
    // Resolve while source data and texture bindings are still in this parse.
    for (const id of Object.keys(nodes)) void nodes[id];
    return nodes;
  }
  parse(data) { return this.parseNodes([data,...(data.nodes ?? [])])[data.uuid]; }
}

export class NodeMaterialLoader extends MaterialLoader {
  constructor(manager) {
    super(manager);
    this.nodes={};
    this.nodeMaterials={};
  }
  setNodes(nodes) { this.nodes=nodes; return this; }
  setNodeMaterials(classes) { this.nodeMaterials=classes; return this; }
  createMaterialFromType(type) {
    const Class=own(this.nodeMaterials,type);
    return Class ? new Class() : super.createMaterialFromType(type);
  }
  parse(data) {
    const material=super.parse(data);
    const nodes=data.nodes && !Object.keys(this.nodes).length ?
      new NodeLoader(this.manager).setTextures(this.textures).parseNodes(data.nodes) : this.nodes;
    const inputs=readInputs(data.inputNodes,nodes);
    for (const [key,node] of Object.entries(inputs)) {
      if (!node?.isNode || typeof material[key]==="function") throw TypeError("Invalid material input "+key);
      material[key]=node;
    }
    return material;
  }
}
