import { NodeUtils } from "./tsl-utils.js";

// Persist graph edges as UUIDs. Cache a node before visiting its children so
// two material slots (or two materials) can point at the very same uniform.
export function nodeJSON(node,cache) {
  const root=!cache || typeof cache!=="object";
  const meta=root ? {} : cache;
  const table=meta.nodes ??= Object.create(null);
  if (Object.hasOwn(table,node.uuid)) return table[node.uuid];
  const type=node.inputName ? "AttributeNode" : node.type.replace(/^_/,"");
  const data={uuid:node.uuid,type,meta};
  table[node.uuid]=data;
  try { node.serialize(data); }
  finally { delete data.meta; }
  if (root) {
    delete table[node.uuid];
    data.metadata={version:4.7,type:"Node",generator:"3cpp"};
    for (const key of ["nodes","textures","images"])
      if (meta[key] && Object.keys(meta[key]).length) data[key]=Object.values(meta[key]);
  }
  return data;
}

export function writeNode(node,data) {
  const edge=(v)=>v.toJSON(data.meta).uuid;
  const put=(key,value)=>{(data.inputNodes ??= {})[key]=value;};
  if (node.inputName || node.isAttributeNode) {
    data._attributeName=node.attributeName ?? ({positionLocal:"position",normalLocal:"normal"}[node.inputName] ?? node.inputName);
    data.nodeType=node.nodeType;
    if (node.inputName) data.scope=node.inputName;
    data.global=true;
    return;
  }
  if (node.isReferenceNode) {
    data.property=node.property;
    data.uniformType=node.uniformType;
    data.count=node.count;
    return;
  }
  if (node.isTextureNode) {
    data.value=node.value.toJSON(data.meta).uuid;
    data.valueType=data.nodeType=data.precision=null;
    data.updateMatrix=node.updateMatrix;
    data.sampler=node.sampler;
  } else if (node.isConstNode || node.isInputNode) {
    const value=node.value;
    data.valueType=NodeUtils.getValueType(value) ?? node.nodeType;
    data.value=value?.toArray?.() ?? (ArrayBuffer.isView(value) ? Array.from(value) : value);
    data.nodeType=data.valueType==="color" ? "color" : node.nodeType;
    data.precision=node.precision ?? null;
    if (node.isConstNode) data.isWeak=!!node.isWeak;
  } else if (node.isUniformGroup) {
    data.version=node.version;
    data.order=node.order;
    data.shared=node.shared;
  } else if (node.isPropertyNode || node.isJoinNode) {
    data.nodeType=node.nodeType;
    if (node.varying) data.varying=true;
  } else if (data.type==="Node" && node.emit) {
    throw TypeError("A callback-based shader node needs a registered serializable node class");
  }
  if (node.isVarNode) data.readOnly=node.readOnly;
  for (const key of ["op","method","components","convertTo","name"])
    if (node[key]!=null && typeof node[key]!=="function") data[key]=node[key];
  for (const {property:key,index,childNode} of node.getSerializeChildren()) {
    if (key==="referenceNode" || (key==="uvNode" && node.defaultUV)) continue;
    if (index===undefined) put(key,edge(childNode));
    else {
      if (!data.inputNodes || !Object.hasOwn(data.inputNodes,key))
        put(key,Array.isArray(node[key]) ? [] : Object.create(null));
      data.inputNodes[key][index]=edge(childNode);
    }
  }
}

export function readInputs(inputNodes,nodes) {
  function resolve(id) {
    if (typeof id==="string") {
      if (!Object.hasOwn(nodes,id)) throw Error("Unknown shader input "+id);
      return nodes[id];
    }
    if (Array.isArray(id)) return id.map(resolve);
    if (id && typeof id==="object") return readInputs(id,nodes);
    throw TypeError("Invalid shader input");
  }
  const inputs=Object.create(null);
  for (const [key,id] of Object.entries(inputNodes ?? {})) {
    if (key==="__proto__" || key==="constructor" || key==="prototype")
      throw TypeError("Invalid node input name");
    inputs[key]=resolve(id);
  }
  return inputs;
}
