import { BackendBindings } from "./backend-bindings.js";
import { compileGL, feedback, linkGL } from "./backend-gl-program.js";

function metalShader(source,groups) {
  // SPIRV-Cross maps binding numbers onto Metal argument slots. Flatten
  // descriptor sets in the same order as the resource list at dispatch.
  const bases=[];
  let count=0;
  for (const group of groups) {
    bases.push(count);
    count+=group.bindings.length;
  }
  return source.replace(/layout\s*\(([^)]+)\)/g,(layout,items)=>{
    const set=items.match(/\bset\s*=\s*(\d+)/);
    if (!set || +set[1]===0) return layout;
    const base=bases[+set[1]];
    if (base===undefined) throw RangeError("Missing descriptor set "+set[1]);
    return layout.replace(set[0],"set=0").replace(/\bbinding\s*=\s*(\d+)/,(_,n)=>"binding="+(base+Number(n)));
  });
}

export function pipelineLayout(backend,groups) {
  const bindGroupLayouts=groups.map(group=>{
    if (!backend.get(group).layout) backend.createBindings(group,groups);
    return backend.get(group).layout.layoutGPU;
  });
  return backend.device.createPipelineLayout({bindGroupLayouts});
}

export function pipelineGPU(backend,pipeline,kind,desc,promises) {
  const record=backend.get(pipeline);
  const device=backend.device;
  const name="create"+kind+"Pipeline";
  if (promises) {
    const task=device[name+"Async"](desc).then(created=>{record.pipeline=created;},error=>{
      record.error=true;
      throw error;
    });
    promises.push(task);
  } else record.pipeline=device[name](desc);
}

function dispatchDimensions(count,workgroupSize,max) {
  if (Array.isArray(count)) {
    if (!count.length || count.length>3 || count.some(n=>!Number.isSafeInteger(n) || n<0 || n>max))
      throw RangeError("Invalid workgroup dimensions");
    return [count[0],count[1] ?? 1,count[2] ?? 1];
  }
  if (!Number.isSafeInteger(count) || count<0) throw RangeError("Invalid compute count");
  const width=workgroupSize.reduce((a,b)=>a*b,1);
  const groups=Math.ceil(count/width);
  if (groups>max*max) throw RangeError("Dispatch exceeds device limits");
  return [Math.min(groups,max),Math.max(1,Math.ceil(groups/max)),1];
}

