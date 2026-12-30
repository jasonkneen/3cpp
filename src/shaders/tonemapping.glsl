 vec3 LinearToneMapping(vec3 c){return clamp(exposure*c,0.,1.);}
 vec3 ReinhardToneMapping(vec3 c){c*=exposure;return clamp(c/(vec3(1.)+c),0.,1.);}
 vec3 CineonToneMapping(vec3 c){
 c*=exposure;
 c=max(vec3(0.),c-.004);
 return pow((c*(6.2*c+.5))/(c*(6.2*c+1.7)+.06),vec3(2.2));
 }
 vec3 RRTAndODTFit(vec3 v){
 vec3 a=v*(v+.0245786)-.000090537;
 vec3 b=v*(.983729*v+.432951)+.238081;
 return a/b;
 }
 vec3 ACESFilmicToneMapping(vec3 c){
 mat3 inputMatrix=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
 mat3 outputMatrix=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
 c*=exposure/.6;
 c=inputMatrix*c;
 c=RRTAndODTFit(c);
 c=outputMatrix*c;
 return clamp(c,0.,1.);
 }
 const mat3 LINEAR_REC2020_TO_LINEAR_SRGB=mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187);
 const mat3 LINEAR_SRGB_TO_LINEAR_REC2020=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956);
 vec3 agxDefaultContrastApprox(vec3 x){
 vec3 x2=x*x;
 vec3 x4=x2*x2;
 return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+.4298*x2+.1191*x-.00232;
 }
 vec3 AgXToneMapping(vec3 c){
 mat3 AgXInsetMatrix=mat3(.856627153315983,.137318972929847,.11189821299995,.0951212405381588,.761241990602591,.0767994186031903,.0482516061458583,.101439036467562,.811302368396859);
 mat3 AgXOutsetMatrix=mat3(1.1271005818144368,-.1413297634984383,-.14132976349843826,-.11060664309660323,1.157823702216272,-.11060664309660294,-.016493938717834573,-.016493938717834257,1.2519364065950405);
 float AgxMinEv=-12.47393;
 float AgxMaxEv=4.026069;
 c*=exposure;
 c=LINEAR_SRGB_TO_LINEAR_REC2020*c;
 c=AgXInsetMatrix*c;
 c=max(c,1e-10);
 c=log2(c);
 c=(c-AgxMinEv)/(AgxMaxEv-AgxMinEv);
 c=clamp(c,0.,1.);
 c=agxDefaultContrastApprox(c);
 c=AgXOutsetMatrix*c;
 c=pow(max(vec3(0.),c),vec3(2.2));
 c=LINEAR_REC2020_TO_LINEAR_SRGB*c;
 return clamp(c,0.,1.);
 }
 vec3 NeutralToneMapping(vec3 c){
 float StartCompression=.8-.04;
 float Desaturation=.15;
 c*=exposure;
 float x=min(c.r,min(c.g,c.b));
 float offset=x<.08?x-6.25*x*x:.04;
 c-=offset;
 float peak=max(c.r,max(c.g,c.b));
 if(peak<StartCompression)return c;
 float d=1.-StartCompression;
 float newPeak=1.-d*d/(peak+d-StartCompression);
 c*=newPeak/peak;
 float g=1.-1./(Desaturation*(peak-newPeak)+1.);
 return mix(c,vec3(newPeak),g);
 }
