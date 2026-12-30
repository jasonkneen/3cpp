// Nine real spherical harmonics integrated over the shading hemisphere.
vec3 probeLight(int k,vec3 w) {
  float x=w.x,y=w.y,z=w.z;
  return .886227*lights[k+1].rgb +
    1.023328*(y*lights[k+2].rgb+z*lights[k+3].rgb+x*lights[k+4].rgb) +
    .858086*(x*y*lights[k+5].rgb+y*z*lights[k+6].rgb+x*z*lights[k+8].rgb) +
    (.743125*z*z-.247708)*lights[k+7].rgb +
    .429043*(x*x-y*y)*lights[k+9].rgb;
}
