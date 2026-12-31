import { NodeMaterial, Vector2 } from "./core.js";
import { ShaderMaterial } from "./resources.js";
import { NoBlending, NormalBlending } from "./constants.js";
import {
  attribute, cameraProjectionMatrix as projection, materialColor, materialLineDashOffset,
  materialLineDashSize, materialLineGapSize, materialLineScale, materialLineWidth, materialOpacity,
  modelViewMatrix, positionGeometry, screenDPR, viewportSize, viewportOpaqueMipTexture,
  float, mix, smoothstep, uv, varying, vec2, vec3, vec4,
} from "./tsl.js";

// Return the distance from a fragment's camera ray to the finite line.
// For an orthographic camera, all rays have the same -Z direction.
function separation(p,a,b,perspective) {
  const direction=perspective.select(p.normalize(),vec3(0,0,-1));
  const origin=perspective.select(vec3(0),vec3(p.xy,0));
  const edge=b.sub(a),base=a.sub(origin);
  const projected=edge.sub(direction.mul(direction.dot(edge)));
  const t=base.dot(projected).negate().div(projected.dot(projected).max(1e-12)).clamp();
  const closest=base.add(edge.mul(t));
  return closest.sub(direction.mul(direction.dot(closest).max(0))).length();
}

export class Line2NodeMaterial extends NodeMaterial {
  type="Line2NodeMaterial";
  isLine2NodeMaterial=true;
  isLineBasicMaterial=true;
  isLineDashedMaterial=true;
  constructor(options={}) {
    super({lights:false,linewidth:1,linecap:"round",linejoin:"round",fog:true,
      blending:NoBlending,alphaToCoverage:true,worldUnits:false,dashed:false,
      scale:1,dashOffset:0,dashSize:3,gapSize:1,offsetNode:null,
      dashScaleNode:null,dashSizeNode:null,gapSizeNode:null,...options});
  }
  get lineColorNode() { return this.colorNode; }
  set lineColorNode(node) { this.colorNode=node; }
  get dashed() { return this._dash; }
  set dashed(value) { if (value!==this._dash) { this._dash=value;this.needsUpdate=true; } }
  get worldUnits() { return this._world; }
  set worldUnits(value) { if (value!==this._world) { this._world=value;this.needsUpdate=true; } }
  get alphaToCoverage() { return this._aa; }
  set alphaToCoverage(value) { if (value!==this._aa) { this._aa=value;this.needsUpdate=true; } }

