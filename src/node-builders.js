import { NodeBuilder, TextureNode } from "./tsl-core.js";
import { pboTexture, texelRead } from "./storage-pbo.js";
import { compileCompute } from "./compute.js";
import { GLSLNodeParser, lowerWGSL } from "./shader-function.js";
import { IntType } from "./constants.js";
import { NodeCache } from "./node-frame.js";
import { wgslTextures } from "./wgsl-textures.js";

function packing(method,gpu) {
  const m=/^float(unpack|pack)_(snorm|unorm|float16)_(2x16|4x8)$/.exec(method);
  if (!m) return method;
  const [,op,encoding,layout]=m;
  if (encoding==="float16" && layout!=="2x16") return method;
  if (gpu) return op+layout+(encoding==="float16" ? "float" : encoding);
  const type=encoding==="float16" ? "Half" : encoding[0].toUpperCase()+encoding.slice(1);
  return (layout==="4x8" ? "tsl_" : "")+op+type+layout;
}

// Node graphs and material specializations share the renderer's compiler.
// Build calls only expose source and reflection. Compilation and submission
// remain under the device's control, including its program and kernel caches.
class ProgramBuilder extends NodeBuilder {
  constructor(object,renderer,parser) {
    super(object ?? null,renderer,parser);
    this.scene=this.camera=null;
    this.vertexShader=this.fragmentShader=this.computeShader=null;
    this.buildStage=null;
    this.nodes=[];
    this.updateBeforeNodes=[];
    this.updateAfterNodes=[];
    this.resources=[];
  }
  prebuild() {
    if (!this.renderer) throw TypeError("Node builder requires a renderer");
    if (this.webgpu && !this.renderer.backend.programWGSL)
      throw Error("WGSL requires an initialized WebGPU backend");
    if (!this.compute && (!this.object || !this.material || Array.isArray(this.material)))
      throw TypeError("Expected an object with one material or a compute node");
    this._inputAttrs=new Map();
    this.nodes=[];
    this.parameters.clear();
    this.varyings.clear();
    this.updateNodes.clear();
    this.updateBeforeNodes=[];
    this.updateAfterNodes=[];
    this.resources=[];
    this.globalCache=this.cache=new NodeCache();
    this.resetDeclarations();
  }
  buildCode() {
    const {renderer,compute,webgpu}=this,{backend}=renderer;
    if (compute) {
      const program=compileCompute(compute,webgpu,!webgpu || renderer.hasFeature("subgroups"));
      this.computeShader=webgpu ? backend.computeWGSL(program.source) : program.source;
      this.resources=program.resources;
      this.parameters=new Map(program.parameters);
      this.nodes=[...new Set([compute,...program.parameters.keys(),...program.resources.map(r=>r.node)])];
      for (const [node,name] of this.parameters)
        this.getUniformFromNode(node,node.isBufferNode ? "buffer" : node.nodeType,"compute",name);
      let sampled=0;
      for (const {node,slot,kind} of this.resources) {
        if (kind===2) continue; // Samplers accompany the sampled texture.
        const name=kind===0 ? "elements"+slot : kind===1 ? "nodeTexture"+sampled++ : "target"+slot;
        this.getUniformFromNode(node,node.getInputType(),"compute",name);
      }
      this.sortBindingGroups();
      this.buildUpdateNodes(program.updates);
      return;
    }
    const {vs,fs,shader,attributes}=renderer._nodeProgram(this);
    [this.vertexShader,this.fragmentShader]=webgpu ? backend.programWGSL(vs,fs) : [vs,fs];
    for (const name of ["position","normal","uv","color"])
      if (this.geometry?.attributes[name]) this.getAttribute(name);
    for (const {name,size} of attributes) this.getAttribute(name,this.getTypeFromLength(size));
    const link=shader.link;
    if (link) {
      this.varyings=new Map(link.varyings);
      this.parameters=new Map(link.parameters);
      this.nodes=[...link.nodes];
      for (const {slot,node} of link.storageReads?.values() ?? []) {
        const name="cpp3Read"+slot;
        if (vs.includes(name)) this.getUniformFromNode(node,node.getInputType(),"vertex",name);
        if (fs.includes(name)) this.getUniformFromNode(node,node.getInputType(),"fragment",name);
      }
    }
    for (const [name,node] of Object.entries(shader.uniforms)) {
      if (!node?.isNode) continue;
      const type=node.isTextureNode || node.isBufferNode ? node.getInputType() : node.nodeType;
      if (vs.includes(name)) this.getUniformFromNode(node,type,"vertex",name);
      if (fs.includes(name)) this.getUniformFromNode(node,type,"fragment",name);
    }
    this.sortBindingGroups();
    this.buildUpdateNodes(shader.nodeUpdates);
  }
  buildUpdateNodes(nodes=this.nodes) {
    for (const node of nodes) {
      if (node.getUpdateType?.(this)!=="none" && node.update) this.updateNodes.add(node);
      if (node.getUpdateBeforeType?.(this)!=="none" && node.updateBefore) this.updateBeforeNodes.push(node);
      if (node.getUpdateAfterType?.(this)!=="none" && node.updateAfter) this.updateAfterNodes.push(node);
    }
  }
  build(node) {
    if (node!==undefined) return super.build(node);
    this.prebuild();
    this.buildCode();
    return this;
  }
  async buildAsync(yieldFn) {
    await this.renderer?.init?.();
    this.prebuild();
    await yieldFn?.();
    this.buildCode();
    return this;
  }
}

