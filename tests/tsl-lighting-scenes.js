export function lighting(S,check) {
  const {float,vec3}=S;
  const color=vec3(.26,.52,.71),f0=vec3(.06,.21,.41),f90=float(.94);
  const lightDirection=vec3(.4,.5,.7).normalize();
  const normalView=vec3(0,0,1),viewDirection=vec3(.1,.3,.8).normalize();
  const dotNV=float(.61),dotNL=float(.75),dotVH=float(.22),roughness=float(.54);
  const standard={alpha:float(.47),dotNH:float(.88),dotNV,dotNL};
  const aniso={...standard,alphaT:float(.72),alphaB:float(.33),dotTH:float(.3),dotBH:float(.2),
    dotTV:float(.42),dotBV:float(.24),dotTL:float(.19),dotBL:float(.3)};
  const lobe={normalView,viewDirection,lightDirection,diffuseColor:color,roughness,f0,f90};
  check("lambert",S.BRDF_Lambert(lobe));
  check("ggxFactors",vec3(S.D_GGX(standard),S.V_GGX_SmithCorrelated(standard),S.D_GGX_Anisotropic(aniso)));
  check("anisotropicVisibility",vec3(S.V_GGX_SmithCorrelated_Anisotropic(aniso)));
  check("fresnel",S.F_Schlick({f0,f90,dotVH}));
  check("inverseFresnel",S.Schlick_to_F0({f:color,f90,dotVH:float(.43)}));
  check("ggx",S.BRDF_GGX(lobe).mul(3));
  check("eon",S.BRDF_EON(lobe).mul(3));
  check("eonSmooth",S.BRDF_EON({...lobe,roughness:float(0)}).mul(3));
  check("eonAlbedo",S.EON_DirectionalAlbedo({diffuseColor:color,roughness,dotNV}));
  check("dfg",vec3(S.DFGLUT({roughness,dotNV}),S.DFGLUT({dotNV:float(.23),roughness:float(.18)}).y));
  check("environmentBRDF",S.EnvironmentBRDF({dotNV,roughness,specularColor:f0,specularF90:f90}));
  const cutoffDistance=float(3),decayExponent=float(2);
  const falloff = x=>S.getDistanceAttenuation({lightDistance:float(x),cutoffDistance,decayExponent});
  check("attenuation",vec3(falloff(1.2),falloff(2),falloff(3.1)));
  const point=S.directPointLight({lightVector:vec3(1,.2,1),color,cutoffDistance,decayExponent});
  check("pointDirection",point.lightDirection);
  check("pointColor",point.lightColor);
  check("roughnessFloor",vec3(S.getRoughness({roughness:float(0)}),S.getGeometryRoughness(),S.getRoughness({roughness})));
  const coefficients = S.buffer(new Float32Array(Array.from({length:36},(_,i)=>.025+.012*(i%6))),"vec4",9);
  check("harmonics",S.getShIrradianceAt(lightDirection,coefficients).xyz);
  const panel={N:normalView,V:viewDirection,P:vec3(.2,.1,0),mInv:S.mat3(),
    p0:vec3(-1,-.75,1),p1:vec3(-1,.75,1),p2:vec3(1,.75,1),p3:vec3(1,-.75,1)};
  check("ltcUV",vec3(S.LTC_Uv({...panel,roughness}),0));
  check("ltcPanel",S.LTC_Evaluate(panel));
  const skew=S.mat3(.6,.1,.05,0,.8,0,.1,.2,1);
  check("ltcSkew",S.LTC_Evaluate({...panel,mInv:skew}));
  check("ltcClipped",S.LTC_Evaluate({...panel,N:lightDirection}));
  check("ltcVolume",S.LTC_Evaluate_Volume(panel));
  check("ltcBack",S.LTC_Evaluate_Volume({...panel,P:vec3(0,0,2)}));
}
