export function functions(S) {
  const inputs=[{name:"tint",type:"vec3"},{name:"gain",type:"float"}];
  const lighten=S.Fn(([tint,gain])=>tint.mul(gain).add(.1)).setLayout({name:"lighten",type:"vec3",inputs});
  const paint=S.Fn(({tint,gain})=>{
    const v=lighten(tint,gain).toVar();
    S.If(gain.lessThan(.6),()=>{ v.mulAssign(2); });
    return v;
  }).setLayout({name:"paint",type:"vec3",inputs});
  const defaults=S.Fn(([tint,gain=tint.x])=>tint.mul(gain)).setLayout({name:"scaleTint",type:"vec3",inputs});
  const square=S.Fn(({value})=>value.mul(value),{value:"float",return:"float"});
  return {lighten,paint,defaults,square};
}

export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const {lighten,paint,defaults,square}=functions(S);
  const gain=S.uniform(.5),tint=S.vec3(.2,.4,.6);
  const first=paint({tint,gain}),second=lighten(tint,gain),third=paint(tint,.25);
  const m=new T.MeshBasicNodeMaterial({fragmentNode:S.vec4(first.x,second.y,third.z,1)});
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),m),scene=new T.Scene().add(mesh);
  const draw=()=>{
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  };
  const initial=draw();
  gain.value=.75;
  const changed=draw();
  m.fragmentNode=S.vec4(defaults(tint).xy,square({value:.4}),1);
  m.needsUpdate=true;
  const fallback=draw();
  mesh.geometry.dispose();
  m.dispose();
  r.dispose();
  return {initial,changed,fallback};
}

export async function kernels(T,backend) {
  const S=T.TSL,r=new T[backend]();
  await r.init();
  const {paint}=functions(S);
  const data=new T.StorageBufferAttribute(4,1),buffer=S.storage(data,"float",4);
  const k=S.Fn(()=>{
    const gain=S.float(S.instanceIndex).mul(.25);
    buffer.element(S.instanceIndex).assign(paint(S.vec3(.5),gain).x);
  })().compute(4);
  r.compute(k);
  const out=new Float32Array(await r.getArrayBufferAsync(data));
  k.dispose();
  r.dispose();
  return {kernel:Array.from(out,v=>Math.round(v*1000))};
}

export async function direct(T,backend) {
  const {paint}=functions(T.TSL);
  const result={};
  for (const gl of [false,true]) {
    const r=new T[backend]({forceWebGL:gl});
    await r.init();
    const B=gl ? T.GLSLNodeBuilder : T.WGSLNodeBuilder;
    const b=new B(null,r);
    b.setShaderStage("fragment");
    const node=b.buildFunctionNode(paint.shaderNode);
    const source=[...node.includes,node].map(n=>n.code).join("\n");
    const other=new B(null,r);
    other.setShaderStage("fragment");
    if (gl) {
      const ctx=document.createElement("canvas").getContext("webgl2");
      const f=ctx.createShader(ctx.FRAGMENT_SHADER);
      ctx.shaderSource(f,"#version 300 es\nprecision highp float;\n"+source+
        "\nout vec4 color;void main(){color=vec4(paint(vec3(.2),.5),1.);}");
      ctx.compileShader(f);
      if (!ctx.getShaderParameter(f,ctx.COMPILE_STATUS)) throw Error(ctx.getShaderInfoLog(f)+"\n"+source);
      ctx.deleteShader(f);
    } else {
      const module=r.backend.device.createShaderModule({code:source+
        "\n@fragment fn main()->@location(0) vec4f{return vec4f(paint(vec3f(.2),.5),1.);}"});
      const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");
      if (errors.length) throw Error(errors.map(m=>m.message).join("\n")+"\n"+source);
    }
    result[gl?"gl":"gpu"]=[+(node===other.buildFunctionNode(paint.shaderNode)),+(node instanceof T.FunctionNode),node.includes.length];
    r.dispose();
  }
  return result;
}