export class GLSLNodeBuilder extends ProgramBuilder {
  constructor(object,renderer) {
    super(object,renderer,new GLSLNodeParser());
    this.webgpu=false;
    this.extensions={};
    this.transforms=[];
    this.builtins={vertex:[],fragment:[],compute:[]};
  }
  isFlipY() { return true; }
  isAvailable(name) {
    if (name==="float32Filterable") return !!this.renderer.extensions?.has("OES_texture_float_linear");
    return super.isAvailable(name);
  }
  setupPBO(node) {
    const sampler=pboTexture(node,TextureNode);
    if (this.renderer?.backend?.has?.(node.value))
      this.renderer.backend.get(node.value).pbo=sampler.value;
    return this.getUniformFromNode(sampler,"texture",this.shaderStage,this.context.nodeName);
  }
  generatePBO(element) {
    const {node}=element,entry=this.getDataFromNode(element);
    if (entry.propertyName) return entry.propertyName;
    const texture=this.getPropertyName(this.setupPBO(node));
    const property=this.getPropertyName(this.getVarFromNode(element));
    const data=this.getDataFromNode(node);
    if (!data.propertySizeName) {
      data.propertySizeName=this.getVarFromNode(node,property+"Size","uint").name;
      this.addLineFlowCode(data.propertySizeName+" = uint(textureSize("+texture+",0).x)");
    }
    this.increaseUsage(element.indexNode);
    this.addLineFlowCode(property+" = "+texelRead(this,element,texture,data.propertySizeName));
    return entry.propertyName=property;
  }
  getVertexIndex() { return "uint( gl_VertexID )"; }
  getInstanceIndex() { return "uint( gl_InstanceID )"; }
  getFragDepth() { return "gl_FragDepth"; }
  getTypeFromAttribute(attribute) {
    const type=super.getTypeFromAttribute(attribute);
    const array=attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array;
    if (this.isInteger(type) && attribute.gpuType!==IntType && array.BYTES_PER_ELEMENT<4)
      return this.changeComponentType(type,"float");
    return type;
  }
  getBitcastMethod(type,from) {
    const a=this.getComponentType(from),b=this.getComponentType(type);
    if (a!=="float" && b!=="float") return this.getType(type);
    return this.getMethod("bitcast_"+a+"_"+b);
  }
  getMethod(method) {
    const names={equals:"equal",bitcast_float_uint:"floatBitsToUint",bitcast_float_int:"floatBitsToInt",
      bitcast_uint_float:"uintBitsToFloat",bitcast_int_float:"intBitsToFloat"};
    return names[method] ?? packing(method,false);
  }
  registerTransform(varyingName,attributeNode) {
    this.transforms.push({varyingName,attributeNode});
  }
  getTransforms() {
    return this.transforms.map(t=>{
      const name=this.getPropertyName(t.attributeNode);
      return name ? t.varyingName+" = "+name+";\n\t" : "";
    }).join("");
  }
  enableMultiview() {
    for (const stage of ["vertex","fragment"]) this.enableExtension("GL_OVR_multiview2","require",stage);
    const views="layout(num_views = 2) in";
    if (!this.builtins.vertex.includes(views)) this.builtins.vertex.push(views);
  }
  enableExtension(name,behavior,stage=this.shaderStage) {
    const values=this.extensions[stage] ??= new Map();
    if (!values.has(name)) values.set(name,behavior);
  }
  getExtensions(stage) {
    return Array.from(this.extensions[stage] ?? [],([name,mode])=>"#extension "+name+" : "+mode).join("\n");
  }
}

