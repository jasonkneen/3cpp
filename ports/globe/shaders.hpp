#pragma once
#include <string>
#include "art.h"
namespace shader {
#ifdef __EMSCRIPTEN__
constexpr auto version = "#version 300 es\nprecision highp float;\nprecision "
                         "highp int;\nprecision highp sampler3D;\n";
#else
constexpr auto version = "#version 410 core\n";
#endif
constexpr auto screen = R"(
out vec2 tex;
void main(){
 tex=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
 gl_Position=vec4(tex*2.-1.,0.,1.);
})";
constexpr auto copy = R"(
in vec2 tex;uniform sampler2D sky;
void main(){frag=texture(sky,tex);}
)";
constexpr auto tone = R"(
vec3 tonemap(vec3 x){
 x=max(x*.82,vec3(0.));
 x=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
 return pow(clamp(x,0.,1.),vec3(1./2.2));
}
)";
constexpr auto vertex = R"(
layout(location=0) in vec3 position;
layout(location=1) in vec2 uv;
layout(location=2) in vec3 color;
layout(location=3) in mat4 model;
layout(location=7) in vec3 tint;
uniform mat4 vp;
uniform mat3 globe;
out vec3 base,world,localPoint,spherePoint;
out vec2 tc;
flat out float building,floors;
void main(){
 localPoint=position;tc=uv;base=color*tint;
 vec3 p=(model*vec4(position,1.)).xyz;
 spherePoint=normalize(p);
 world=globe*p;
 building=float(gl_InstanceID);
 floors=max(2.,floor(length(model[1].xyz)/.031));
 gl_Position=vp*vec4(world,1.);
})";
const std::string surface = R"(
in vec3 base,world,localPoint,spherePoint;
in vec2 tc;
flat in float building,floors;
uniform mat3 globe;
uniform mat4 lightVP;
uniform vec3 sun,focusPoint;
uniform float seconds,night,eye;
uniform int kind;
uniform sampler2D shadowMap;
uniform sampler3D grains;
float grain(vec3 p){return texture(grains,p).r;}
float shadows(vec3 n){
 vec3 p=(lightVP*vec4(world+n*.002,1.)).xyz*.5+.5;
 float s=0.;
 for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++)
  s+=step(p.z-.00055,texture(shadowMap,p.xy+vec2(float(x),float(y))/float(textureSize(shadowMap,0).x)).r);
 return s/9.;
}
void main(){
 vec3 n=normalize(cross(dFdx(world),dFdy(world)));
 vec3 v=normalize(vec3(0,0,eye)-world);
 vec3 emission=vec3(0.);
 vec3 albedo=base;
 float waterMask=0.;
 if(kind==-1){
   vec4 diffuseColor=vec4(base,1.);
   float coast=tc.x;
)" + std::string(art::terrain) +
                            R"(
   albedo=diffuseColor.rgb;
   vec3 radial=normalize(globe*spherePoint);
   vec3 wave=sin(direction.zxy*139.+direction.yzx*78.+vec3(1.3,-.8,.7)*seconds+chop*1.7);
   n=normalize(mix(n+globe*vec3(grit,sand,fleck)*.12,radial+.036*globe*wave,sea));
   waterMask=sea;
   emission+=pow(1.-clamp(dot(v,radial),0.,1.),3.)*vec3(.09,.32,.52);
   float focus=distance(spherePoint,focusPoint);
   emission+=vec3(1.,.65,.19)*(.12*(1.-smoothstep(.16,.27,focus))+.85*exp(-200.*abs(focus-.236)));
 }else if(kind==1){
   emission=vec3(2.,1.8,1.36);
 }else if(kind>=2&&kind<=4){
   vec2 cell=tc*(kind==4?vec2(20.,10.):kind==3?vec2(54.,6.):vec2(16.,max(5.,floors*2.4)));
   cell.x+=.5*mod(floor(cell.y),2.);
   vec2 part=fract(cell);
   float variation=fract(sin(dot(floor(cell),vec2(12.42,73.75)))*4293.9);
   float edge=min(part.x,1.-part.x);
   float seam=kind==4?min(edge*1.2,abs(part.y-.19*pow(abs(2.*part.x-1.),2.))):min(edge*1.7,min(part.y,1.-part.y));
   albedo*=(.78+.34*variation)*mix(.37,1.,smoothstep(.018,.13,seam));
 }else if(kind==5||kind==6){
   float wall=step(.4999,max(abs(localPoint.x),abs(localPoint.z)));
   vec2 tile=vec2(localPoint.x+localPoint.z,localPoint.y+.5)*(kind==6?vec2(3.,2.):vec2(4.,floors));
   vec2 aa=clamp(fwidth(tile)*.55,.02,.24);
   vec2 mask=1.-smoothstep(vec2(.32,.26)-aa,vec2(.32,.26)+aa,abs(fract(tile)-.5));
   float glass=mask.x*mask.y*wall;
   float warm=step(.77-night*.42,fract(sin(dot(floor(tile),vec2(39.,17.))+building)*1934.));
   albedo=mix(albedo,mix(vec3(.008,.081,.157),vec3(1.,.63,.19),warm),glass);
   emission+=glass*(1.+night*3.)*mix(vec3(.008,.043,.08),vec3(.64,.28,.036),warm);
 }
 float shade=shadows(n);
 float ao=visibility(world-vec3(0.,0.,eye),n);
 vec3 ambient=mix(vec3(.14,.21,.35),vec3(.52,.55,.66),n.y*.5+.5)*ao;
 vec3 daylight=mix(vec3(1.2,1.04,.84),vec3(1.45,.38,.13),4.*night*(1.-night));
 float direct=max(dot(n,sun),0.)*shade;
 vec3 light=ambient*mix(1.,.22,night)+direct*daylight*(1.-.87*night);
 light+=vec3(.16,.46,.74)*max(dot(n,normalize(vec3(3.,2.,-4.))),0.);
 float spec=pow(max(0.,dot(n,normalize(sun+v))),86.)*shade*waterMask;
 frag=vec4(albedo*light+emission+vec3(.35,.55,.72)*spec,1.);
}
)";
constexpr auto clouds = R"(
layout(location=0) in vec3 position;
layout(location=3) in mat4 model;
uniform mat4 vp;
uniform mat3 globe;
uniform float wind;
out vec2 uvw;
out float seed;
void main(){
 seed=3.71*float(gl_InstanceID);
 vec3 anchor=model[3].xyz;
 float a=wind*(.0034+.0009*sin(seed+anchor.y));
 anchor.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*anchor.xz;
 vec3 center=globe*anchor;
 uvw=position.xy;
 float b=.14*sin(seed);
 vec2 v=position.xy*model[0].x*vec2(1.,.62+.12*sin(seed*2.));
 center.xy+=mat2(cos(b),sin(b),-sin(b),cos(b))*v;
 gl_Position=vp*vec4(center,1.);
}
)";
} // namespace shader
