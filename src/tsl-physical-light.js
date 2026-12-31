import {
  Node, mat3, positionView, normalView, positionViewDirection, diffuseColor,
  roughness, metalness, vec3, float, mix,
} from "./tsl-core.js";
import {
  iridescence, iridescenceIOR, iridescenceThickness, clearcoatNormalView, clearcoat, clearcoatRoughness,
  specularColor, specularF90, specularColorBlended, diffuseRoughness, sheen, sheenRoughness,
  retroreflectivity,
} from "./tsl-material.js";
import {
  BRDF_Lambert, BRDF_GGX, BRDF_Sheen, F_Schlick, Schlick_to_F0, BRDF_EON, EON_DirectionalAlbedo,
  diffuseContribution, DFGLUT, getRoughness, EnvironmentBRDF, LTC_Uv, LTC_Evaluate,
} from "./tsl-lighting.js";
import { LightingModel } from "./tsl-light-graph.js";

const invPi=1/Math.PI;
const nv=normalView.dot(positionViewDirection).clamp();
const coatNV=clearcoatNormalView.dot(positionViewDirection).clamp();
const coatF0=vec3(.04),coatF90=float(1);
const reflectView=positionViewDirection.negate().reflect(normalView);
const sheenCover=sheen.r.max(sheen.g).max(sheen.b);
function sheenAlbedo(direction) {
  const width=sheenRoughness.clamp(.07,1),inv=width.add(.1).reciprocal();
  const a=width.mul(1.0678).add(width.pow2().mul(.4573)).sub(inv.mul(.8469)).sub(1.9362);
  const b=width.mul(.5538).sub(width.pow2().mul(.467),inv.mul(.1255),.6014);
  return a.mul(normalView.dot(direction).clamp()).add(b).exp().clamp();
}
function film(color) {
  // Reuse the spectral thin-film evaluator from the physical draw shader.
  return new Node("vec3",[],s=>
    "evalIridescence(1.,"+[iridescenceIOR,nv,iridescenceThickness,color].map(n=>s.build(n)).join(",")+")");
}