const scalar={int:"i32",uint:"u32",float:"f32",bool:"bool"};
export class WGSLNodeBuilder extends wgslTextures(ProgramBuilder) {
  constructor(object,renderer) {
    const parser=new GLSLNodeParser();
    super(object,renderer,{parseFunction:source=>parser.parseFunction(lowerWGSL(source).code)});
    this.webgpu=true;
    this.wgslFunctions=true;
    this.directives={};
    this.builtins={};
    this.scopedArrays=new Map();
  }
  getType(type) {
    const base=super.getType(type);
    if (this.isVector(base)) return "vec"+base.at(-1)+"<"+scalar[this.getComponentType(base)]+">";
    if (this.isMatrix(base)) return base+"x"+base.at(-1)+"<f32>";
    return scalar[base] ?? base;
  }
  isFlipY() { return false; }
  isAvailable(name) {
    if (name==="instance") return true;
    if (name==="swizzleAssign") return false;
    return super.isAvailable(name);
  }
  getOutputStructName() { return "output"; }
  getMethod(method) {
    const names={dFdx:"dpdx",dFdy:"- dpdy",inversesqrt:"inverseSqrt",faceforward:"faceForward",bitcast:"bitcast<f32>"};
    return names[method] ?? packing(method,true);
  }
  getBitcastMethod(type) { return "bitcast<"+this.getType(type)+">"; }
  getTernary(condition,a,b) { return "select( "+b+", "+a+", "+condition+" )"; }
  getVectorSelect(...args) { return this.getTernary(...args); }
  getPropertyName(node,stage=this.shaderStage) {
    if (node.isNodeVarying && node.needsInterpolation && stage==="vertex") return "varyings."+node.name;
    if (node.isNodeUniform) {
      if (["buffer","storageBuffer","indirectStorageBuffer"].includes(node.type)) return node.name+".value";
      if (!/texture/i.test(node.type) && node.groupNode) return node.groupNode.name+"."+node.name;
    }
    return node.name;
  }
  getDeclarationName(node,stage=this.shaderStage) {
    return node.isNodeUniform && /buffer$/i.test(node.type) ? node.name : this.getPropertyName(node,stage);
  }
  getScopedArray(name,scope,bufferType,bufferCount,isAtomic=false) {
    if (!this.scopedArrays.has(name))
      this.scopedArrays.set(name,{name,scope,bufferType,bufferCount,isAtomic});
    return name;
  }
  getScopedArrays(stage=this.shaderStage) {
    if (stage!=="compute") return;
    return Array.from(this.scopedArrays.values(),a=>{
      const type=this.getType(a.bufferType);
      const value=a.isAtomic ? "atomic<"+type+">" : type;
      return "var<"+a.scope+"> "+a.name+": array< "+value+", "+a.bufferCount+" >;";
    }).join("\n");
  }
  getAttributes(stage=this.shaderStage) {
    if (stage!=="compute" && stage!=="vertex") return "";
    if (stage==="compute") {
      for (const [name,key] of [["global_invocation_id","globalId"],["workgroup_id","workgroupId"],
        ["local_invocation_id","localId"],["num_workgroups","numWorkgroups"]])
        this.getBuiltin(name,key,"vec3<u32>","attribute");
      if (this.renderer?.hasFeature("subgroups")) {
        this.enableDirective("subgroups",stage);
        this.getBuiltin("subgroup_size","subgroupSize","u32","attribute");
      }
    }
    const attrs=this.getAttributesArray().map((a,i)=>"@location( "+i+" ) "+a.name+" : "+this.getType(a.type));
    return [this.getBuiltins("attribute"),...attrs].filter(Boolean).join(",\n\t");
  }
  getVars(stage=this.shaderStage,global=false) {
    const list=(this.vars[stage] ?? []).map(v=>this.getVar(v.type,v.name,v.count,global ? "<private>" : "")+";");
    return global ? list.join("\n") : "\n\t"+list.join("\n\t")+"\n";
  }
  getStructMembers(type) {
    const fields=type.members.map((member,i)=>{
      const prefix=type.output ? "@location( "+(member.index ?? i)+" ) " : "";
      const name=this.getType(member.type);
      return "\t"+prefix+member.name+" : "+(member.atomic ? "atomic< "+name+" >" : name);
    });
    if (type.output) fields.push("\t"+this.getBuiltins("output"));
    return fields.join(",\n");
  }
  getStructs(stage=this.shaderStage) {
    const types=this._structTypes[stage] ?? [];
    return types.length ? "\n"+types.map(t=>"struct "+t.name+" {\n"+this.getStructMembers(t)+"\n};").join("\n\n")+"\n" : "";
  }
  getVaryings(stage=this.shaderStage) {
    if (stage==="vertex") this.getBuiltin("position","builtinClipSpace","vec4<f32>","vertex");
    const fields=[];
    for (const v of this._varyingList) {
      if (!v.needsInterpolation) {
        if (stage==="vertex" && !this.vars.vertex.includes(v)) this.vars.vertex.push(v);
        continue;
      }
      let prefix="@location( "+fields.length+" )";
      if (v.interpolationType) prefix+=" @interpolate( "+v.interpolationType+
        (v.interpolationSampling ? ", "+v.interpolationSampling : "")+" )";
      else if (this.isInteger(v.type)) prefix+=" @interpolate(flat, either)";
      fields.push(prefix+" "+v.name+" : "+this.getType(v.type));
    }
    const builtins=this.getBuiltins(stage);
    if (builtins) fields.push(builtins);
    const list=fields.join(",\n\t");
    return stage==="vertex" ? "\nstruct VaryingsStruct {\n\t"+list+"\n};" : list;
  }
  getBuiltin(name,property,type,stage=this.shaderStage) {
    const values=this.builtins[stage] ??= new Map();
    if (!values.has(name)) values.set(name,{name,property,type});
    return values.get(name).property;
  }
  hasBuiltin(name,stage=this.shaderStage) { return !!this.builtins[stage]?.has(name); }
  getBuiltins(stage) {
    return Array.from(this.builtins[stage]?.values() ?? [],({name,property,type})=>
      "@builtin( "+name+" ) "+property+" : "+type).join(",\n");
  }
  getVertexIndex() { return this.shaderStage==="vertex" ? this.getBuiltin("vertex_index","vertexIndex","u32","attribute") : "vertexIndex"; }
  getInstanceIndex() { return this.shaderStage==="vertex" ? this.getBuiltin("instance_index","instanceIndex","u32","attribute") : "instanceIndex"; }
  getInvocationLocalIndex() { return this.getBuiltin("local_invocation_index","invocationLocalIndex","u32"); }
  getInvocationSubgroupIndex() { return this.getBuiltin("subgroup_invocation_id","invocationSubgroupIndex","u32"); }
  getSubgroupSize() { return this.getBuiltin("subgroup_size","subgroupSize","u32"); }
  getSubgroupIndex() { return this.getBuiltin("subgroup_id","subgroupIndex","u32"); }
  getFrontFacing() { return this.getBuiltin("front_facing","isFront","bool"); }
  getFragCoord() { return this.getBuiltin("position","fragCoord","vec4<f32>")+".xy"; }
  getFragDepth() { return "output."+this.getBuiltin("frag_depth","depth","f32","output"); }
  getClipDistance() { return "varyings.hw_clip_distances"; }
  enableDirective(name,stage=this.shaderStage) { (this.directives[stage] ??= new Set()).add(name); }
  getDirectives(stage) { return Array.from(this.directives[stage] ?? [],name=>"enable "+name+";").join("\n"); }
  enableSubGroups() { this.enableDirective("subgroups"); }
  enableClipDistances() { this.enableDirective("clip_distances","vertex"); }
  enableShaderF16() { this.enableDirective("f16"); }
  enableDualSourceBlending() { this.enableDirective("dual_source_blending","fragment"); }
  getVar(type,name,count=null,qualifier="") {
    return "var"+qualifier+" "+name+" : "+(count===null ? this.getType(type) : this.generateArrayDeclaration(type,count));
  }
  generateConstStatement(type,name) { return "const "+name; }
  generateLetStatement(type,name) { return "let "+name; }
  generateArrayDeclaration(type,count) { return "array< "+this.getType(type)+", "+count+" >"; }
  getNodeAccess(node,stage) {
    if (stage==="compute") return node.access;
    return stage==="fragment" && (node.isAtomic || (node.isStorageTextureNode && node.access==="readWrite")) ?
      "readWrite" : "readOnly";
  }
  getStorageAccess(node,stage) {
    return {readOnly:"read",writeOnly:"write",readWrite:"read_write"}[this.getNodeAccess(node,stage)];
  }
}
