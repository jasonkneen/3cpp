// The same depth atlas and PCF kernel serve all backends. Generate named
// matrices instead of dynamically indexing an array of texture bindings.
export function cascadeShader(count) {
  const columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns);
  let declarations = "", body = "";
  for (let i = 0; i < count; ++i) {
    declarations += "uniform mat4 cascadeMatrix" + i + ";\nuniform vec4 cascadeRange" + i + ";\n";
    const sample = (j) => "cascadeTap(pos,N,cascadeMatrix" + j + ",cascadeRange" + j +
      ",vec2(" + j % columns + "., " + Math.floor(j / columns) + ".))";
    body += `
  if(-pos.z<=cascadeRange${i}.x){
    float lit=${sample(i)};
    float edge=cascadeRange${i}.x+pos.z, width=cascadeRange${i}.y;
    if(edge<width)lit=mix(${i + 1 < count ? sample(i + 1) : "1."},lit,smoothstep(0.,width,edge));
    return mix(1.,lit,sunParams.x);
  }`;
  }
  return `uniform highp sampler2D sunDepth;
uniform vec4 sunParams;
${declarations}
float cascadeTap(vec3 pos,vec3 N,mat4 shadowTransform,vec4 params,vec2 tile){
  vec3 offset=(dot(N,direction.xyz)<0.?-N:N)*params.w;
  vec3 p=(shadowTransform*vec4(pos+offset,1.)).xyz*.5+.5;
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  vec2 grid=vec2(${columns}.,${rows}.);
  vec2 pixel=grid/vec2(textureSize(sunDepth,0));
  float s=0.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 coord=clamp(p.xy+vec2(i,j)*pixel*sunParams.w,pixel*.5,vec2(1.)-pixel*.5);
    s+=step(p.z+params.z,texture(sunDepth,(tile+coord)/grid).r);
  }
  return s/9.;
}
float shadowVisibility(vec3 pos,vec3 N){
  if(sunParams.x<=0.)return 1.;
  ${body}
  return 1.;
}
void main(){`;
}
