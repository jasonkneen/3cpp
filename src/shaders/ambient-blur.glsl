varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform sampler2D tNormal;
uniform vec2 resolution;
uniform vec2 direction;
uniform float depthCutoff;
uniform float radius;
uniform float stdDev;
uniform vec2 clipDepth;
uniform mat4 cameraInverseProjectionMatrix;

float distanceAt(ivec2 pixel) {
  float z=texelFetch(tDepth,pixel,0).r;
  vec4 pos=cameraInverseProjectionMatrix*vec4(0.,0.,clipDepth.x*z+clipDepth.y,1.);
  return -pos.z/pos.w;
}
void main() {
  ivec2 p=ivec2(vUv*resolution);
  float z=distanceAt(p);
  vec3 n=texelFetch(tNormal,p,0).rgb;
  float total=texelFetch(tDiffuse,p,0).r;
  float weight=1.;
  for (int i=1;i<=int(radius);i++) {
    float u=float(i)/max(.001,stdDev);
    float g=exp(-.5*u*u);
    for (int signI=-1;signI<=1;signI+=2) {
      ivec2 q=clamp(p+ivec2(direction)*(signI*i),ivec2(0),ivec2(resolution)-1);
      if (abs(distanceAt(q)-z)>depthCutoff) continue;
      vec3 dn=n-texelFetch(tNormal,q,0).rgb;
      float w=g*max(0.,1.-4.*dot(dn,dn));
      total+=w*texelFetch(tDiffuse,q,0).r;
      weight+=w;
    }
  }
  gl_FragColor=vec4(vec3(total/weight),1.);
}
