// Integrate the projected solid angle of the spherical quadrilateral.
// Its winding also determines which side of the panel emits.
vec3 areaEdge(vec3 a,vec3 b) {
  vec3 axis=cross(a,b);
  float sine=length(axis);
  return axis*(atan(sine,dot(a,b))/max(1.e-7,sine));
}
void shadePanel(vec3 center,vec3 power,vec3 u,vec3 v) {
  if(dot(center,cross(u,v))<=0.)return;
  vec3 a=normalize(center-u-v), b=normalize(center+u-v);
  vec3 c=normalize(center+u+v), d=normalize(center-u+v);
  vec3 integral=(areaEdge(a,b)+areaEdge(b,c)+areaEdge(c,d)+areaEdge(d,a))*.159154943;
  float size=length(integral);
  float form=max(0.,(size*size+dot(sN,integral))/(size+1.));
  if(form==0.)return;
  // Evaluate the BRDF at the mean incident direction. Include the part of
  // a large emitter still visible when its center lies below the horizon.
  vec3 L=integral/max(size,1.e-6);
  float nl=dot(sN,L);
  if(nl<=.001)lightDiffuse+=sAlbedo*power*form;
  else shade(L,power*(form/nl));
}
