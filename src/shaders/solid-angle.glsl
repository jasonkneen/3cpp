#ifndef CPP3_SOLID_ANGLE
#define CPP3_SOLID_ANGLE
// Project a polygon edge onto the unit sphere and integrate its axis
// over the subtended angle. atan(y,x) stays stable near grazing angles.
vec3 areaEdge(vec3 a,vec3 b) {
  vec3 axis=cross(a,b);
  float sine=length(axis);
  return axis*(atan(sine,dot(a,b))/max(1.e-7,sine));
}
vec3 panelIntegral(vec3 a,vec3 b,vec3 c,vec3 d) {
  return (areaEdge(a,b)+areaEdge(b,c)+areaEdge(c,d)+areaEdge(d,a))*.159154943;
}
float panelFactor(vec3 integral,float z) {
  float size=length(integral);
  return max(0.,(size*size+z)/(size+1.));
}
#endif