  setupLine(renderer,geometry) {
    const useAA=this.alphaToCoverage && renderer.currentSamples>1;
    const width=materialLineWidth.max(1e-7);
    const a=modelViewMatrix.mul(vec4(attribute("instanceStart"),1)).xyz;
    const b=modelViewMatrix.mul(vec4(attribute("instanceEnd"),1)).xyz;
    const isEnd=positionGeometry.y.greaterThan(.5);
    const side=positionGeometry.x;
    const cap=positionGeometry.y.lessThan(0).or(positionGeometry.y.greaterThan(1));
    const perspective=projection.element(2).w.equal(-1);
    // Trim in eye space before division by w. Interpolate the distance
    // using the same fraction so a dash never jumps at the camera plane.
    const plane=projection.element(3).z.mul(-.5).div(projection.element(2).z);
    const cuts=perspective.and(a.z.lessThan(0).notEqual(b.z.lessThan(0)));
    const t=plane.sub(a.z).div(b.z.sub(a.z));
    const ta=cuts.and(a.z.greaterThanEqual(0)).select(t,0);
    const tb=cuts.and(b.z.greaterThanEqual(0)).select(t,1);
    const start=mix(a,b,ta),end=mix(a,b,tb);
    const ca=projection.mul(vec4(start,1)),cb=projection.mul(vec4(end,1));
    const clip=isEnd.select(cb,ca);
    const v=uv();
    let vertex,inside=this.maskNode,alpha=float(this.opacityNode ?? materialOpacity);
    const require=node=>{inside=inside ? inside.and(node) : node;};
    if (this.worldUnits) {
      const along=end.sub(start).normalize();
      const forward=perspective.select(start.add(end).normalize(),vec3(0,0,-1));
      const up=along.cross(forward).normalize();
      let delta=up.mul(side.negate());
      if (!this.dashed) delta=delta.add(along.mul(isEnd.select(1,-1)),
        along.cross(up).mul(cap.select(-1,1)));
      const point=isEnd.select(end,start).add(delta.mul(width,.5));
      const projected=projection.mul(vec4(point,1));
      const z=projected.w.greaterThan(0).select(clip.z.div(clip.w).mul(projected.w),projected.z);
      vertex=vec4(projected.xy,z,projected.w);
      if (!this.dashed) {
        const distance=separation(varying(point),varying(a),varying(b),perspective).div(width);
        if (useAA) {
          const f=distance.fwidth();
          alpha=alpha.mul(smoothstep(float(.5).sub(f),f.add(.5),distance).oneMinus());
        } else require(distance.lessThanEqual(.5));
      }
    } else {
      const pixels=viewportSize.div(screenDPR);
      const axis=cb.xy.div(cb.w).sub(ca.xy.div(ca.w)).mul(pixels).normalize();
      const across=vec2(axis.y,axis.x.negate()).mul(side);
      const extension=cap.select(isEnd.select(1,-1),0);
      const offset=across.add(axis.mul(extension)).mul(width,clip.w).div(pixels);
      vertex=clip.add(vec4(offset,0,0));
      if (!this.dashed) {
        const radius=v.x.pow2().add(v.y.abs().sub(1).pow2());
        if (useAA) {
          const f=radius.fwidth();
          alpha=alpha.mul(v.y.abs().greaterThan(1).select(
            smoothstep(f.oneMinus(),f.add(1),radius).oneMinus(),1));
        } else require(v.y.abs().lessThanEqual(1).or(radius.lessThanEqual(1)));
      }
    }
    if (this.dashed) {
      const d=mix(attribute("instanceDistanceStart","float"),
        attribute("instanceDistanceEnd","float"),isEnd.select(tb,ta));
      const distance=varying(d.mul(this.dashScaleNode ?? materialLineScale).add(this.offsetNode ?? materialLineDashOffset));
      const dash=float(this.dashSizeNode ?? materialLineDashSize);
      const gap=float(this.gapSizeNode ?? materialLineGapSize);
      require(v.y.abs().lessThanEqual(1).and(distance.mod(dash.add(gap).max(1e-7)).lessThanEqual(dash)));
    }
    let color=vec4(this.colorNode ?? materialColor);
    if (this.vertexColors && geometry?.attributes.instanceColorStart) {
      const endpoint=isEnd.select(attribute("instanceColorEnd"),attribute("instanceColorStart"));
      // Classic lines interpolate endpoint colors between vertices. The
      // node material evaluates the endpoint choice in the fragment.
      const rgb=this.isLineMaterial ? varying(endpoint) : endpoint;
      color=color.mul(vec4(rgb,1));
    }
    if (this.transparent && this.blending===NoBlending)
      color=vec4(mix(viewportOpaqueMipTexture().rgb,color.rgb,alpha),color.a);
    return {vertexNode:this.vertexNode ?? vertex,maskNode:inside,opacityNode:alpha,colorNode:color};
  }
}

// Classic addon uniforms stay writable for code that animates a
// LineMaterial. Convert the surface once, sharing the wide-line shader.
export class LineMaterial extends ShaderMaterial {
  type="LineMaterial";
  isLineMaterial=true;
  #node;
  constructor(options={}) {
    super({blending:NormalBlending,linewidth:1,resolution:new Vector2(1,1),dashScale:1,dashSize:1,gapSize:1,dashOffset:0,
      worldUnits:false,dashed:false,alphaToCoverage:false,clipping:true,...options});
    this.#bindings();
  }
  #bindings() {
    const uniforms={};
    for (const key of ["linewidth","resolution","dashScale","dashSize","gapSize","dashOffset","opacity","color"]) {
      const source=this;
      uniforms[key==="color" ? "diffuse" : key]={
        get value() { return source[key]; },
        set value(value) { source[key]=value; },
      };
    }
    uniforms.widthPx=uniforms.linewidth;
    this.uniforms=uniforms;
  }
  clone() { return new this.constructor().copy(this); }
  copy(source) { super.copy(source);this.#bindings();return this; }
  fromJSON(json,textures) { super.fromJSON(json,textures);this.#bindings();return this; }
  _lineSurface() {
    const node=this.#node ??= new Line2NodeMaterial();
    for (const key of Object.keys(this)) {
      if (!["id","type","_uuid","isShaderMaterial","vertexShader","fragmentShader","uniforms","version"].includes(key))
        node[key]=this[key];
    }
    node.scale=this.dashScale;
    node.version=this.version;
    node.uuid=this.uuid;
    return node;
  }
  dispose() { this.#node?.dispose();this.#node=null;super.dispose(); }
}
