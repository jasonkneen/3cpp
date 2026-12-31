varying vec2 vUv;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tNoise;
uniform mat4 cameraProjectionMatrix;
uniform mat4 cameraInverseProjectionMatrix;
uniform vec2 resolution;
uniform vec2 clipDepth;
uniform float kernelRadius;
uniform float cameraNear;
uniform float cameraFar;
uniform float minDistance;
uniform float maxDistance;
uniform float bias;
uniform float scale;
uniform float intensity;
uniform float minResolution;

// Estimate the plane-distance uncertainty of one depth step. Perspective
// division amplifies small hardware-depth errors near the horizon. Project
// the derivative onto the surface normal so grazing angles retain detail.
vec3 surfacePoint(vec2 uv, float z, vec3 N, out float uncertainty) {
  vec4 p=cameraInverseProjectionMatrix*vec4(uv*2.-1.,z*clipDepth.x+clipDepth.y,1.);
  vec3 point=p.xyz/p.w;
  vec4 stepZ=cameraInverseProjectionMatrix[2]*(clipDepth.x/16777216.);
  uncertainty=abs(dot(N,stepZ.xyz-point*stepZ.w)/p.w);
  return point;
}

void main() {
  ivec2 pixel=ivec2(vUv*resolution);
  float z=texelFetch(tDepth,pixel,0).r;
  if (z>=1. || kernelRadius<=0.) {
    gl_FragColor=vec4(1.);
    return;
  }
  vec3 N=normalize(texelFetch(tNormal,pixel,0).rgb*2.-1.);
  float centerError;
  vec3 center=surfacePoint((vec2(pixel)+.5)/resolution,z,N,centerError);
  vec3 tangent=normalize(cross(abs(N.z)<.95 ? vec3(0.,0.,1.) : vec3(0.,1.,0.),N));
  mat3 basis=mat3(tangent,cross(N,tangent),N);
  float spin=texelFetch(tNoise,pixel%ivec2(4),0).r*6.28318530718;
  float range=max(cameraFar-cameraNear,.00001);
  float sum=0.;
  for (int i=0;i<SAMPLE_COUNT;i++) {
    float s=(float(i)+.5)/float(SAMPLE_COUNT);
    float angle=spin+float(i)*2.39996323;
    vec2 ray=vec2(cos(angle),sin(angle));
    #if SCREEN_RADIUS
      vec2 uv=vUv+ray*(s*kernelRadius)/resolution;
    #else
      float h=.1+.9*fract(float(i)*.754877666+.5);
      vec3 offset=basis*vec3(ray*sqrt(max(0.,1.-h*h)),h);
      vec3 expected=center+offset*(kernelRadius*(.06+.94*s*s));
      vec4 clip=cameraProjectionMatrix*vec4(expected,1.);
      if (clip.w<=0.) continue;
      vec2 uv=clip.xy*(.5/clip.w)+.5;
    #endif
    if (any(lessThan(uv,vec2(0.))) || any(greaterThanEqual(uv,vec2(1.)))) continue;
    ivec2 tap=ivec2(uv*resolution);
    float d=texelFetch(tDepth,tap,0).r;
    if (d>=1.) continue;

    // Reproject the exact texel that supplied d. Using the fractional
    // sample coordinate with nearest depth creates stripes on tilted planes.
    float hitError;
    vec3 hit=surfacePoint((vec2(tap)+.5)/resolution,d,N,hitError);
    vec3 delta=hit-center;
    float dist=length(delta);
    // Account for quantization of both normal and depth on distant ground.
    float plane=dot(delta,N)-max(.008*dist,centerError+hitError);
    if (plane<=0. || dist<.00001) continue;
    #if SCREEN_RADIUS
      float facing=max(0.,(plane-minResolution*range)/dist-bias*.1);
      float falloff=dist*max(.001,scale);
      sum+=facing/(1.+falloff*falloff);
    #else
      float separation=(hit.z-expected.z)/range;
      if (separation>minDistance && separation<maxDistance)
        sum+=1.-smoothstep(.5,1.,dist/kernelRadius);
    #endif
  }
  float visibility=clamp(1.-intensity*sum/float(SAMPLE_COUNT),0.,1.);
  gl_FragColor=vec4(vec3(visibility),1.);
}
