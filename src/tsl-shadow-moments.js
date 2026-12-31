import { Fn, Loop, float, int, vec2, vec4, texture, uv, rtt } from "./tsl-core.js";
import { shadowValue } from "./tsl-shadow-filters.js";

// The first pass reads raw depth. For the second pass recover E[z²]
// from the stored standard deviation and mean before averaging again.
function distribution(input,shadow,vertical) {
  const samples=shadowValue(shadow,"blurSamples").floor().max(1);
  const radius=shadowValue(shadow,"radius"),size=shadowValue(shadow,"mapSize","vec2");
  const spread=(vertical ? vec2(0,radius) : vec2(radius,0)).div(size);
  return Fn(()=>{
    const sum=vec2(0).toVar();
    Loop(int(samples),({i})=>{
      const offset=float(i).mul(2).div(samples.sub(1).max(1)).sub(1);
      const p=uv().add(spread.mul(samples.equal(1).select(0,offset)));
      const value=input.sample(p);
      const square=vertical ? value.x.pow2() : value.xy.dot(value.xy);
      sum.addAssign(vec2(value.x,square));
    });
    const moments=sum.div(samples);
    const sigma=moments.y.sub(moments.x.pow2()).max(0).sqrt();
    return vec4(moments.x,sigma,0,1);
  })();
}

export class ShadowMoments {
  constructor(owner) {
    const {shadow}=owner,{x,y}=shadow.mapSize;
    // Unlinked views prevent either blur pass from scheduling its parent
    // shadow pass. Only the depth input needs atlas coordinates.
    this.depth=texture(owner._depth.value);
    this.depth.shadowUV=owner._depth.shadowUV;
    this.vertical=rtt(distribution(this.depth,shadow,true),x,y);
    this.horizontal=rtt(distribution(texture(this.vertical.value),shadow,false),x,y);
    this.output=texture(this.horizontal.value);
    owner.vsmShadowMapVertical=this.vertical.renderTarget;
    owner.vsmShadowMapHorizontal=this.horizontal.renderTarget;
  }
  update(frame,owner) {
    const {x,y}=owner.shadow.mapSize;
    this.depth.value=owner._depth.value;
    this.vertical.setSize(x,y).updateBefore(frame);
    this.horizontal.setSize(x,y).updateBefore(frame);
    owner.vsmMaterialVertical=this.vertical.quadMesh.material;
    owner.vsmMaterialHorizontal=this.horizontal.quadMesh.material;
  }
  dispose() {
    for (const pass of [this.vertical,this.horizontal]) {
      pass.quadMesh?.material.dispose();
      pass.dispose();
    }
  }
}
