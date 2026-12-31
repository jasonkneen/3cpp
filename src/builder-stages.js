import { BuilderDeclarations } from "./builder-declarations.js";
import { NodeCache } from "./node-frame.js";

const stages=["fragment","vertex","compute"];
const passes=["setup","analyze","generate"];

// Public builders expose ordered update lists. Internal expression compilers
// share a Set across stages and use the same add/delete operations.
export class UpdateList extends Array {
  add(node) { if (!this.includes(node)) this.push(node);return this; }
  delete(node) {
    const index=this.indexOf(node);
    if (index<0) return false;
    this.splice(index,1);
    return true;
  }
  clear() { this.length=0; }
}

export class BuilderStages extends BuilderDeclarations {
  prebuild() {
    this._program=null;
    if (this.object && !stages.some(s=>this.flowNodes[s].length)) {
      const r=this.renderer;
      // Material and compute programs must use the renderer's shader
      // interface, including all platform transforms and pipeline defines.
      if (r?.backend?.createNodeBuilder) {
        const compiler=r.backend.createNodeBuilder(this.object,r);
        if (compiler.buildCode===this.buildCode) throw Error("Expected a concrete backend shader builder");
        compiler.scene=this.scene;
        compiler.camera=this.camera;
        compiler.material=this.material;
        compiler.clippingContext=this.clippingContext;
        this._program=compiler;
        return;
      }
      if (this.material?.build) this.material.build(this);
      else if (this.compute) this.addFlow("compute",this.compute);
    }
    if (!stages.some(s=>this.flowNodes[s].length))
      throw TypeError("Add a shader flow or provide a renderer and an object");
    this.flowsData=new WeakMap();
    this.names.clear();
    this.parameters.clear();
    this.textures.length=0;
    this.updateNodes.clear();
    this.sequentialNodes.clear();
    this.nodes=[];
    this.count=0;
    this.globalCache=this.cache=new NodeCache();
    this.hashNodes=Object.create(null);
    this.resetDeclarations();
    for (const stage of stages) this.flowCode[stage]="";
  }
  // The same generator drives synchronous and cooperative asynchronous
  // compilation. Its finally block also runs if a yield callback rejects.
  *_buildSteps() {
    this.prebuild();
    this._stageFlows={vertex:[],fragment:[],compute:[]};
    try {
      if (this._program) yield;
      else for (const pass of passes) {
        this.setBuildStage(pass);
        if (this.context.position?.isNode)
          this.flowNodeFromShaderStage("vertex",this.context.position);
        for (const stage of stages) {
          this.setShaderStage(stage);
          for (const node of this.flowNodes[stage]) {
            if (pass==="generate") this._stageFlows[stage].push(this.flowNode(node));
            else node.build(this);
          }
          yield;
        }
      }
    } finally {
      this.setBuildStage(null);
      this.setShaderStage(null);
    }
    this.buildCode();
    if (!this._program) this.buildUpdateNodes();
  }
  async buildAsync(yieldFn) {
    await this.renderer?.init?.();
    for (const _ of this._buildSteps()) await yieldFn?.();
    return this;
  }
  buildUpdateNodes(nodes=this.nodes) {
    const all=new Set([...nodes,...this.updateNodes]);
    this.updateNodes.clear();
    this.updateBeforeNodes=[];
    this.updateAfterNodes=[];
    for (const node of all)
      if (node.update && node.getUpdateType?.(this)!=="none") this.updateNodes.add(node);
    for (const node of new Set([...this.sequentialNodes,...all])) {
      if (node.updateBefore && node.getUpdateBeforeType?.(this)!=="none") this.updateBeforeNodes.push(node);
      if (node.updateAfter && node.getUpdateAfterType?.(this)!=="none") this.updateAfterNodes.push(node);
    }
  }
  buildCode() {
    if (this._program) {
      const program=this._program.build();
      for (const key of ["vertexShader","fragmentShader","computeShader","resources","nodes","parameters",
        "uniforms","uniformGroups","uniformGroupsBindings","bindings","bindingsIndexes","bindGroups",
        "cache","globalCache","varyings","bufferAttributes","_inputAttrs","updateNodes",
        "updateBeforeNodes","updateAfterNodes"]) this[key]=program[key];
      return;
    }
    // Stand-alone flows may be used without a renderer. The last node is
    // the stage output, and preceding nodes contribute ordered statements.
    for (const stage of stages) {
      const nodes=this.flowNodes[stage];
      if (!nodes.length) { this[stage+"Shader"]=null;continue; }
      const compute=stage==="compute",vertex=stage==="vertex";
      const lines=[compute ? "#version 450" : "#version 300 es","precision highp float;","precision highp int;"];
      if (compute) lines.push("layout(local_size_x=1) in;");
      for (const [node,name] of this.parameters) {
        const size=node.count ? "["+node.count+"]" : "";
        lines.push("uniform "+this.getType(node.bufferType ?? node.nodeType)+" "+name+size+";");
      }
      this.textures.forEach((t,i)=>lines.push("uniform highp "+t.samplerType+" nodeTexture"+i+";"));
      lines.push(this.getAttributes(stage),this.getUniforms(stage),this.getStructs(stage),this.getVaryings(stage),
        this.helpers(),this.getCodes(stage),"void main() {",this.getVars(stage),this.flowCode[stage]);
      for (const flow of this._stageFlows[stage]) lines.push(flow.code);
      const last=nodes.at(-1),result=this._stageFlows[stage].at(-1).result;
      if (result && !compute) lines.push((vertex ? "gl_Position" : "fragColor")+" = "+
        this.format(result,last.getNodeType(this),"vec4")+";");
      lines.push("}");
      this[stage+"Shader"]=lines.filter(Boolean).join("\n");
    }
  }
}