export class BackendPrograms extends BackendBindings {
  _programs=new Set();
  _pipelines=new Set();
  _vertices=new Map();
  createProgram(program) {
    if (this._programs.has(program)) return;
    const {stage,code,name}=program;
    if (!["vertex","fragment","compute"].includes(stage) || typeof code!=="string" || !code.length)
      throw TypeError("Expected a programmable shader stage with source");
    const record=this.get(program);
    if (this.gl) record.shaderGPU=compileGL(this.gl,stage,code);
    else if (this.device) {
      const label=stage+(name ? "_"+name : "");
      const module=this.device.createShaderModule({label,code});
      record.module={module,entryPoint:program.entryPoint ?? "main"};
    } else if (this.isMetalBackend) {
      // The native compiler specializes GLSL for the final Metal argument
      // slots at pipeline creation.
      record.source=code;
    } else throw Error("Initialize the GPU backend before compiling a program");
    this._programs.add(program);
  }
  destroyProgram(program) {
    if (!this._programs.delete(program)) return;
    if (this.gl) this.gl.deleteShader(this.get(program).shaderGPU);
    this.delete(program);
  }
  createComputePipeline(pipeline,bindings=[],promises=null) {
    if (this._pipelines.has(pipeline)) return;
    const {computeProgram:program}=pipeline;
    this.createProgram(program);
    const record=this.get(pipeline);
    if (this.gl) {
      const transforms=pipeline.transforms ?? [];
      if (!transforms.length) throw Error("WebGL compute requires transform feedback outputs");
      record.attributes=pipeline.attributes.map(a=>a.node?.attribute ?? a.attribute ?? a);
      record.transformAttributes=transforms.map(t=>t.attributeNode.attribute);
      record.programGPU=linkGL(this,program,null,bindings,transforms);
      record.feedbackGPU=this.gl.createTransformFeedback();
    } else if (this.device) {
      pipelineGPU(this,pipeline,"Compute",{label:program.name,layout:pipelineLayout(this,bindings),
        compute:this.get(program).module},promises);
    } else {
      record.kernel=this.compileMetalKernel(metalShader(this.get(program).source,bindings));
    }
    this._pipelines.add(pipeline);
  }
  deleteVertexState(owner) {
    const vao=this._vertices.get(owner);
    if (!vao) return;
    this.gl.deleteVertexArray(vao);
    this._vertices.delete(owner);
    const data=this.get(owner);
    delete data.vaoGPU;
    delete data.handles;
  }
  destroyPipeline(pipeline) {
    if (!this._pipelines.delete(pipeline)) return;
    const record=this.get(pipeline);
    this.deleteVertexState(pipeline);
    if (record.programGPU) this.gl.deleteProgram(record.programGPU);
    if (record.feedbackGPU) this.gl.deleteTransformFeedback(record.feedbackGPU);
    if (record.kernel) this.freeMetalKernel(record.kernel);
    this.delete(pipeline);
  }
  _disposePrograms() {
    for (const owner of this._vertices.keys()) this.deleteVertexState(owner);
    for (const pipeline of this._pipelines) this.destroyPipeline(pipeline);
    for (const program of this._programs) this.destroyProgram(program);
  }
  beginCompute(group) {
    if (this._computeGroup) throw Error("A compute pass is already active");
    const record=this.get(group);
    const desc={label:"computeGroup_"+group.id};
    if (this.trackTimestamp && !this.getTimestampUID(group)) this.updateTimeStampUID(group);
    this.initTimestampQuery("compute",this.getTimestampUID(group),desc);
    if (this.device) {
      record.cmdEncoderGPU=this.device.createCommandEncoder();
      record.passEncoderGPU=record.cmdEncoderGPU.beginComputePass(desc);
      record.currentPipeline=null;
    }
    this._computeGroup=group;
  }
  compute(group,node,bindings,pipeline,size=null) {
    if (group===this.renderer) {
      if (!this._dispatchNodes) throw Error("Compute nodes require a WebGPU or Metal device");
      return this._dispatchNodes(group,node,bindings);
    }
    if (this._computeGroup!==group) throw Error("Call beginCompute before dispatch");
    const dims=size ?? node.dispatchSize ?? node.count;
    if (this.gl) return feedback(this,node,bindings,pipeline,dims);
    const data=this.get(group),program=this.get(pipeline);
    const indirect=dims?.isIndirectStorageBufferAttribute;
    if (indirect) {
      if (!(dims.array instanceof Uint32Array) || dims.array.length<3) throw RangeError("Invalid indirect dispatch buffer");
      this.createIndirectStorageAttribute(dims);
      if (this.get(dims).version!==dims.version) this.updateAttribute(dims);
    }
    const work=indirect ? [0,0,0] : dispatchDimensions(dims,node.workgroupSize,
      this.device?.limits.maxComputeWorkgroupsPerDimension ?? 65535);
    if (this.device) {
      const pass=data.passEncoderGPU;
      if (!program.pipeline) throw Error("Compute pipeline is not ready");
      if (data.currentPipeline!==program.pipeline) {
        pass.setPipeline(program.pipeline);
        data.currentPipeline=program.pipeline;
      }
      bindings.forEach((g,i)=>pass.setBindGroup(i,this.get(g).group));
      if (indirect) pass.dispatchWorkgroupsIndirect(this.get(dims).buffer,0);
      else pass.dispatchWorkgroups(...work);
    } else {
      const resources=[];
      let slot=0;
      for (const g of bindings) for (const item of g.bindings) {
        if (item.isUniformBuffer || item.isStorageBuffer) {
          const key=item.isStorageBuffer ? item.attribute : item;
          resources.push(slot++,0,this.get(key).id);
        } else {
          const kind=item.store ? 3+item.mipLevel : item.isSampledTexture ? 1 : 2;
          resources.push(slot++,kind,this.get(item.texture).id);
        }
      }
      this.runMetalKernel(program.kernel,resources,work,indirect ? this.get(dims).id : 0);
    }
  }
  finishCompute(group) {
    if (this._computeGroup!==group) throw Error("Compute pass does not match");
    this._computeGroup=null;
    const record=this.get(group);
    if (this.device) {
      record.passEncoderGPU.end();
      this.device.queue.submit([record.cmdEncoderGPU.finish()]);
      record.cmdEncoderGPU=record.passEncoderGPU=record.currentPipeline=null;
    } else this.prepareTimestampBuffer("compute",this.getTimestampUID(group));
  }
}
