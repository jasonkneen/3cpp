// Hashed alpha testing. Blend the thresholds of adjacent object-space
// grids, then correct the resulting trapezoidal distribution back to uniform.
float coverageRandom(vec3 cell) {
  vec3 x = fract(cell*vec3(.1031,.1030,.0973));
  x += dot(x,x.yzx+33.33);
  return fract((x.x+x.y)*x.z);
}
float coverageThreshold(vec3 p) {
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  float lod=-log2(max(footprint*.05,1.e-6));
  vec3 grid=p*exp2(floor(lod));
  float fraction=fract(lod);
  float x=mix(coverageRandom(floor(grid)),coverageRandom(floor(grid*2.)),fraction);
  float a=max(min(fraction,1.-fraction),1.e-6);
  float divisor=2.*a*(1.-a);
  float t=x<a ? x*x/divisor : (x>1.-a ? 1.-(1.-x)*(1.-x)/divisor : (x-.5*a)/(1.-a));
  return clamp(t,1.e-6,1.);
}
