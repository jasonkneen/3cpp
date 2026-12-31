import {
  Node, Fn, float, vec2, vec3, vec4, property, texture, uniform, renderGroup, mix, positionWorld,
  normalWorld, viewZToLogarithmicDepth,
} from "./tsl-core.js";
import { DepthTexture, LinearFilter, WebGLRenderTarget } from "./render-target.js";
import { BasicShadowMap, PCFShadowMap, VSMShadowMap, NoBlending } from "./constants.js";
import { ShadowMoments } from "./tsl-shadow-moments.js";
import { BasicShadowFilter, PCFShadowFilter, VSMShadowFilter, shadowValue } from "./tsl-shadow-filters.js";

export const shadowPositionWorld=property("vec3","shadowPositionWorld");
const materials=new WeakMap();

export class ShadowBaseNode extends Node {
  static get type() { return "ShadowBaseNode"; }
  constructor(light) {
    super("float",[],s=>s.build(this.setup(s)),true);
    this.light=light;
    this.updateBeforeType="render";
    this.isShadowBaseNode=true;
    this._callbacks=new WeakMap();
  }
  isCacheable() { return false; }
  getShadowMaterial() {
    if (!materials.has(this.light)) {
      const pass=this.light._createShadowMaterial();
      pass.isShadowPassMaterial=true;
      pass.name="ShadowMaterial";
      pass.colorNode=vec4(0,0,0,1);
      pass.blending=NoBlending;
      pass.fog=false;
      materials.set(this.light,pass);
    }
    return materials.get(this.light);
  }
  disposeShadowMaterial() {
    materials.get(this.light)?.dispose();
    materials.delete(this.light);
  }
  getShadowRenderObjectFunction(renderer,shadow=this.light.shadow) {
    let draw=this._callbacks.get(renderer);
    const type=renderer.shadowMap.type;
    if (draw?.shadow!==shadow || draw?.shadowType!==type) {
      draw=(o,scene,camera,geometry,material,group,...args)=>{
        if (!o.castShadow && !(o.receiveShadow && type===VSMShadowMap)) return;
        const params=[renderer,o,camera,shadow.camera,geometry,scene.overrideMaterial,group];
        o.onBeforeShadow?.(...params);
        renderer.renderObject(o,scene,camera,geometry,material,group,...args);
        o.onAfterShadow?.(...params);
      };
      this._callbacks.set(renderer,Object.assign(draw,{shadow,shadowType:type}));
    }
    return draw;
  }
  setupShadowPosition({context,material}) {
    shadowPositionWorld.assign(material.receivedShadowPositionNode ?? context.shadowPositionWorld ?? positionWorld);
  }
}

