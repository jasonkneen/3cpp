// Energy-preserving Oren-Nayar. Return diffuse reflectance multiplied by
// pi so the built-in light loop and the TSL adapter can share the fit.
#ifndef CPP_EON
#define CPP_EON
float eonDirection(float cosine, float roughness, float scale) {
  float t = 1. - clamp(cosine,0.,1.);
  float g = t * (.0571085289 + t * (.491881867 + t * (t*.0714429953 - .332181442)));
  return scale * (1. + roughness * g);
}
vec3 eonReflectance(vec3 color, float roughness, float nv, float nl, float lv, bool ambientOnly) {
  vec3 rho = clamp(color,0.,1.);
  if (roughness <= 1.e-7) return rho;
  float scale = 1. / (1. + (.5 - 2./(3.*3.141592653589793)) * roughness);
  float average = scale * (1. + (2./3. - 28./(15.*3.141592653589793)) * roughness);
  vec3 multiple = rho*rho*average / max(1.-rho*(1.-average),vec3(1.e-7));
  float ev = eonDirection(nv,roughness,scale);
  if (ambientOnly) return mix(multiple,rho,ev);
  float el = eonDirection(nl,roughness,scale);
  float projected = lv - nl*nv;
  float slope = projected > 0. ? projected / max(1.e-7,max(nl,nv)) : projected;
  float loss = max(1.e-7,1.-ev)*max(1.e-7,1.-el) / max(1.e-7,1.-average);
  return rho * (scale * (1. + roughness*slope)) + multiple*loss;
}
#endif
