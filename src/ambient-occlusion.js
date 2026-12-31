import occlusion from "./shaders/ambient-occlusion.glsl";
import blur from "./shaders/ambient-blur.glsl";
import { DataTexture, MeshNormalMaterial, Vector2, NearestFilter } from "./core.js";
import { NoBlending, MultiplyBlending, HalfFloatType, RedFormat } from "./constants.js";
import { DepthTexture, WebGLRenderTarget, ShaderMaterial } from "./resources.js";
import { Pass, FullScreenQuad } from "./passes.js";

const vertexShader = `varying vec2 vUv;
void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const display = `
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D tBeauty;
uniform mat4 cameraInverseProjectionMatrix;
uniform vec2 clipDepth;
uniform float cameraNear;
uniform float cameraFar;
uniform float showDepth;
uniform float composite;
void main() {
  vec4 value=texture2D(tDiffuse,vUv);
  if (showDepth>0.) {
    vec4 p=cameraInverseProjectionMatrix*vec4(0.,0.,clipDepth.x*value.r+clipDepth.y,1.);
    value=vec4(vec3(clamp((cameraFar+p.z/p.w)/(cameraFar-cameraNear),0.,1.)),1.);
  }
  if (composite>0.) value=texture2D(tBeauty,vUv)*vec4(value.rrr,1.);
  gl_FragColor=value;
}`;

function material(fragmentShader, uniforms, defines={}) {
  return new ShaderMaterial({vertexShader,fragmentShader,uniforms,defines,
    blending:NoBlending,depthTest:false,depthWrite:false,toneMapped:false});
}
const uniform = value => ({value});

// Both effects reconstruct from an unfiltered depth attachment. SSAO
// samples a hemisphere in view space, SAO a spiral in screen pixels.
class AmbientPass extends Pass {
  constructor(scene,camera,width,height,samples,screenRadius) {
    super();
    if (!Number.isInteger(samples) || samples < 1 || samples > 256)
      throw RangeError("Invalid occlusion sample count");
    this.scene=scene;
    this.camera=camera;
    this.clear=true;
    this.needsSwap=false;
    this.width=width;
    this.height=height;
    this.resolution=new Vector2(width,height);
    this.normalRenderTarget=new WebGLRenderTarget(width,height,{
      type:HalfFloatType,depthTexture:new DepthTexture(width,height),
      minFilter:NearestFilter,magFilter:NearestFilter,
    });
    const target=()=>new WebGLRenderTarget(width,height,{type:HalfFloatType,depthBuffer:false});
    this.raw=target();
    this.blurIntermediateRenderTarget=target();
    this.filtered=screenRadius ? this.raw : target();
    this.normalMaterial=new MeshNormalMaterial();
    this.noiseTexture=new DataTexture(new Uint8Array([
      0,128,32,160,192,64,224,96,48,176,16,144,240,112,208,80,
    ]),4,4,RedFormat);
    this.noiseTexture.needsUpdate=true;
    const frame=this.frame={
      resolution:uniform(this.resolution),tNormal:uniform(this.normalRenderTarget.texture),
      tDepth:uniform(this.normalRenderTarget.depthTexture),clipDepth:uniform(new Vector2(2,-1)),
      cameraProjectionMatrix:uniform(camera.projectionMatrix),
      cameraInverseProjectionMatrix:uniform(camera.projectionMatrixInverse),
      cameraNear:uniform(camera.near),cameraFar:uniform(camera.far),
    };
    this.occlusionMaterial=material(occlusion,{
      ...frame,tNoise:uniform(this.noiseTexture),kernelRadius:uniform(0),
      minDistance:uniform(0),maxDistance:uniform(1),bias:uniform(0),
      intensity:uniform(1),scale:uniform(1),minResolution:uniform(0),
    },{SAMPLE_COUNT:samples,SCREEN_RADIUS:+screenRadius});
    const filter=(texture,x,y)=>material(blur,{
      ...frame,tDiffuse:uniform(texture),direction:uniform(new Vector2(x,y)),
      radius:uniform(2),depthCutoff:uniform(0),stdDev:uniform(1.5),
    });
    this.vBlurMaterial=filter(this.raw.texture,0,1);
    this.hBlurMaterial=filter(this.blurIntermediateRenderTarget.texture,1,0);
    this.copyMaterial=material(display,{...frame,tDiffuse:uniform(null),tBeauty:uniform(null),
      showDepth:uniform(0),composite:uniform(0)});
    this.fsQuad=new FullScreenQuad(null);
    this.targets=new Set([this.normalRenderTarget,this.raw,this.filtered,this.blurIntermediateRenderTarget]);
  }
  setSize(width,height) {
    this.width=width;
    this.height=height;
    this.resolution.set(width,height);
    for (const target of this.targets) target.setSize(width,height);
  }
  dispose() {
    for (const target of this.targets) target.dispose();
    for (const obj of [this.normalMaterial,this.occlusionMaterial,this.noiseTexture,
      this.vBlurMaterial,this.hBlurMaterial,this.fsQuad,this.copyMaterial]) obj.dispose();
  }
  _normals(r) {
    const {scene,camera}=this, override=scene.overrideMaterial, background=scene.background,
      backgroundNode=scene.backgroundNode;
    const hidden=[];
    try {
      scene.traverse(o=>{
        if (o.visible && (o.isPoints || o.isLine || o.isLine2 || o.isSprite)) {
          hidden.push(o);
          o.visible=false;
        }
      });
      scene.overrideMaterial=this.normalMaterial;
      scene.background=scene.backgroundNode=null;
      r.setRenderTarget(this.normalRenderTarget);
      r.setClearColor(0x7777ff,1);
      r.clear();
      r.render(scene,camera);
    } finally {
      for (const o of hidden) o.visible=true;
      scene.overrideMaterial=override;
      scene.background=background;
      scene.backgroundNode=backgroundNode;
    }
  }
  _draw(r,mat,target) {
    this.fsQuad.material=mat;
    r.setRenderTarget(target);
    this.fsQuad.render(r);
  }
  render(r,write,read) {
    const {camera,frame}=this;
    const saved=r.getRenderTarget(),face=r.getActiveCubeFace(),level=r.getActiveMipmapLevel();
    const color=r.getClearColor(),alpha=r.getClearAlpha(),auto=r.autoClear,mask=r._composerMask;
    frame.cameraNear.value=camera.near;
    frame.cameraFar.value=camera.far;
    frame.cameraProjectionMatrix.value=camera.projectionMatrix;
    frame.cameraInverseProjectionMatrix.value=camera.projectionMatrixInverse;
    const clip=frame.clipDepth.value;
    if (camera.reversedDepth) clip.set(-1,1);
    else if (camera.coordinateSystem===2001) clip.set(1,0);
    else clip.set(2,-1);
    const {output,radius,cutoff,stdDev}=this._configure(this.occlusionMaterial.uniforms);
    try {
      r.autoClear=false;
      r._composerMask=null;
      this._normals(r);
      let source;
      if (output===4) source=this.normalRenderTarget.texture;
      else if (output===3) source=this.normalRenderTarget.depthTexture;
      else {
        this._draw(r,this.occlusionMaterial,this.raw);
        source=this.raw.texture;
        if (radius>0 && output!==1) {
          for (const mat of [this.vBlurMaterial,this.hBlurMaterial]) {
            mat.uniforms.radius.value=Math.floor(radius);
            mat.uniforms.stdDev.value=stdDev;
            mat.uniforms.depthCutoff.value=cutoff;
          }
          this._draw(r,this.vBlurMaterial,this.blurIntermediateRenderTarget);
          this._draw(r,this.hBlurMaterial,this.filtered);
          source=this.filtered.texture;
        }
      }
      r._composerMask=mask;
      const copy=this.copyMaterial;
      // Composer passes with needsSwap=false multiply in place. At the
      // screen boundary the beauty image still lives in the read buffer.
      const composite=output===0 && this.renderToScreen && !!read;
      copy.blending=output===0 && !composite ? MultiplyBlending : NoBlending;
      copy.uniforms.composite.value=+composite;
      copy.uniforms.showDepth.value=+(output===3);
      copy.uniforms.tDiffuse.value=source;
      copy.uniforms.tBeauty.value=composite ? read.texture : null;
      this._draw(r,copy,this.renderToScreen ? null : read);
    } finally {
      r._composerMask=mask;
      r.autoClear=auto;
      r.setClearColor(color,alpha);
      r.setRenderTarget(saved,face,level);
    }
  }
}

export class SSAOPass extends AmbientPass {
  static OUTPUT={Default:0,SSAO:1,Blur:2,Depth:3,Normal:4};
  constructor(scene,camera,width=512,height=512,kernelSize=32) {
    super(scene,camera,width,height,kernelSize,false);
    this.kernelRadius=8;
    this.minDistance=.005;
    this.maxDistance=.1;
    this.output=0;
    this.ssaoRenderTarget=this.raw;
    this.blurRenderTarget=this.filtered;
    this.ssaoMaterial=this.occlusionMaterial;
    this.blurMaterial=this.hBlurMaterial;
  }
  _configure(u) {
    u.kernelRadius.value=this.kernelRadius;
    u.minDistance.value=this.minDistance;
    u.maxDistance.value=this.maxDistance;
    return {output:this.output,radius:2,stdDev:1.5,cutoff:.1*this.kernelRadius};
  }
}

export class SAOPass extends AmbientPass {
  static OUTPUT={Default:0,SAO:1,Normal:2};
  constructor(scene,camera,resolution=new Vector2(256,256)) {
    super(scene,camera,resolution.x,resolution.y,16,true);
    this.params={output:0,saoBias:.5,saoIntensity:.18,saoScale:1,saoKernelRadius:100,
      saoMinResolution:0,saoBlur:true,saoBlurRadius:8,saoBlurStdDev:4,saoBlurDepthCutoff:.01};
    this.saoRenderTarget=this.raw;
    this.saoMaterial=this.occlusionMaterial;
    this.materialCopy=this.copyMaterial;
  }
  _configure(u) {
    const p=this.params;
    u.kernelRadius.value=p.saoKernelRadius;
    u.intensity.value=10*p.saoIntensity;
    u.bias.value=p.saoBias;
    u.scale.value=p.saoScale;
    u.minResolution.value=p.saoMinResolution;
    return {output:p.output===2 ? 4 : p.output===1 ? 2 : 0,
      radius:p.saoBlur ? p.saoBlurRadius : 0,stdDev:p.saoBlurStdDev,
      cutoff:p.saoBlurDepthCutoff*(this.camera.far-this.camera.near)};
  }
}
