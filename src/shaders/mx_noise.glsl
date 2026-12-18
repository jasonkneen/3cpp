// MaterialX noise, following the reference implementation's hashing so that
// procedural materials match other MaterialX renderers value for value.
uint mx_rotl32(uint x,int k){return (x<<k)|(x>>(32-k));}
uvec3 mx_bjmix(uint a,uint b,uint c){
 a-=c;a^=mx_rotl32(c,4);c+=b;
 b-=a;b^=mx_rotl32(a,6);a+=c;
 c-=b;c^=mx_rotl32(b,8);b+=a;
 a-=c;a^=mx_rotl32(c,16);c+=b;
 b-=a;b^=mx_rotl32(a,19);a+=c;
 c-=b;c^=mx_rotl32(b,4);b+=a;
 return uvec3(a,b,c);
}
uint mx_bjfinal(uint a,uint b,uint c){
 c^=b;c-=mx_rotl32(b,14);
 a^=c;a-=mx_rotl32(c,11);
 b^=a;b-=mx_rotl32(a,25);
 c^=b;c-=mx_rotl32(b,16);
 a^=c;a-=mx_rotl32(c,4);
 b^=a;b-=mx_rotl32(a,14);
 c^=b;c-=mx_rotl32(b,24);
 return c;
}
float mx_bits_to_01(uint bits){return float(bits)/float(0xffffffffu);}
float mx_fade(float t){return t*t*t*(t*(t*6.-15.)+10.);}
float mx_floorfrac(float x,out int i){i=int(floor(x));return x-float(i);}
uint mx_hash_int(int x,int y,int z){
 uint a=0xdeadbeefu+(3u<<2u)+13u,b=a,c=a;
 a+=uint(x);b+=uint(y);c+=uint(z);
 return mx_bjfinal(a,b,c);
}
uvec3 mx_hash_vec3(int x,int y,int z){
 uint h=mx_hash_int(x,y,z);
 return uvec3(h&0xFFu,(h>>8)&0xFFu,(h>>16)&0xFFu);
}
float mx_gradient_float(uint hash,float x,float y,float z){
 uint h=hash&15u;
 float u=h<8u?x:y;
 float v=h<4u?y:((h==12u||h==14u)?x:z);
 return ((h&1u)!=0u?-u:u)+((h&2u)!=0u?-v:v);
}
vec3 mx_gradient_vec3(uvec3 hash,float x,float y,float z){
 return vec3(mx_gradient_float(hash.x,x,y,z),mx_gradient_float(hash.y,x,y,z),mx_gradient_float(hash.z,x,y,z));
}
float mx_trilerp(float v0,float v1,float v2,float v3,float v4,float v5,float v6,float v7,float s,float t,float r){
 float s1=1.-s,t1=1.-t,r1=1.-r;
 return r1*(t1*(v0*s1+v1*s)+t*(v2*s1+v3*s))+r*(t1*(v4*s1+v5*s)+t*(v6*s1+v7*s));
}
vec3 mx_trilerp(vec3 v0,vec3 v1,vec3 v2,vec3 v3,vec3 v4,vec3 v5,vec3 v6,vec3 v7,float s,float t,float r){
 float s1=1.-s,t1=1.-t,r1=1.-r;
 return r1*(t1*(v0*s1+v1*s)+t*(v2*s1+v3*s))+r*(t1*(v4*s1+v5*s)+t*(v6*s1+v7*s));
}
float mx_perlin_noise_float(vec3 p){
 int X,Y,Z;
 float fx=mx_floorfrac(p.x,X),fy=mx_floorfrac(p.y,Y),fz=mx_floorfrac(p.z,Z);
 float u=mx_fade(fx),v=mx_fade(fy),w=mx_fade(fz);
 return .9820*mx_trilerp(
  mx_gradient_float(mx_hash_int(X,Y,Z),fx,fy,fz),
  mx_gradient_float(mx_hash_int(X+1,Y,Z),fx-1.,fy,fz),
  mx_gradient_float(mx_hash_int(X,Y+1,Z),fx,fy-1.,fz),
  mx_gradient_float(mx_hash_int(X+1,Y+1,Z),fx-1.,fy-1.,fz),
  mx_gradient_float(mx_hash_int(X,Y,Z+1),fx,fy,fz-1.),
  mx_gradient_float(mx_hash_int(X+1,Y,Z+1),fx-1.,fy,fz-1.),
  mx_gradient_float(mx_hash_int(X,Y+1,Z+1),fx,fy-1.,fz-1.),
  mx_gradient_float(mx_hash_int(X+1,Y+1,Z+1),fx-1.,fy-1.,fz-1.),u,v,w);
}
vec3 mx_perlin_noise_vec3(vec3 p){
 int X,Y,Z;
 float fx=mx_floorfrac(p.x,X),fy=mx_floorfrac(p.y,Y),fz=mx_floorfrac(p.z,Z);
 float u=mx_fade(fx),v=mx_fade(fy),w=mx_fade(fz);
 return .9820*mx_trilerp(
  mx_gradient_vec3(mx_hash_vec3(X,Y,Z),fx,fy,fz),
  mx_gradient_vec3(mx_hash_vec3(X+1,Y,Z),fx-1.,fy,fz),
  mx_gradient_vec3(mx_hash_vec3(X,Y+1,Z),fx,fy-1.,fz),
  mx_gradient_vec3(mx_hash_vec3(X+1,Y+1,Z),fx-1.,fy-1.,fz),
  mx_gradient_vec3(mx_hash_vec3(X,Y,Z+1),fx,fy,fz-1.),
  mx_gradient_vec3(mx_hash_vec3(X+1,Y,Z+1),fx-1.,fy,fz-1.),
  mx_gradient_vec3(mx_hash_vec3(X,Y+1,Z+1),fx,fy-1.,fz-1.),
  mx_gradient_vec3(mx_hash_vec3(X+1,Y+1,Z+1),fx-1.,fy-1.,fz-1.),u,v,w);
}
float mx_cell_noise_float(vec3 p){
 return mx_bits_to_01(mx_hash_int(int(floor(p.x)),int(floor(p.y)),int(floor(p.z))));
}
vec3 mx_cell_noise_vec3(vec3 p){
 uint a=0xdeadbeefu+(4u<<2u)+13u,b=a,c=a;
 a+=uint(int(floor(p.x)));b+=uint(int(floor(p.y)));c+=uint(int(floor(p.z)));
 uvec3 m=mx_bjmix(a,b,c);
 return vec3(mx_bits_to_01(mx_bjfinal(m.x,m.y,m.z)),mx_bits_to_01(mx_bjfinal(m.x+1u,m.y,m.z)),mx_bits_to_01(mx_bjfinal(m.x+2u,m.y,m.z)));
}
float mx_fractal_noise_float(vec3 p,int octaves,float lacunarity,float diminish){
 float result=0.,amplitude=1.;
 for(int i=0;i<octaves;i++){
  result+=amplitude*mx_perlin_noise_float(p);
  amplitude*=diminish;
  p*=lacunarity;
 }
 return result;
}
float mx_worley_distance(vec3 p,int x,int y,int z,int xoff,int yoff,int zoff,float jitter,int metric){
 vec3 off=mx_cell_noise_vec3(vec3(float(x+xoff),float(y+yoff),float(z+zoff)));
 off=(off-.5)*jitter+.5;
 vec3 diff=vec3(float(x),float(y),float(z))+off-p;
 if(metric==2)return abs(diff.x)+abs(diff.y)+abs(diff.z);
 if(metric==3)return max(abs(diff.x),max(abs(diff.y),abs(diff.z)));
 return dot(diff,diff);
}
vec2 mx_worley_noise_vec2(vec3 p,float jitter,int metric){
 int X,Y,Z;
 vec3 local=vec3(mx_floorfrac(p.x,X),mx_floorfrac(p.y,Y),mx_floorfrac(p.z,Z));
 vec2 sqdist=vec2(1.e6);
 for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){
  float dist=mx_worley_distance(local,x,y,z,X,Y,Z,jitter,metric);
  if(dist<sqdist.x){sqdist.y=sqdist.x;sqdist.x=dist;}
  else if(dist<sqdist.y)sqdist.y=dist;
 }
 if(metric==0)sqdist=sqrt(sqdist);
 return sqdist;
}