export class ShadowNode extends ShadowBaseNode {
  static get type() { return "ShadowNode"; }
  constructor(light,shadow=null) {
    super(light);
    this.shadow=shadow ?? light.shadow;
    this.shadowMap=this.vsmShadowMapVertical=this.vsmShadowMapHorizontal=null;
    this.vsmMaterialVertical=this.vsmMaterialHorizontal=null;
    this.isShadowNode=true;
    this.depthLayer=0;
    this._depth=texture(new DepthTexture(1,1));
    this._depth.passNode=this;
    this._local=light.isPointLight || light.isSpotLight;
    if (this._local) {
      this._tile=uniform([0,0,1,1],"vec4").setGroup(renderGroup);
      this._inset=uniform(0).setGroup(renderGroup);
      if (light.isSpotLight) this._depth.shadowUV=uv=>{
        const clamped=uv.clamp(this._inset,this._inset.oneMinus());
        return this.atlasUV(vec2(clamped.x,clamped.y.oneMinus()));
      };
    }
    this._matrix=uniform(this.shadow.matrix,"mat4").setGroup(renderGroup)
      .onRenderUpdate(()=>this.shadow.matrix);
  }
  atlasUV(face) {
    const p=this._tile.xy.add(face.mul(this._tile.zw));
    return vec2(p.x,p.y.oneMinus());
  }
  getShadowFilterFn(type) {
    return type===BasicShadowMap ? BasicShadowFilter : type===VSMShadowMap ? VSMShadowFilter : PCFShadowFilter;
  }
  setupRenderTarget(shadow) {
    const {x:w,y:h}=shadow.mapSize;
    const depthTexture=new DepthTexture(w,h);
    const shadowMap=new WebGLRenderTarget(w,h,{depthTexture});
    return {depthTexture,shadowMap};
  }
  setupShadowCoord({renderer},position) {
    const {shadow}=this;
    const bias=shadow.biasNode ?? shadowValue(shadow,"bias");
    const coord=position.xyz.div(position.w);
    const z=shadow.camera.isPerspectiveCamera && renderer.capabilities?.logarithmicDepthBuffer ?
      viewZToLogarithmicDepth(position.w.negate(),shadowValue(shadow.camera,"near"),shadowValue(shadow.camera,"far")) :
      coord.z;
    return vec3(coord.x,coord.y.oneMinus(),renderer.reversedDepthBuffer ? z.sub(bias) : z.add(bias));
  }
  setupShadowFilter(builder,params) {
    const {shadowCoord:c,filterFn}=params;
    const inside=c.xy.greaterThanEqual(0).all().and(c.xy.lessThanEqual(1).all()).and(c.z.lessThanEqual(1));
    const visibility=filterFn.isFn ? filterFn(params) : filterFn(params,builder);
    return inside.select(visibility,1);
  }
  shadowPosition() {
    const world=shadowPositionWorld.add(normalWorld.mul(shadowValue(this.shadow,"normalBias")));
    return this._matrix.mul(vec4(world,1));
  }
  setupShadow(builder) {
    const {shadow,depthLayer}=this;
    const type=builder.renderer.shadowMap.type;
    const shadowCoord=this.setupShadowCoord(builder,this.shadowPosition(builder));
    const filterFn=shadow.filterNode ?? this.getShadowFilterFn(type);
    const variance=type===VSMShadowMap && !this.light.isPointLight;
    const depthTexture=variance ? (this._moments ??= new ShadowMoments(this)).output : this._depth;
    this._depth.shadowFilter=type===BasicShadowMap ? 1003 : LinearFilter;
    const visibility=this.setupShadowFilter(builder,{filterFn,shadowCoord,shadow,depthLayer,depthTexture});
    return mix(1,visibility,shadowValue(shadow,"intensity"));
  }
  setup(builder) {
    if (!builder.renderer.shadowMap.enabled) return float(1);
    (builder.link.passes ??= new Set()).add(this);
    return Fn(()=>{
      this.setupShadowPosition(builder);
      const value=this.setupShadow(builder);
      return builder.material.receivedShadowNode?.(value) ?? value;
    })();
  }
  renderShadow({renderer,scene,camera}) {
    if (this._local) return renderer._localDepth(scene,camera,this);
    renderer._sunDepth(scene,this.light,camera,false,this.shadow);
  }
  updateShadow(frame) {
    // Reuse the renderer's depth pass when the light belongs to the scene.
    // Explicit graphs can also supply a light outside that scene.
    if (this._local) {
      const active=frame.localShadows;
      const state=this.light.shadow===this.shadow && active?.slots.has(this.light) ? active : this.renderShadow(frame);
      const start=4*state.slots.get(this.light);
      this._tile.value=state.tile.subarray(start,start+4);
      this._inset.value=state.filter[start+2];
      this.shadowMap=state.target;
    } else {
      if (!frame.shadowDepths?.has(this.shadow)) this.renderShadow(frame);
      this.shadowMap=this.shadow.map;
    }
    this._depth.value=this.shadowMap.depthTexture;
    if (frame.renderer.shadowMap.type===VSMShadowMap && this._moments) this.vsmPass(frame.renderer);
  }
  vsmPass(renderer) {
    const moments=this._moments;
    if (moments.version===this.shadow._depthVersion && moments.source===this.shadowMap &&
        moments.renderer===renderer) return;
    moments.update({renderer},this);
    moments.version=this.shadow._depthVersion;
    moments.source=this.shadowMap;
    moments.renderer=renderer;
  }
  updateBefore(frame) {
    if (frame.renderer.shadowMap.enabled && frame.scene) this.updateShadow(frame);
  }
  dispose() {
    this.disposeShadowMaterial();
    this._moments?.dispose();
    this._moments=null;
    this.shadowAtlas?.dispose();
    this.shadowAtlas=this.shadowMap=null;
    super.dispose();
  }
}
export const shadow=(...args)=>new ShadowNode(...args);
