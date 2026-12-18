constexpr char VS[]=R"glsl(#version 300 es
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in float aM;layout(location=3) in float aA;
uniform mat4 uVP,uM;uniform vec3 uOff;
out vec3 vW;out vec3 vL;flat out vec3 vN;flat out float vMat;out float vA;
void main(){vec4 w=uM*vec4(aP,1.);w.xyz+=uOff;vW=w.xyz;vL=aP;vN=mat3(uM)*aN;vMat=aM;vA=aA;gl_Position=uVP*w;})glsl";
constexpr char FS[]=R"glsl(#version 300 es
precision highp float;
uniform vec3 uSun,uFogA,uFogB;uniform float uNat;
const float BM[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
float bayer(){ivec2 p=ivec2(gl_FragCoord.xy)&3;return(BM[p.x+p.y*4]+.5)/16.;}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
vec3 fogCol(vec3 d){vec2 q=normalize(d.xz+vec2(1e-5,0.));float s=max(dot(q,normalize(uSun.xz)),0.);return mix(uFogA,uFogB,s*s*s);}

in vec3 vW;in vec3 vL;flat in vec3 vN;flat in float vMat;in float vA;
uniform vec3 uPal[116];uniform vec3 uCam,uWarm,uRim;uniform float uT,uCk;uniform int uMode;uniform sampler2D uTex;uniform vec2 uFog;
out vec4 o;
vec3 ramp(int m,float v,float b){float t=clamp(v,0.,.999)*4.;float f=floor(t);float fr=t-f;if(fr>.7&&(fr-.7)/.3>b)f+=1.;return uPal[m*4+int(min(f,3.))];}
void main(){
 float b=bayer();int m=int(vMat+.5);vec3 V=uCam-vW;float dist=length(V);V/=dist;
 vec3 P=uMode==4?vW:vL;vec3 c;float id=0.;float fk=1.;
 if(m>=19&&m!=25){
  float tone=uMode==2?vN.x:vA;float al=uMode==2?vA:1.;int mm=m;
  if(m==19){mm=20;vec2 q=vec2(P.x-uT*16.,P.z);float hh=hash(floor(q/vec2(26.,10.)));tone=hh>.55?.3+.2*sin(uT*2.+hh*40.):.62+.3*hh;}
  if(al<b)discard;
  c=uPal[mm*4+int(clamp(tone*4.,0.,3.))];fk=.45;
 }else if(m==25){
  vec2 u=P.xz/6144.;vec4 t=texture(uTex,u);float nr=smoothstep(2600.,200.,dist);
  float w=sin(6.2832*(u.y*128.+.3*sin(6.2832*u.x*32.+uT*.5))+uT*1.2);float w2=sin(6.2832*(u.x*96.+u.y*64.)-uT*.9);
  float v=.34+.1*w*nr+.06*w2*nr+.42*pow(1.-max(V.y,0.),4.);
  if(t.g<.5)v*=.55;
  c=ramp(25,v,b);
  vec3 R=reflect(-V,vec3(0.,1.,0.));R.xz+=.05*vec2(w,w2)*nr;float sg=max(dot(normalize(R),uSun),0.);
  if(pow(sg,90.)>b*.9+.05&&t.g>.5)c=uWarm;
  float foam=smoothstep(.40,.5,t.r);
  if(foam*(.6+.4*sin(uT*1.5+u.x*900.+u.y*700.))>b+.25)c=uPal[11];
  if(t.b*1.2>b+.2)c=c*vec3(1.2,.8,.6)+vec3(.3,.1,0.);
 }else{
  vec3 n=normalize(vN);if(dot(n,V)<0.)n=-n;int mm=m;
  if(m==16){vec3 q=floor(P/uCk+.001);mm=mod(q.x+q.y+q.z,2.)>.5?2:3;}
  else if(m==17){mm=mod(floor((P.x+P.y+P.z)/uCk),2.)>.5?1:3;}
  else if(m==18){vec2 q=vec2(P.x-1500.,P.z-1500.);mm=11;float ax=abs(q.x),az=abs(q.y);
   if(ax<1.2&&mod(q.y,50.)<25.&&az<520.)mm=2;
   if(abs(ax-27.)<1.&&az<590.)mm=2;
   if(az>535.&&az<575.&&mod(q.x+30.,7.)<3.5&&ax<26.)mm=2;
   if(az>590.)mm=mod(floor((q.x+q.y)/6.),2.)>.5?1:3;}
  if(uMode==3&&uNat>.5){if(m==16)mm=mm==2?27:28;else if(m==17)mm=mm==1?28:3;else if(m==0)mm=27;else if(m==1||m==15)mm=28;}
  float ndl=dot(n,uSun);float v=ndl*.5+.5;float sh=1.,heat=0.;
  if(uMode<2){vec4 t=texture(uTex,P.xz/6144.);heat=t.b;if(uMode==0)sh=step(.5,t.g);}
  v*=mix(.52,1.,sh);
  if(m==12){if(uMode==3&&b<.38)discard;v=clamp(v+.25*step(.8,fract((P.z+P.y)*1.3)),0.,1.);}
  c=ramp(mm,v,b);
  heat*=.85+.15*sin(uT*3.+P.x*.05);
  if(heat>b*.8+.12)c=c*vec3(1.2,.82,.62)+vec3(.24,.08,0.);
  if(uMode==3){id=1.;float rim=1.-max(dot(n,V),0.);if(rim>.82&&ndl>-.5)c=mix(c,uRim,.55);}
 }
 float f=smoothstep(uFog.x,uFog.y,dist)*fk;f=floor(f*6.+b)/6.;
 c=mix(c,fogCol(-V),clamp(f,0.,1.));
 o=vec4(c,id);
})glsl";
constexpr char VQ[]=R"glsl(#version 300 es
layout(location=0) in vec2 aP;out vec2 vUv;void main(){vUv=aP;gl_Position=vec4(aP,0.,1.);})glsl";
constexpr char FSKY[]=R"glsl(#version 300 es
precision highp float;
uniform vec3 uSun,uFogA,uFogB;uniform float uNat;
const float BM[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
float bayer(){ivec2 p=ivec2(gl_FragCoord.xy)&3;return(BM[p.x+p.y*4]+.5)/16.;}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
vec3 fogCol(vec3 d){vec2 q=normalize(d.xz+vec2(1e-5,0.));float s=max(dot(q,normalize(uSun.xz)),0.);return mix(uFogA,uFogB,s*s*s);}

in vec2 vUv;uniform vec3 uR,uU,uF,uMoon,uSkyMid,uSkyTop,uHalo,uClA,uClB;uniform vec2 uTan;uniform float uT;out vec4 o;
float vnz(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
 vec3 d=normalize(uF+uR*vUv.x*uTan.x+uU*vUv.y*uTan.y);float b=bayer();vec3 hz=fogCol(d);
 if(d.y<0.){o=vec4(hz,0.);return;}
 float t=pow(d.y,.55);float q=floor(t*7.+b)/7.;
 vec3 c=mix(hz,uSkyMid,smoothstep(0.,.55,q));c=mix(c,uSkyTop,smoothstep(.5,1.,q));
 float sd=dot(d,uSun);float az=atan(d.x,d.z);
 // acid-green haze band on the cold side of the sky
 float au=smoothstep(.1,.3,d.y)*smoothstep(.7,.36,d.y)*smoothstep(.25,.75,vnz(vec2(az*2.2+7.,d.y*5.)))*smoothstep(.5,-.6,sd);
 if(uNat<.5&&au>b+.12)c=mix(c,vec3(.2,.78,.36),.3);
 if(uNat<.5&&d.y>.3&&hash(floor(d.xz/d.y*70.))>.9975)c=vec3(.95,.92,.8);
 // low sun
 if(sd>.9993)c=vec3(1.,.98,.86);else if(sd>.9975)c=vec3(1.,.84,.46);else{float hl=smoothstep(.9,.9975,sd);if(hl*hl>b)c=mix(c,uHalo,.62);}
 // cracked moon with a bite out of it and a broken ring of debris
 float md=dot(d,uMoon);
 if(uNat<.5&&md>.9){vec3 mr=normalize(cross(vec3(0.,1.,0.),uMoon)),mu=cross(uMoon,mr);vec2 p=vec2(dot(d,mr),dot(d,mu))/.156;float rr=length(p);
  bool bite=length(p-vec2(.72,.5))<.44;
  if(rr<1.&&!bite){vec3 nn=vec3(p,sqrt(1.-rr*rr));float lv=dot(nn,normalize(vec3(-.8,.3,.5)))*.5+.5;float tone=floor(lv*4.+(b-.5)*.6);
   c=tone<1.?vec3(.2,.2,.36):tone<2.?vec3(.42,.42,.56):tone<3.?vec3(.7,.68,.7):vec3(.92,.9,.82);
   if(abs(p.y-.28*sin(p.x*4.+1.))<.035||abs(p.x+.25-.5*p.y*p.y)<.03||abs(p.y+.4+.6*p.x)<.025)c=vec3(.1,.09,.2);
   if(hash(floor(p*9.))>.86)c*=.8;}
  else if(bite&&rr<1.3){vec2 g=floor(p*14.);if(hash(g)>.86&&length(p-vec2(.72,.5))<.5)c=vec3(.6,.58,.62);}
  vec2 e=vec2(p.x*.9+p.y*.42,(p.y*.9-p.x*.42)*3.4);float er=length(e);
  if(er>1.45&&er<1.75&&(rr>1.02||e.y<0.)){float sg=floor(atan(e.y,e.x)*9.);if(hash(vec2(sg,3.))>.36&&fract(er*9.+sg*.37)>.3)c=mix(vec3(.8,.62,.4),vec3(.4,.4,.56),hash(vec2(sg,7.)));}
 }
 // distant cloud bars near the horizon
 float cl=vnz(vec2(az*5.+uT*.004,d.y*46.))*.6+vnz(vec2(az*13.,d.y*90.))*.4;
 if(d.y<.2&&cl>.6+d.y*1.4+(b-.5)*.06)c=mix(uClA,uClB,smoothstep(-.2,.9,sd)+step(cl,.68)*-.25);
 o=vec4(c,0.);
})glsl";
constexpr char FPOST[]=R"glsl(#version 300 es
precision highp float;uniform sampler2D uS;uniform float uFlash;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 c=texelFetch(uS,p,0);vec3 col=floor(c.rgb*20.+.5)/20.;
 if(c.a<.5){ivec2 mx=textureSize(uS,0)-1;float a=texelFetch(uS,clamp(p+ivec2(1,0),ivec2(0),mx),0).a+texelFetch(uS,clamp(p-ivec2(1,0),ivec2(0),mx),0).a+texelFetch(uS,clamp(p+ivec2(0,1),ivec2(0),mx),0).a+texelFetch(uS,clamp(p-ivec2(0,1),ivec2(0),mx),0).a;if(a>.5)col=vec3(.06,.04,.1);}
 o=vec4(col+uFlash*vec3(1.,.8,.5),1.);})glsl";