export class PhysicalLightingModel extends LightingModel {
  constructor(clearcoat=false,sheen=false,iridescence=false,anisotropy=false,transmission=false,
      dispersion=false,retroreflection=false,diffuseRoughness=false) {
    super();
    Object.assign(this,{clearcoat,sheen,iridescence,anisotropy,transmission,dispersion,retroreflection,diffuseRoughness});
  }
  start(builder) {
    this.width=builder.link.surfaceFields?.specularColorBlended ? roughness : getRoughness({roughness});
    this.dfg=DFGLUT({roughness:this.width,dotNV:nv});
    const ess=this.dfg.x.add(this.dfg.y);
    this.multiScatteringCompensation=specularColorBlended.mul(ess.reciprocal().sub(1)).add(1);
    if (this.clearcoat) {
      this.coatWidth=builder.link.surfaceFields?.clearcoat ? clearcoatRoughness : getRoughness({roughness:clearcoatRoughness});
      this.clearcoatRadiance=vec3(0).toVar();
      this.clearcoatSpecularDirect=vec3(0).toVar();
      this.clearcoatSpecularIndirect=vec3(0).toVar();
    }
    if (this.sheen) {
      this.sheenSpecularDirect=vec3(0).toVar();
      this.sheenSpecularIndirect=vec3(0).toVar();
      this.sheenAlbedo=sheenAlbedo(positionViewDirection);
    }
    if (this.iridescence) {
      const dielectric=film(specularColor),metal=film(diffuseColor.rgb);
      this.iridescenceFresnel=mix(dielectric,metal,metalness);
      this.iridescenceF0Dielectric=Schlick_to_F0({f:dielectric,f90:1,dotVH:nv});
      this.iridescenceF0Metallic=Schlick_to_F0({f:metal,f90:1,dotVH:nv});
    }
    if (this.diffuseRoughness)
      this.eonDirectionalAlbedo=EON_DirectionalAlbedo({diffuseColor:diffuseColor.rgb,roughness:diffuseRoughness,dotNV:nv});
    this.singleScatteringDielectric=vec3(0).toVar();
    this.multiScatteringDielectric=vec3(0).toVar();
    this.computeMultiscattering(this.singleScatteringDielectric,this.multiScatteringDielectric,
      specularF90,specularColor,this.iridescenceF0Dielectric);
    super.start(builder);
  }
  computeMultiscattering(single,multi,f90,f0,filmF0=null) {
    const base=filmF0 ? mix(f0,filmF0,iridescence) : f0;
    const energy=base.mul(this.dfg.x).add(this.dfg.y.mul(f90));
    const remaining=this.dfg.x.add(this.dfg.y).oneMinus();
    const average=base.add(base.oneMinus().mul(1/21));
    const scattered=average.mul(remaining);
    single.addAssign(energy);
    multi.addAssign(energy.mul(scattered).div(scattered.oneMinus()));
  }
  direct({lightDirection:l,lightColor,reflectedLight}) {
    let irradiance=normalView.dot(l).clamp().mul(lightColor);
    if (this.clearcoat) {
      const coat=BRDF_GGX({lightDirection:l,normalView:clearcoatNormalView,
        f0:coatF0,f90:coatF90,roughness:this.coatWidth});
      this.clearcoatSpecularDirect.addAssign(clearcoatNormalView.dot(l).clamp().mul(lightColor,coat));
    }
    if (this.sheen) {
      this.sheenSpecularDirect.addAssign(irradiance.mul(BRDF_Sheen({lightDirection:l})));
      irradiance=irradiance.mul(sheenCover.mul(this.sheenAlbedo.max(sheenAlbedo(l))).oneMinus());
    }
    const fresnel=v=>F_Schlick({f0:specularColor,f90:specularF90,dotVH:v.dot(l.add(v).normalize()).clamp()});
    const specular=v=>BRDF_GGX({lightDirection:l,viewDirection:v,
      f0:specularColorBlended,f90:specularF90,roughness:this.width,f:this.iridescenceFresnel,
      USE_IRIDESCENCE:this.iridescence,USE_ANISOTROPY:this.anisotropy});
    let f=fresnel(positionViewDirection),brdf=specular(positionViewDirection);
    if (this.retroreflection) {
      f=mix(f,fresnel(reflectView),retroreflectivity.clamp());
      brdf=mix(brdf,specular(reflectView),retroreflectivity.clamp());
    }
    const diffuse=this.diffuseRoughness ?
      BRDF_EON({lightDirection:l,diffuseColor:diffuseColor.rgb,roughness:diffuseRoughness}).mul(metalness.oneMinus()) :
      BRDF_Lambert({diffuseColor:diffuseContribution});
    reflectedLight.directDiffuse.addAssign(irradiance.mul(diffuse,f.oneMinus()));
    reflectedLight.directSpecular.addAssign(irradiance.mul(brdf,this.multiScatteringCompensation));
  }
  directRectArea({lightColor,lightPosition:p,halfWidth:u,halfHeight:v,reflectedLight,ltc_1,ltc_2}) {
    const bounds={p0:p.add(u).sub(v),p1:p.sub(u).sub(v),p2:p.sub(u).add(v),p3:p.add(u).add(v),
      P:positionView,V:positionViewDirection};
    const integrate=(N,mInv)=>LTC_Evaluate({...bounds,N,mInv}).mul(lightColor);
    const specular=(N,width,f0,f90)=>{
      const uv=LTC_Uv({N,V:bounds.V,roughness:width});
      const t=ltc_1.sample(uv), response=ltc_2.sample(uv);
      const inverse=mat3(vec3(t.x,0,t.y),vec3(0,1,0),vec3(t.z,0,t.w));
      const fresnel=f0.mul(response.x).add(f90.sub(f0).mul(response.y));
      return integrate(N,inverse).mul(fresnel);
    };
    reflectedLight.directDiffuse.addAssign(integrate(normalView,mat3()).mul(diffuseContribution));
    reflectedLight.directSpecular.addAssign(specular(normalView,this.width,specularColorBlended,specularF90));
    if (this.clearcoat)
      this.clearcoatSpecularDirect.addAssign(specular(clearcoatNormalView,this.coatWidth,coatF0,coatF90));
  }
  indirect(builder) {
    this.indirectDiffuse(builder);
    this.indirectSpecular(builder);
    this.ambientOcclusion(builder);
  }
  indirectDiffuse({context}) {
    const energy=this.singleScatteringDielectric.add(this.multiScatteringDielectric).oneMinus();
    this.albedo=energy.mul(this.diffuseRoughness ? this.eonDirectionalAlbedo.mul(metalness.oneMinus()) : diffuseContribution);
    let diffuse=context.irradiance.mul(this.albedo,invPi);
    if (this.sheen) {
      this.sheenSpecularIndirect.addAssign(context.irradiance.mul(sheen,this.sheenAlbedo,invPi));
      diffuse=diffuse.mul(sheenCover.mul(this.sheenAlbedo).oneMinus());
    }
    context.reflectedLight.indirectDiffuse.addAssign(diffuse);
  }
  indirectSpecular({context}) {
    const {radiance,iblIrradiance,reflectedLight}=context;
    if (!context.hasEnvironment) return;
    const first=vec3(0).toVar(),multiple=vec3(0).toVar();
    this.computeMultiscattering(first,multiple,specularF90,diffuseColor.rgb,this.iridescenceF0Metallic);
    const single=mix(this.singleScatteringDielectric,first,metalness);
    const multi=mix(this.multiScatteringDielectric,multiple,metalness);
    const energy=iblIrradiance.mul(invPi);
    let spec=radiance.mul(single).add(multi.mul(energy)), diffuse=this.albedo.mul(energy);
    if (this.sheen) {
      const factor=sheenCover.mul(this.sheenAlbedo).oneMinus();
      this.sheenSpecularIndirect.addAssign(energy.mul(sheen,this.sheenAlbedo));
      spec=spec.mul(factor);
      diffuse=diffuse.mul(factor);
    }
    if (this.clearcoat) this.clearcoatSpecularIndirect.addAssign(this.clearcoatRadiance.mul(
      EnvironmentBRDF({roughness:this.coatWidth,dotNV:coatNV,specularColor:coatF0,specularF90:coatF90})));
    reflectedLight.indirectSpecular.addAssign(spec);
    reflectedLight.indirectDiffuse.addAssign(diffuse);
  }
  ambientOcclusion({context}) {
    const {ambientOcclusion:ao,reflectedLight}=context;
    const exponent=this.width.mul(-16).sub(1).exp2();
    reflectedLight.indirectDiffuse.mulAssign(ao);
    reflectedLight.indirectSpecular.mulAssign(ao.add(nv.add(ao).pow(exponent)).sub(1).clamp());
    this.clearcoatSpecularIndirect?.mulAssign(ao);
    this.sheenSpecularIndirect?.mulAssign(ao);
  }
  finish({context}) {
    const result=context.outgoingLight;
    if (this.clearcoat) {
      const f=F_Schlick({dotVH:coatNV,f0:coatF0,f90:coatF90});
      const cover=clearcoat.clamp();
      result.assign(result.mul(f.mul(cover).oneMinus()).add(
        this.clearcoatSpecularDirect.add(this.clearcoatSpecularIndirect).mul(cover)));
    }
    if (this.sheen) result.addAssign(this.sheenSpecularDirect.add(this.sheenSpecularIndirect));
  }
}
