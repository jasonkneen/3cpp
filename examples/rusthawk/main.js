import createEngine from '../../dist/rusthawk-engine.mjs'
const native=await createEngine(globalThis.rusthawkModule?{
 instantiateWasm(imports,ready){
  const mod=globalThis.rusthawkModule,instance=new WebAssembly.Instance(mod,imports)
  ready(instance,mod)
  return instance.exports
 }
}:{})
'use strict';
/* ============================================================
   RUSTHAWK  -  INTERCEPTOR PILOT // CAPE FURNACE
   Single-file low-res pixel 3D flight game. Raw WebGL 2, Canvas 2D, Web Audio.
   ============================================================ */
const L=6144,CS=48,STEP=1/120,RAD=5;
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const glc=document.getElementById('gl'),hud=document.getElementById('hud'),X=hud.getContext('2d');
const errs=[];addEventListener('error',e=>errs.push(String(e.message)));

/* ---------- palette: 27 materials x 4 tones (shadow, mid, light, highlight) ---------- */
const PALSRC=[
[58,28,48,122,38,32,176,58,36,226,110,60],      //0 rust red armour
[84,58,40,168,120,32,222,172,44,250,226,120],   //1 chipped yellow
[86,84,110,168,160,150,224,214,190,250,246,228],//2 ivory
[18,18,30,34,34,50,58,60,80,96,102,124],        //3 black steel
[38,44,70,78,88,112,128,138,152,190,196,196],   //4 steel
[30,50,62,62,88,52,104,124,56,158,160,84],      //5 grass
[50,48,62,112,90,56,160,128,68,206,176,104],    //6 scrub ochre
[40,40,62,84,76,84,130,114,104,182,164,140],    //7 rock
[72,66,84,150,128,96,204,180,128,240,222,170],  //8 sand
[22,22,38,48,42,54,78,62,64,120,92,80],         //9 basalt
[52,56,80,104,106,116,150,150,148,196,194,180], //10 concrete
[20,22,36,40,42,56,60,62,76,90,92,104],         //11 asphalt
[20,40,70,40,90,120,110,190,200,230,250,250],   //12 glass
[28,34,64,56,74,110,98,124,150,160,186,196],    //13 bandit blue
[96,104,150,170,170,196,226,220,220,255,250,240],//14 cloud
[44,28,44,96,54,40,146,86,48,198,134,80],       //15 rust brown
[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0], //16 checker 17 hazard 18 runway 19 lava (patterns)
[120,30,20,236,96,24,255,190,60,255,250,220],   //20 fire
[20,80,40,70,200,40,170,255,70,240,255,210],    //21 acid
[30,30,44,60,58,72,96,92,104,140,134,140],      //22 smoke
[255,120,30,255,200,80,255,240,160,255,255,240],//23 tracer
[14,12,22,14,12,22,20,16,26,20,16,26],          //24 decal
[16,32,72,24,60,104,40,100,136,120,180,190],    //25 sea
[90,96,130,150,150,170,200,196,196,240,236,220], //26 dust
[58,28,48,122,38,32,176,58,36,226,110,60],[84,58,40,168,120,32,222,172,44,250,226,120] //27,28 airframe (same as 0,1 in Rust)
];
const PAL=new Float32Array(PALSRC.flat().map(v=>v/255));
/* "Natural" colour mode: the same ramps structure with real-world colours */
const PALNAT=new Float32Array([
[90,24,24,150,36,30,200,52,40,236,100,80],[110,84,20,180,140,30,230,190,50,250,230,130],[120,124,132,180,184,190,226,228,230,252,252,252],[14,14,16,30,30,34,52,54,58,90,92,98],
[50,56,64,92,100,110,140,148,158,196,202,208],[28,62,30,48,96,40,78,134,52,124,170,80],[70,80,40,110,122,56,150,160,76,190,196,110],[58,56,54,98,94,90,140,134,126,188,182,172],
[130,112,80,180,160,116,218,200,150,244,232,190],[28,26,26,52,48,46,80,74,70,116,108,100],[86,88,90,128,130,132,166,168,168,206,206,202],[26,28,30,46,48,52,68,70,74,98,100,104],
[30,60,90,60,120,160,130,200,230,236,250,255],[34,44,28,62,78,44,94,112,62,140,154,96],[150,164,190,200,210,226,236,240,246,255,255,255],[60,38,30,110,70,50,156,104,72,200,150,110],
[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0],
[120,30,20,236,96,24,255,190,60,255,250,220],[70,60,200,130,140,255,200,220,255,255,255,255],[84,84,88,124,124,128,164,164,168,204,204,206],[255,120,30,255,200,80,255,240,160,255,255,240],
[16,16,16,16,16,16,22,22,22,22,22,22],[14,50,96,24,84,140,50,124,180,150,200,226],[150,150,150,190,190,190,220,220,220,245,245,245],
[78,86,98,122,132,144,166,176,186,214,220,226],[52,58,68,84,92,104,118,128,140,160,168,178]].flat().map(v=>v/255));

/* ---------- small maths ---------- */
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],mulS=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const nrm=a=>{const l=Math.hypot(a[0],a[1],a[2]);return l<1e-9?[0,1,0]:[a[0]/l,a[1]/l,a[2]/l]};
const lerp=(a,b,t)=>a+(b-a)*t,clamp=(x,a,b)=>x<a?a:x>b?b:x,mix3=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)];
const wd=d=>d-L*Math.round(d/L),wrapL=x=>((x%L)+L)%L,wa=a=>{a=(a+Math.PI)%(2*Math.PI);if(a<0)a+=2*Math.PI;return a-Math.PI};
const sstep=t=>t*t*(3-2*t);
let seed=20261218;function rnd(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
const rr=(a,b)=>a+(b-a)*rnd();
function persp(fov,asp,n,f){const t=1/Math.tan(fov/2),o=new Float32Array(16);o[0]=t/asp;o[5]=t;o[10]=(f+n)/(n-f);o[11]=-1;o[14]=2*f*n/(n-f);return o}
function viewM(p,f,u){const r=nrm(cross(f,u)),w=cross(r,f);return{m:new Float32Array([r[0],w[0],-f[0],0,r[1],w[1],-f[1],0,r[2],w[2],-f[2],0,-dot(r,p),-dot(w,p),dot(f,p),1]),r,u:w}}
function mul4(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o}
function basis(yaw,pitch,roll){const cp=Math.cos(pitch),f=[Math.sin(yaw)*cp,Math.sin(pitch),-Math.cos(yaw)*cp],r0=[Math.cos(yaw),0,Math.sin(yaw)],u0=cross(r0,f),c=Math.cos(roll),s=Math.sin(roll);
  return{f,r:[r0[0]*c-u0[0]*s,r0[1]*c-u0[1]*s,r0[2]*c-u0[2]*s],u:[u0[0]*c+r0[0]*s,u0[1]*c+r0[1]*s,u0[2]*c+r0[2]*s]}}
function modelM(b,p,s){s=s||1;return new Float32Array([b.r[0]*s,b.r[1]*s,b.r[2]*s,0,b.u[0]*s,b.u[1]*s,b.u[2]*s,0,-b.f[0]*s,-b.f[1]*s,-b.f[2]*s,0,p[0],p[1],p[2],1])}
const IDENT=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);

/* ============================================================
   WORLD GENERATION (runs inside a Blob-URL Web Worker; must be self-contained)
   ============================================================ */
function genWorld(post){
  const L=6144,N=128,CS=L/N,T=512,TS=L/T;
  const wd=d=>d-L*Math.round(d/L);
  const ss=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
  function hsh(i,j,s){let h=(Math.imul(i,374761393)+Math.imul(j,668265263)+Math.imul(s,1442695041))|0;h=Math.imul(h^(h>>>13),1274126177);return((h^(h>>>16))>>>0)/4294967296}
  function vn(x,z,P,s){const fx=x/L*P,fz=z/L*P,i=Math.floor(fx),j=Math.floor(fz),u=fx-i,v=fz-j,su=u*u*(3-2*u),sv=v*v*(3-2*v),m=a=>((a%P)+P)%P;
    const a=hsh(m(i),m(j),s),b=hsh(m(i+1),m(j),s),c=hsh(m(i),m(j+1),s),d=hsh(m(i+1),m(j+1),s);return a+(b-a)*su+(c-a)*sv+(a-b-c+d)*su*sv}
  const fbm=(x,z)=>vn(x,z,8,1)*.5+vn(x,z,16,2)*.25+vn(x,z,32,3)*.15+vn(x,z,64,4)*.1;
  const canyonZ=dx=>190*Math.sin(dx*Math.PI/1200),lavaZ=dx=>70*Math.sin(dx/170);
  function height(x,z){
    const n=fbm(x,z),n2=vn(x,z,16,7),sea=-30+n*12;let M=0,e=0,cany=0;
    let dx=wd(x-1500),dz=wd(z-1500),r=Math.hypot(dx/1350,dz/1500),m=ss(1,.3,r);
    if(m>0){let ee=m*(20+n2*150*m*m);const fl=ss(420,260,Math.abs(dx))*ss(900,700,Math.abs(dz));ee=ee+(30-ee)*fl;e+=ee;if(m>M)M=m}
    dx=wd(x-4500);dz=wd(z-1250);r=Math.hypot(dx/1400,dz/900);m=ss(1,.35,r);
    if(m>0){const f=Math.abs(dz-canyonZ(dx)),c=ss(75,175,f);e+=m*(50+230*m*(.55+.9*n2))*c;cany=(1-c)*ss(0,.2,m);if(m>M)M=m}
    dx=wd(x-4350);dz=wd(z-4100);const rv=Math.hypot(dx,dz)/1150;
    if(rv<1){m=ss(1,.25,rv);let ee=640*Math.pow(1-rv,1.5)+m*(16+n2*50);const rc=.13;
      if(rv<rc)ee=Math.min(ee,430+85*(rv/rc)*(rv/rc));
      if(dx>0&&dx<1020){const f=Math.abs(dz-lavaZ(dx)),ch=ss(70,22,f)*ss(1020,940,dx);if(rv<rc*1.7)ee=ee+(Math.min(ee,436)-ee)*ch;else ee-=12*ch}
      e+=ee;if(m>M)M=m}
    dx=wd(x-1500);dz=wd(z-4350);r=Math.hypot(dx/640,dz/540);m=ss(1,.6,r);
    if(m>0){e+=m*12;if(m>M)M=m}
    let h=sea*(1-M)+e;if(cany>0)h=h+(-8-h)*cany;return h}
  function isLava(x,z){const dx=wd(x-4350),dz=wd(z-4100),rv=Math.hypot(dx,dz)/1150;return rv<.1||(dx>0&&dx<1000&&Math.abs(dz-lavaZ(dx))<24)}
  const H=new Float32Array(N*N);for(let j=0;j<N;j++)for(let i=0;i<N;i++)H[j*N+i]=height(i*CS,j*CS);
  const hG=(x,z)=>{let fx=((x%L)+L)%L/CS,fz=((z%L)+L)%L/CS,i=fx|0,j=fz|0;const u=fx-i,v=fz-j;i&=127;j&=127;const i1=(i+1)&127,j1=(j+1)&127,a=H[j*N+i],b=H[j*N+i1],c=H[j1*N+i1],d=H[j1*N+i];return u>=v?a+(b-a)*u+(c-b)*v:a+(c-d)*u+(d-a)*v};
  /* ---- structures ---- */
  const boxes=[],beams=[],SV=[];
  const sb=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],cr=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],nm=a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l]};
  function quad(a,b,c,d,m){const n=nm(cr(sb(b,a),sb(d,a)));for(const p of[a,b,c,a,c,d])SV.push(p[0],p[1],p[2],n[0],n[1],n[2],m,1)}
  function box(x0,y0,z0,x1,y1,z1,m,col){if(col!==false)boxes.push(x0,y0,z0,x1,y1,z1);
    quad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],m);quad([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],m);quad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],m);
    quad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],m);quad([x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],m)}
  function beam(a,b,r,m,col){if(col!==false)beams.push(a[0],a[1],a[2],b[0],b[1],b[2],r);const d=nm(sb(b,a)),up=Math.abs(d[1])>.9?[1,0,0]:[0,1,0],s=nm(cr(d,up)),t=cr(d,s);
    const c=(p,i,j)=>[p[0]+(s[0]*i+t[0]*j)*r,p[1]+(s[1]*i+t[1]*j)*r,p[2]+(s[2]*i+t[2]*j)*r];
    const K=[[-1,-1],[1,-1],[1,1],[-1,1]];for(let i=0;i<4;i++){const p=K[i],q=K[(i+1)%4];quad(c(a,p[0],p[1]),c(a,q[0],q[1]),c(b,q[0],q[1]),c(b,p[0],p[1]),m)}}
  function mast(x,z,y0,h,w){const lv=6;for(let k=0;k<lv;k++){const t0=k/lv,t1=(k+1)/lv,w0=w*(1-.75*t0),w1=w*(1-.75*t1),ya=y0+h*t0,yb=y0+h*t1,m=k%2?2:0,C=[[-1,-1],[1,-1],[1,1],[-1,1]];
      for(let i=0;i<4;i++){const p=C[i],q=C[(i+1)%4];beam([x+p[0]*w0,ya,z+p[1]*w0],[x+p[0]*w1,yb,z+p[1]*w1],.9,m);beam([x+p[0]*w1,yb,z+p[1]*w1],[x+q[0]*w1,yb,z+q[1]*w1],.7,m);beam([x+p[0]*w0,ya,z+p[1]*w0],[x+q[0]*w1,yb,z+q[1]*w1],.6,m)}}
    box(x-1.6,y0+h,z-1.6,x+1.6,y0+h+5,z+1.6,20)}
  const flares=[],balloons=[];
  // airbase (flat ground at 30)
  let gy=30;
  box(1470,gy-1,900,1530,gy+.5,2100,18,false);
  for(let i=0;i<3;i++){const z0=1260+i*130;box(1640,gy-2,z0,1722,gy+24,z0+86,15);box(1636,gy+24,z0-3,1726,gy+27,z0+89,1,false);box(1637,gy,z0+12,1640,gy+18,z0+74,3,false);box(1636,gy+19,z0-3,1640,gy+22,z0+89,17,false)}
  box(1596,gy-2,1700,1610,gy+40,1714,10);box(1590,gy+40,1694,1616,gy+49,1720,12);box(1588,gy+49,1692,1618,gy+52,1722,3);box(1595,gy+29,1699,1611,gy+36,1715,16,false);
  for(let i=0;i<4;i++){const x0=1300+(i%2)*74,z0=1290+(i>>1)*120;box(x0,gy-2,z0,x0+54,gy+11,z0+84,i%2?2:10);box(x0-1,gy+11,z0-1,x0+55,gy+13,z0+85,0,false)}
  for(let i=0;i<3;i++){box(1310+i*46,gy-2,1640,1344+i*46,gy+18,1674,i==1?1:2);box(1309+i*46,gy+7,1639,1345+i*46,gy+10,1675,17,false)}
  mast(1380,1800,gy,120,11);mast(1650,1080,gy,92,9);
  balloons.push([1390,2000,gy+190],[1600,880,gy+230]);
  // refinery island (flat ground at 12)
  gy=12;
  for(let i=0;i<6;i++){const x0=1250+(i%3)*66,z0=4190+(i>>1&1)*78+(i>=3?0:0)+(i>=3?78:0)*0;const zz=4190+Math.floor(i/3)*78;box(x0,gy-2,zz,x0+46,gy+28,zz+46,i%2?15:2);box(x0-1,gy+16,zz-1,x0+47,gy+20,zz+47,17,false)}
  box(1250,gy+4,4238,1460,gy+7,4242,4);box(1452,gy+4,4200,1456,gy+7,4420,4);box(1300,gy+9,4330,1640,gy+12,4334,4);
  for(const f of[[1620,4250,92],[1690,4330,104],[1620,4420,84]]){box(f[0]-3,gy-2,f[1]-3,f[0]+3,gy+f[2],f[1]+3,3);box(f[0]-5,gy+f[2]-8,f[1]-5,f[0]+5,gy+f[2]-5,f[1]+5,17,false);flares.push([f[0],gy+f[2]+4,f[1]])}
  box(1540,gy-2,4160,1572,gy+52,4192,15);box(1536,gy+52,4156,1576,gy+56,4196,1,false);box(1500,gy-2,4380,1530,gy+38,4410,4);box(1499,gy+22,4379,1531,gy+26,4411,16,false);
  for(let i=0;i<8;i++){const x0=1520+(i%4)*58,z0=4490+(i>>2)*62,hh=14+((i*37)%5)*7;box(x0,gy-2,z0,x0+40,gy+hh,z0+44,[10,2,15,10][i%4]);box(x0+6,gy+hh,z0+6,x0+18,gy+hh+5,z0+18,3,false)}
  // harbour crane (lattice) with suspended cargo
  {const cy=gy+72,L4=[[1800,4300],[1840,4300],[1840,4340],[1800,4340]];
    for(let i=0;i<4;i++){const p=L4[i],q=L4[(i+1)%4];beam([p[0],gy-2,p[1]],[p[0],cy,p[1]],1.1,1);beam([p[0],cy,p[1]],[q[0],cy,q[1]],.9,1);beam([p[0],gy+36,p[1]],[q[0],gy+36,q[1]],.7,3);beam([p[0],gy,p[1]],[q[0],gy+36,q[1]],.6,3);beam([p[0],gy+36,p[1]],[q[0],cy,q[1]],.6,3)}
    for(const z of[4308,4332]){beam([1776,cy,z],[1962,cy,z],1,1);beam([1820,cy+30,4320],[1962,cy,z],.5,3);beam([1820,cy+30,4320],[1776,cy,z],.5,3)}
    beam([1820,cy,4320],[1820,cy+30,4320],.9,1);for(let x=1800;x<=1960;x+=32)beam([x,cy,4308],[x+ (x<1950?16:0),cy,4332],.5,3);
    box(1920,gy+30,4309,1940,gy+39,4331,1);box(1919.5,gy+33,4308.5,1940.5,gy+36,4331.5,17,false);
    for(const c of[[1922,4311],[1938,4311],[1922,4329],[1938,4329]])beam([c[0],gy+39,c[1]],[1930,cy,c[1]<4320?4308:4332],.35,3)}
  balloons.push([1380,4500,gy+170],[1720,4180,gy+210]);
  // carrier
  box(3028,-3,2720,3072,13,2980,4);box(3022,13,2715,3078,15,2985,11);box(3022,15,2715,3078,15.4,2722,17,false);box(3022,15,2978,3078,15.4,2985,17,false);box(3049,15,2732,3051,15.4,2968,2,false);
  box(3066,15,2830,3078,37,2870,4);box(3067,37,2838,3077,43,2862,12);box(3065,28,2829,3079,31,2871,16,false);
  beam([3072,43,2850],[3072,64,2850],.6,2);beam([3066,58,2850],[3078,58,2850],.5,2);beam([3072,52,2844],[3072,52,2856],.5,0);
  balloons.push([3130,2760,180]);
  // canyon truss bridges
  for(const dx of[-450,520]){const x=4500+dx,cz=1250+canyonZ(dx),y=132,z0=cz-185,z1=cz+185;
    for(const zz of[z0,z1]){const g=Math.min(hG(x,zz),0);box(x-9,g-2,zz-6,x+9,y+18,zz+6,10);box(x-10,y+18,zz-7,x+10,y+21,zz+7,17,false)}
    for(const xs of[x-6,x+6]){beam([xs,y,z0],[xs,y,z1],1,15);beam([xs,y+14,z0],[xs,y+14,z1],1,15);
      for(let k=0;k<10;k++){const za=z0+k*37,zb=za+37;beam([xs,y,za],[xs,y+14,zb],.6,1);if(k)beam([xs,y,za],[xs,y+14,za],.6,15)}}
    for(let k=0;k<=10;k+=2){const za=z0+k*37;beam([x-6,y+14,za],[x+6,y+14,za],.5,15);beam([x-6,y,za],[x+6,y,za],.5,15)}}
  balloons.push([4500,1250,340],[3650,4450,hG(3650,4450)+180]);
  // fly-through gates: hazard-striped legs, a yellow bar with checker ends
  const gates=[];
  for(const q of[[1500,2250,0,46,66],[3050,3180,0,48,58],[3150,1322,1,58,74],[5500,4132,1,50,64],[2190,4350,1,50,58]]){const x=q[0],z=q[1],ax=q[2],hw=q[3],g0=Math.max(hG(x,z),0),tp=g0+q[4];
    for(const s of[-1,1]){const lx=ax?x:x+s*hw,lz=ax?z+s*hw:z;box(lx-3,Math.min(hG(lx,lz),0)-2,lz-3,lx+3,tp,lz+3,17);box(lx-4,tp,lz-4,lx+4,tp+5,lz+4,16)}
    if(ax)box(x-2.5,tp-7,z-hw,x+2.5,tp,z+hw,1);else box(x-hw,tp-7,z-2.5,x+hw,tp,z+2.5,1);
    gates.push([x,z,ax,hw,g0,tp-7])}
  post({type:'grid',H,boxes:new Float32Array(boxes),beams:new Float32Array(beams),feat:{flares,balloons,gates}},[H.buffer.slice?undefined:undefined].filter(Boolean));
  /* ---- terrain mesh, in strips ---- */
  for(let s=0;s<4;s++){const V=[];
    for(let j=s*32;j<s*32+32;j++)for(let i=0;i<N;i++){
      const i1=(i+1)&127,j1=(j+1)&127,a=H[j*N+i],b=H[j*N+i1],c=H[j1*N+i1],d=H[j1*N+i];
      if(a<-5&&b<-5&&c<-5&&d<-5)continue;
      const x0=i*CS,z0=j*CS,x1=x0+CS,z1=z0+CS;
      const tris=[[[x0,a,z0],[x1,b,z0],[x1,c,z1]],[[x0,a,z0],[x1,c,z1],[x0,d,z1]]];
      for(const t of tris){let n=nm(cr(sb(t[1],t[0]),sb(t[2],t[0])));if(n[1]<0)n=[-n[0],-n[1],-n[2]];
        const cx=x0+CS/2,cz=z0+CS/2,hc=(a+b+c+d)/4;
        const vdx=wd(cx-4350),vdz=wd(cz-4100),rv=Math.hypot(vdx,vdz)/1150,bdx=Math.abs(wd(cx-1500)),bdz=Math.abs(wd(cz-1500)),rf=Math.hypot(wd(cx-1500)/640,wd(cz-4350)/540),rid=Math.hypot(wd(cx-4500)/1400,wd(cz-1250)/900);
        let m;
        if(isLava(cx,cz))m=19;else if(rv<1&&hc>5)m=n[1]<.8?(vn(cx,cz,64,5)>.5?9:7):9;
        else if(n[1]<.74)m=7;else if(hc<6)m=8;
        else if((bdx<300&&bdz<740)||(rf<.72&&hc>8))m=10;
        else if(rid<1)m=hc>190?7:(vn(cx,cz,32,9)>.5?6:5);
        else m=vn(cx,cz,32,9)>.52?5:6;
        for(const p of t)V.push(p[0],p[1],p[2],n[0],n[1],n[2],m,1)}}
    const f=new Float32Array(V);post({type:'terrain',verts:f},[f.buffer])}
  {const f=new Float32Array(SV);post({type:'struct',verts:f},[f.buffer])}
  /* ---- baked texture: R foam height, G long directional shadow, B furnace heat ---- */
  const F=new Float32Array(T*T),O=new Float32Array(T*T);
  for(let j=0;j<T;j++)for(let i=0;i<T;i++){const h=height((i+.5)*TS,(j+.5)*TS);F[j*T+i]=h;O[j*T+i]=Math.max(h,0)}
  for(let k=0;k<boxes.length;k+=6){const i0=Math.floor(boxes[k]/TS),i1=Math.floor(boxes[k+3]/TS),j0=Math.floor(boxes[k+2]/TS),j1=Math.floor(boxes[k+5]/TS);
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const q=(j&511)*T+(i&511);if(boxes[k+4]>O[q])O[q]=boxes[k+4]}}
  const sd=nm([.83,0,.55]),rise=TS*Math.tan(17*Math.PI/180),tex=new Uint8Array(T*T*4);
  for(let j=0;j<T;j++)for(let i=0;i<T;i++){const q=j*T+i,x=(i+.5)*TS,z=(j+.5)*TS,y0=Math.max(F[q],0)+1.5;let lit=255;
    for(let s=2;s<190;s++){const yy=y0+rise*s;if(yy>690)break;const px=Math.floor((x+sd[0]*TS*s)/TS)&511,pz=Math.floor((z+sd[2]*TS*s)/TS)&511;if(O[pz*T+px]>yy){lit=0;break}}
    let heat=0;const dx=wd(x-4350),dz=wd(z-4100),rd=Math.hypot(dx,dz);
    heat=Math.max(heat,ss(330,90,rd));if(dx>-100&&dx<1100){const f=Math.abs(dz-lavaZ(Math.max(0,Math.min(1000,dx))));heat=Math.max(heat,ss(230,24,f)*ss(1120,1000,dx))}
    for(const f of flares)heat=Math.max(heat,.8*ss(230,10,Math.hypot(wd(x-f[0]),wd(z-f[2]))));
    tex[q*4]=Math.max(0,Math.min(255,(F[q]+40)/80*255));tex[q*4+1]=lit;tex[q*4+2]=heat*255;tex[q*4+3]=255}
  post({type:'tex',tex},[tex.buffer]);
  post({type:'done'});
}

/* ============================================================
   WORLD DATA + COLLISION QUERIES
   ============================================================ */
const W={H:null,boxes:null,beams:null,feat:null,bk:null,strips:[],struct:null,tex:null,done:false};
function hAt(x,z){if(!W.H)return -30;let fx=wrapL(x)/CS,fz=wrapL(z)/CS,i=fx|0,j=fz|0;const u=fx-i,v=fz-j;i&=127;j&=127;const i1=(i+1)&127,j1=(j+1)&127,H=W.H,a=H[j*128+i],b=H[j*128+i1],c=H[j1*128+i1],d=H[j1*128+i];return u>=v?a+(b-a)*u+(c-b)*v:a+(c-d)*u+(d-a)*v}
function nAt(x,z){const e=6;return nrm([hAt(x-e,z)-hAt(x+e,z),2*e,hAt(x,z-e)-hAt(x,z+e)])}
const BC=256,BN=24;
function bkIdx(x,z){return(Math.floor(wrapL(z)/BC)%BN)*BN+(Math.floor(wrapL(x)/BC)%BN)}
function buildBuckets(){W.bk=[];for(let i=0;i<BN*BN;i++)W.bk.push({b:[],m:[]});
  const ins=(x0,z0,x1,z1,arr,k)=>{for(let j=Math.floor((z0-16)/BC);j<=Math.floor((z1+16)/BC);j++)for(let i=Math.floor((x0-16)/BC);i<=Math.floor((x1+16)/BC);i++)W.bk[((j%BN+BN)%BN)*BN+((i%BN+BN)%BN)][arr].push(k)};
  const B=W.boxes;for(let k=0;k<B.length;k+=6)ins(B[k],B[k+2],B[k+3],B[k+5],'b',k);
  const M=W.beams;for(let k=0;k<M.length;k+=7)ins(Math.min(M[k],M[k+3]),Math.min(M[k+2],M[k+5]),Math.max(M[k],M[k+3]),Math.max(M[k+2],M[k+5]),'m',k)}
function topAt(x,z,yr){let t=Math.max(hAt(x,z),0);if(yr===undefined)yr=1e9;if(W.bk){const B=W.boxes,xx=wrapL(x),zz=wrapL(z);for(const k of W.bk[bkIdx(x,z)].b)if(xx>B[k]-8&&xx<B[k+3]+8&&zz>B[k+2]-8&&zz<B[k+5]+8&&B[k+4]>t&&B[k+1]<yr+9)t=B[k+4];
    const M=W.beams;for(const k of W.bk[bkIdx(x,z)].m){const mx=Math.max(M[k+1],M[k+4]);if(mx>t&&Math.min(M[k+1],M[k+4])<yr+9&&Math.abs(xx-(M[k]+M[k+3])/2)<Math.abs(M[k]-M[k+3])/2+14&&Math.abs(zz-(M[k+2]+M[k+5])/2)<Math.abs(M[k+2]-M[k+5])/2+14)t=mx}}return t}
function segClosest(px,py,pz,M,k){const ax=M[k],ay=M[k+1],az=M[k+2],bx=M[k+3]-ax,by=M[k+4]-ay,bz=M[k+5]-az,l2=bx*bx+by*by+bz*bz;let t=l2>0?((px-ax)*bx+(py-ay)*by+(pz-az)*bz)/l2:0;t=clamp(t,0,1);return[ax+bx*t,ay+by*t,az+bz*t]}

/* ============================================================
   GAME STATE
   ============================================================ */
const G={t:0,view:1,pv:1,vt:1,started:false,titleA:1,score:0,kills:0,msg:'',msgT:0,flash:0,snd:false,lock:null,lockD:0,lockA:9,lockT:0,lockP:null,mlock:false,paused:false,touch:false,helpT:14,pad:false,theme:0,gp:[],gt:[],gates:0,hurtF:0,deaths:0};
const h={x:1500,y:240,z:3300,yaw:0,pitch:0,roll:0,bank:0,spd:128,sx:0,sy:0,ex:0,ey:0,ez:0,rollT:0,rollD:1,heat:0,lock:false,gunT:0,shake:0,boost:0,hitT:0,grinT:0,flinchT:0,fireT:0,yr:0,co:[0,8,30],charm:0,charmV:0,muzT:0,wp:0,msl:4,mslT:0,mslCd:0,mslSide:1,low:false,hull:100,dmgT:9,dead:0,inv:0};
const inp={sx:0,sy:0,boost:false,fire:false,roll:false,msl:false};
const targets=[],bullets=[],parts=[],decals=[],rings=[],missiles=[],ebul=[];
let route=[];
const PMAX=1100;
function P(x,y,z,vx,vy,vz,life,size,grow,mat,kind,grav,drag,t0,t1,fade){if(parts.length>=PMAX)parts.shift();parts.push({x,y,z,vx,vy,vz,life,ml:life,size,grow,mat,kind:kind||0,grav:grav||0,drag:drag||0,t0:t0===undefined?1:t0,t1:t1===undefined?0:t1,fade:!!fade})}
function sparks(x,y,z,n,nx,ny,nz){for(let i=0;i<n;i++)P(x,y,z,nx*30+rr(-40,40),ny*30+rr(-10,60),nz*30+rr(-40,40),rr(.25,.6),rr(.6,1.2),-1,23,0,60,1,1,.3)}
function splash(x,z,n){for(let i=0;i<n;i++)P(x,1,z,rr(-14,14),rr(15,45),rr(-14,14),rr(.5,1),rr(1.5,3),-1,26,0,60,.5,1,.4)}
function scorch(x,y,z,n,s){if(decals.length>90)decals.shift();decals.push({x,y,z,n,s})}
function explode(x,y,z,s){
  for(let i=0;i<16;i++)P(x+rr(-s,s)*.4,y+rr(-s,s)*.4,z+rr(-s,s)*.4,rr(-18,18),rr(-6,24),rr(-18,18),rr(.45,1),s*rr(.6,1.1),s*1.6,20,0,0,1.5,1,.1);
  for(let i=0;i<11;i++)P(x,y,z,rr(-45,45),rr(5,60),rr(-45,45),rr(1.6,2.8),rr(.6,1.5),0,[0,3,13,1,15][i%5],1,38,.4);
  for(let i=0;i<10;i++)P(x+rr(-s,s)*.5,y+rr(0,s)*.5,z+rr(-s,s)*.5,rr(-5,5),rr(5,14),rr(-5,5),rr(3,5.5),s*rr(.8,1.3),s*.5,22,0,0,.5,.9,.2,true);
  rings.push({x,y,z,t:0,s});G.flash=RM?.05:.16;
  const d=Math.hypot(wd(x-h.x),y-h.y,wd(z-h.z));h.shake=Math.max(h.shake,clamp(1-d/900,0,1));sfx('boom',clamp(1.2-d/1800,.15,1))}

/* ---------- targets ---------- */
function spawnBandit(t){for(let k=0;k<20;k++){t.x=rr(0,L);t.z=rr(0,L);if(Math.hypot(wd(t.x-h.x),wd(t.z-h.z))>1500)break}t.y=Math.max(topAt(t.x,t.z)+200,rr(260,520));t.yaw=rr(0,6.28);t.bank=0;t.cruise=rr(240,520);t.wx=rr(0,L);t.wz=rr(0,L);t.hp=3;t.alive=true;t.ph=rr(0,6)}
function spawnBoat(t){for(let k=0;k<60;k++){t.cx=rr(0,L);t.cz=rr(0,L);t.rad=rr(140,240);let ok=true;for(let a=0;a<8;a++)if(hAt(t.cx+Math.cos(a*.785)*(t.rad+50),t.cz+Math.sin(a*.785)*(t.rad+50))>-12)ok=false;if(ok&&topAt(t.cx,t.cz)<1)break}t.ang=rr(0,6.28);t.hp=6;t.alive=true;t.y=1}
function initTargets(){targets.length=0;
  for(let i=0;i<5;i++){const t={type:0,r:12,pts:300,pitch:0};spawnBandit(t);targets.push(t)}
  for(const b of W.feat.balloons)targets.push({type:1,x:b[0],y:b[2],z:b[1],by:b[2],gy:Math.max(hAt(b[0],b[1]),0),r:12,hp:2,alive:true,pts:100,yaw:0,ph:rr(0,6)});
  for(let i=0;i<4;i++){const t={type:2,r:15,pts:200};spawnBoat(t);t.x=t.cx;t.z=t.cz;t.yaw=0;targets.push(t)}}
function kill(t){t.alive=false;t.resp=t.type==1?16:rr(6,11);explode(t.x,t.y+(t.type==2?4:0),t.z,t.type==2?16:13);G.score+=t.pts;G.kills++;G.msg='+'+t.pts;G.msgT=1.6;h.grinT=1.8;if(t.type==0)say([0,3,1][G.kills%3],['SPLASH ONE!','NICE ONE, HAWK. I OWE YOU','GOOD KILL, RUSTHAWK'][G.kills%3]);else say(1,t.type==1?'BALLOON DOWN. NICE SHOOTING':'BOAT IS BURNING. KEEP GOING')}
function damage(t,x,y,z){t.hp--;sparks(x,y,z,6,0,.3,0);sfx('hit',.6);if(t.hp<=0)kill(t)}
function updTargets(dt){for(const t of targets){
  if(!t.alive){t.resp-=dt;if(t.resp<=0){if(t.type==0)spawnBandit(t);else if(t.type==2)spawnBoat(t);else{t.hp=2;t.alive=true}}continue}
  if(t.type==0){const dx=wd(t.wx-t.x),dz=wd(t.wz-t.z);if(Math.hypot(dx,dz)<400){t.wx=rr(0,L);t.wz=rr(0,L)}
    let want=wa(Math.atan2(dx,-dz)-t.yaw);const px=wd(h.x-t.x),pz=wd(h.z-t.z),pd=Math.hypot(px,pz),pd3=Math.hypot(px,h.y-t.y,pz);t.fc=(t.fc||2)-dt;t.brk=Math.max(0,(t.brk||0)-dt);let hunt=false;
    // attack run: turn onto the player, fire a three-round burst when lined up, then break off
    if(h.dead<=0&&pd<1700&&t.brk<=0){hunt=true;want=wa(Math.atan2(px,-pz)-t.yaw);if(pd3<280){t.brk=4;t.wx=wrapL(t.x+Math.sin(t.yaw+1.2)*1500);t.wz=wrapL(t.z-Math.cos(t.yaw+1.2)*1500)}
      else if(Math.abs(want)<.16&&pd3<1000&&t.fc<=0){t.burst=4;t.bt=0;t.fc=2.4+rnd()*1.5}}
    else if(pd<700)want+=Math.sin(G.t*2.2+t.ph)*1.4;
    if(t.burst>0&&(t.bt-=dt)<=0){t.burst--;t.bt=.14;enemyShot(t,560,3,10,0)}
    if(hunt)t.cruise+=(clamp(h.y,160,900)-t.cruise)*Math.min(1,dt*.8);
    const yr=clamp(want,-.55,.55);t.yaw+=yr*dt;t.bank+=(yr*1.5-t.bank)*Math.min(1,dt*3);
    const ax=t.x+Math.sin(t.yaw)*260,az=t.z-Math.cos(t.yaw)*260,wy=Math.max(topAt(ax,az)+130,topAt(t.x,t.z)+110,t.cruise),vy=clamp((wy-t.y)*.8,-30,45);
    t.pitch=vy/100;t.x=wrapL(t.x+Math.sin(t.yaw)*98*dt);t.z=wrapL(t.z-Math.cos(t.yaw)*98*dt);t.y+=vy*dt;
    if(rnd()<dt*14)P(t.x-Math.sin(t.yaw)*7,t.y,t.z+Math.cos(t.yaw)*7,0,0,0,.35,1.6,-2,20,0,0,0,.7,.1)}
  else if(t.type==1){t.y=t.by+Math.sin(G.t*.5+t.ph)*5;t.yaw=Math.sin(G.t*.2+t.ph)*.5}
  else{t.fc=(t.fc||1.5)-dt;if(h.dead<=0&&t.fc<=0&&Math.hypot(wd(h.x-t.x),h.y-t.y,wd(h.z-t.z))<950){t.fc=1.9+rnd();enemyShot(t,380,7,9,6)}
    t.ang+=dt*14/t.rad;t.x=wrapL(t.cx+Math.cos(t.ang)*t.rad);t.z=wrapL(t.cz+Math.sin(t.ang)*t.rad);t.yaw=Math.atan2(-Math.sin(t.ang),-Math.cos(t.ang));if(rnd()<dt*10)P(t.x+rr(-3,3),.6,t.z+rr(-3,3),rr(-2,2),rr(1,4),rr(-2,2),rr(.8,1.6),rr(2,3.5),1,26,0,5,.5,1,.3,true)}
  if(h.dead<=0&&Math.hypot(wd(t.x-h.x),t.y-h.y,wd(t.z-h.z))<t.r+RAD-2){kill(t);impact(.9);hurt(18)}}}

/* ---------- hull, death and respawn ---------- */
function hurt(d){if(h.dead>0||h.inv>0)return;if(!G.started)d*=.3;h.hull-=d;h.dmgT=0;G.hurtF=RM?.12:.3;h.flinchT=.8;
  if(h.hull<=0){h.hull=0;h.dead=2.6;explode(h.x,h.y,h.z,15);for(let i=0;i<10;i++)P(h.x,h.y,h.z,rr(-30,30),rr(0,45),rr(-30,30),rr(1.5,2.6),rr(.5,1.2),0,[0,1,2,3,15][i%5],1,38,.4);
    G.score=Math.max(0,G.score-200);G.deaths++;G.msg='SHOT DOWN  -200';G.msgT=2.4;say(1,'RUSTHAWK IS DOWN! ROLL THE SPARE')}
  else if(G.started&&h.hull<35)say(1,'YOU ARE SHOT UP. BREAK OFF','shot',14)}
function respawn(){Object.assign(h,{x:1500,y:260,z:3300,yaw:0,pitch:0,bank:0,roll:0,spd:128,ex:0,ey:0,ez:0,hull:100,inv:3,heat:0,lock:false,rollT:0,dmgT:9,dead:0});ebul.length=0;say(1,'SPARE IS UP. GET BACK IN THERE')}
function updEnemyFire(dt){for(let i=ebul.length-1;i>=0;i--){const e=ebul[i];e.life-=dt;e.x=wrapL(e.x+e.vx*dt);e.y+=e.vy*dt;e.z=wrapL(e.z+e.vz*dt);let gone=e.life<=0||e.y<Math.max(hAt(e.x,e.z),0);
    if(!gone&&h.dead<=0&&Math.hypot(wd(e.x-h.x),e.y-h.y,wd(e.z-h.z))<RAD+1.5){gone=true;if(h.rollT>0){sparks(e.x,e.y,e.z,4,0,1,0);sfx('tick',.5)}else{sparks(e.x,e.y,e.z,8,0,.5,0);sfx('hit',.8);h.shake=Math.max(h.shake,.5);padRumble(.6);if(G.started)say(0,'TAKING HITS!','hits',7);hurt(e.d)}}
    if(gone)ebul.splice(i,1)}}
function enemyShot(t,v,spread,dmg,oy){const hb=basis(h.yaw,h.pitch,0),p=[wd(h.x-t.x),h.y-t.y-oy,wd(h.z-t.z)],d=Math.hypot(p[0],p[1],p[2]),lead=d/v,a=nrm([p[0]+hb.f[0]*h.spd*lead+rr(-spread,spread),p[1]+hb.f[1]*h.spd*lead+rr(-spread,spread),p[2]+hb.f[2]*h.spd*lead+rr(-spread,spread)]);
  ebul.push({x:t.x+a[0]*10,y:t.y+oy+a[1]*10,z:t.z+a[2]*10,vx:a[0]*v,vy:a[1]*v,vz:a[2]*v,life:3,d:dmg});if(d<900)sfx('tick',.4)}
/* ---------- hero helpers ---------- */
function impact(v){G.nHit=(G.nHit||0)+1;if(h.hitT<=0){if(G.started)say(2,'MIND MY PAINTWORK!','hit',6);G.nImp=(G.nImp||0)+1;h.hitT=.22;h.shake=Math.max(h.shake,v);h.flinchT=.8;sfx('clang',v);padRumble(v);hurt(v*9)}}
function pushOut(nx,ny,nz,pen,fx,fz,dt,v){h.x+=nx*pen;h.y+=ny*pen;h.z+=nz*pen;const dn=h.ex*nx+h.ey*ny+h.ez*nz,want=26;if(dn<want){h.ex+=nx*(want-dn);h.ey+=ny*(want-dn);h.ez+=nz*(want-dn)}
  const into=Math.max(0,-(fx*nx+fz*nz)),rdn=Math.cos(h.yaw)*nx+Math.sin(h.yaw)*nz;h.yaw+=Math.sign(rdn||1)*into*5*dt;h.spd*=1-.6*dt;
  if(h.hitT<=0)sparks(h.x-nx*RAD,h.y-ny*RAD,h.z-nz*RAD,10,nx,ny,nz);impact(v)}
function collideHero(dt){const fx=Math.sin(h.yaw),fz=-Math.cos(h.yaw);
  const gh=hAt(h.x,h.z),g=Math.max(gh,0)+RAD;
  if(h.y<g){const sea=gh<=0,n=sea?[0,1,0]:nAt(h.x,h.z),pen=(g-h.y)*n[1];
    if(h.hitT<=0){if(sea)splash(h.x,h.z,12);else scorch(h.x,gh+.4,h.z,n,6)}
    pushOut(n[0],n[1],n[2],pen,fx,fz,dt,.7);const g2=Math.max(hAt(h.x,h.z),0)+RAD;if(h.y<g2)h.y=g2;
    if(h.pitch<.24)h.pitch+=(.24-h.pitch)*Math.min(1,dt*14)}
  if(!W.bk)return;const bk=W.bk[bkIdx(h.x,h.z)],B=W.boxes,M=W.beams,x=wrapL(h.x),z=wrapL(h.z);
  for(const k of bk.b){const cx=clamp(x,B[k],B[k+3]),cy=clamp(h.y,B[k+1],B[k+4]),cz=clamp(z,B[k+2],B[k+5]);let dx=x-cx,dy=h.y-cy,dz=z-cz;const d2=dx*dx+dy*dy+dz*dz;
    if(d2<RAD*RAD){let d=Math.sqrt(d2),pen=RAD-d;if(d<1e-4){const a=[x-B[k],B[k+3]-x,h.y-B[k+1],B[k+4]-h.y,z-B[k+2],B[k+5]-z];let mi=0;for(let i=1;i<6;i++)if(a[i]<a[mi])mi=i;dx=dy=dz=0;if(mi==0)dx=-1;else if(mi==1)dx=1;else if(mi==2)dy=-1;else if(mi==3)dy=1;else if(mi==4)dz=-1;else dz=1;d=1;pen=a[mi]+RAD}
      pushOut(dx/d,dy/d,dz/d,pen,fx,fz,dt,.8)}}
  for(const k of bk.m){const c=segClosest(x,h.y,z,M,k),dx=x-c[0],dy=h.y-c[1],dz=z-c[2],R=RAD-1+M[k+6],d2=dx*dx+dy*dy+dz*dz;
    if(d2<R*R){const d=Math.sqrt(d2)||1;pushOut(dx/d,dy/d,dz/d,R-d,fx,fz,dt,.6)}}}
function bulletHit(b,x,y,z,n,land){sparks(x,y,z,5,n[0],n[1],n[2]);if(land)scorch(x,y,z,n,rr(2.5,4.5));b.life=0;if(Math.hypot(wd(x-h.x),y-h.y,wd(z-h.z))<600)sfx('tick',.35)}
function updBullets(dt){for(const b of bullets){if(b.life<=0)continue;b.life-=dt;const ox=b.x,oy=b.y,oz=b.z;b.x+=b.vx*dt;b.y+=b.vy*dt;b.z+=b.vz*dt;
  for(const t of targets){if(!t.alive)continue;const dx=wd(t.x-b.x),dy=t.y+(t.type==2?3:0)-b.y,dz=wd(t.z-b.z);if(dx*dx+dy*dy+dz*dz<(t.r+2)*(t.r+2)){damage(t,b.x,b.y,b.z);b.life=0;break}}
  if(b.life<=0)continue;
  const gh=hAt(b.x,b.z);if(b.y<Math.max(gh,0)){if(gh>0)bulletHit(b,b.x,gh+.4,b.z,nAt(b.x,b.z),true);else{splash(b.x,b.z,4);b.life=0}continue}
  if(W.bk){const bk=W.bk[bkIdx(b.x,b.z)],B=W.boxes,M=W.beams;
    if(bk.b.length||bk.m.length)for(let s=1;s<=4&&b.life>0;s++){const f=s/4,x=wrapL(ox+(b.x-ox)*f),y=oy+(b.y-oy)*f,z=wrapL(oz+(b.z-oz)*f);
      for(const k of bk.b)if(x>B[k]&&x<B[k+3]&&y>B[k+1]&&y<B[k+4]&&z>B[k+2]&&z<B[k+5]){const a=[x-B[k],B[k+3]-x,y-B[k+1],B[k+4]-y,z-B[k+2],B[k+5]-z];let mi=0;for(let i=1;i<6;i++)if(a[i]<a[mi])mi=i;const n=[[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]][mi];bulletHit(b,x+n[0]*(a[mi]+.3),y+n[1]*(a[mi]+.3),z+n[2]*(a[mi]+.3),n,true);break}
      if(b.life>0)for(const k of bk.m){const c=segClosest(x,y,z,M,k),dx=x-c[0],dy=y-c[1],dz=z-c[2],R=M[k+6]+.45;if(dx*dx+dy*dy+dz*dz<R*R){bulletHit(b,x,y,z,nrm([dx,dy,dz]),false);break}}}}
  b.x=wrapL(b.x);b.z=wrapL(b.z)}
  for(let i=bullets.length-1;i>=0;i--)if(bullets[i].life<=0)bullets.splice(i,1)}

function updMissiles(dt){for(let i=missiles.length-1;i>=0;i--){const m=missiles[i];m.life-=dt;m.spd=Math.min(560,m.spd+420*dt);
  const t=m.tgt;if(t&&t.alive){const v=nrm([wd(t.x-m.x),t.y+(t.type==2?3:0)-m.y,wd(t.z-m.z)]),ang=Math.acos(clamp(dot(v,m.d),-1,1));if(ang>1e-4)m.d=nrm(mix3(m.d,v,Math.min(1,3*dt/ang)))}
  m.x=wrapL(m.x+m.d[0]*m.spd*dt);m.y+=m.d[1]*m.spd*dt;m.z=wrapL(m.z+m.d[2]*m.spd*dt);
  if(rnd()<dt*70)P(m.x-m.d[0]*3,m.y-m.d[1]*3,m.z-m.d[2]*3,rr(-1,1),rr(0,2),rr(-1,1),rr(.6,1.1),rr(.45,.7),.9,22,0,0,0,.95,.5,true);
  let hit=false;
  for(const q of targets){if(!q.alive)continue;if(Math.hypot(wd(q.x-m.x),q.y+(q.type==2?3:0)-m.y,wd(q.z-m.z))<q.r+5){q.hp=0;kill(q);hit=true;break}}
  if(!hit){const g0=hAt(m.x,m.z),gh=Math.max(g0,0);
    if(m.y<gh){hit=true;if(g0>0)scorch(m.x,gh+.4,m.z,nAt(m.x,m.z),7);else splash(m.x,m.z,10);explode(m.x,gh+2,m.z,7)}
    else if(W.bk){const B=W.boxes;for(const k of W.bk[bkIdx(m.x,m.z)].b)if(m.x>B[k]&&m.x<B[k+3]&&m.y>B[k+1]&&m.y<B[k+4]&&m.z>B[k+2]&&m.z<B[k+5]){hit=true;explode(m.x,m.y,m.z,7);break}}
    if(!hit&&m.life<=0){hit=true;explode(m.x,m.y,m.z,5)}}
  if(hit)missiles.splice(i,1)}}
/* ---------- autopilot (attract mode) ---------- */
function buildRoute(){const r=[],a=(x,z,alt,can,agl)=>{x=wrapL(x);z=wrapL(z);r.push({x,z,alt:agl?Math.max(hAt(x,z),0)+alt:alt,can:!!can})};
  a(1500,2450,130);a(1500,1500,78);a(1500,650,150);a(2500,760,300);
  for(let dx=-1500;dx<=1500;dx+=250)a(4500+dx,1250+190*Math.sin(dx*Math.PI/1200),Math.abs(dx)>1300?120:58,Math.abs(dx)<=1300);
  a(6020,2300,240);a(5700,3400,200);
  for(let dx=1050;dx>=150;dx-=225)a(4350+dx,4100+70*Math.sin(dx/170),85,false,true);
  a(4350,4100,650);a(3650,4250,420);a(2500,4350,220);a(1560,4290,190);a(1900,3800,200);a(2600,3300,130);a(3050,2850,76);a(2900,2300,170);a(2100,2700,200);
  route=r;h.wp=0}
function autopilot(){if(!route.length){inp.sx=0;inp.sy=clamp((h.y-240)/200,-1,1);return}
  let w=route[h.wp];const dx0=wd(w.x-h.x),dz0=wd(w.z-h.z);if(Math.hypot(dx0,dz0)<(w.can?150:270)){h.wp=(h.wp+1)%route.length;w=route[h.wp]}
  const dx=wd(w.x-h.x),dz=wd(w.z-h.z);let diff=wa(Math.atan2(dx,-dz)-h.yaw);
  const fx=Math.sin(h.yaw),fz=-Math.cos(h.yaw);let ahead=0;for(const s of(w.can?[.25,.5]:[.4,.9,1.5,2.2]))ahead=Math.max(ahead,topAt(h.x+fx*h.spd*s,h.z+fz*h.spd*s,h.y));
  let wantY=Math.max(w.alt,ahead+(w.can?34:90)),dp=clamp((wantY-h.y)/240,-.5,.65),fire=false;
  const t=G.lock;
  if(t&&!w.can&&G.lockD<1500&&G.lockA<.5&&h.y>ahead+60){const tx=wd(t.x-h.x),tz=wd(t.z-h.z),hd=Math.hypot(tx,tz);diff=wa(Math.atan2(tx,-tz)-h.yaw);const tp=Math.atan2(t.y+(t.type==2?3:0)-h.y,hd);if(h.y>ahead+110||tp>0)dp=clamp(tp,-.5,.6);fire=G.lockA<.06}
  if(h.y<ahead+38)dp=Math.max(dp,.4);
  inp.sx=clamp(diff*1.7,-1,1);inp.sy=clamp(-(dp/.95),-1,1);inp.fire=fire&&!h.lock;
  if(G.mlock&&h.msl>1&&G.lockD<2000&&!w.can&&h.mslCd<-2.5)inp.msl=true;
  inp.boost=!w.can&&Math.abs(diff)<.15&&(Math.floor(G.t/6)%3==1);
  if(!w.can&&h.rollT<=0&&h.y>ahead+140&&Math.floor(G.t/11)!=Math.floor((G.t-STEP)/11))inp.roll=true}

/* ============================================================
   SIMULATION STEP (fixed 120 Hz)
   ============================================================ */
function sim(dt){G.t+=dt;
  if(h.dead>0){h.dead-=dt;inp.fire=inp.boost=inp.roll=inp.msl=false;if(h.dead<=0)respawn()}else if(!G.started)autopilot();
  h.inv=Math.max(0,h.inv-dt);h.dmgT+=dt;if(h.dmgT>5&&h.dead<=0)h.hull=Math.min(100,h.hull+6*dt);G.hurtF*=Math.exp(-6*dt);
  // lock-on
  {const b=basis(h.yaw,h.pitch,0);let best=null,ba=.48,bd=0;for(const t of targets){if(!t.alive)continue;const v=[wd(t.x-h.x),t.y-h.y,wd(t.z-h.z)],d=Math.hypot(v[0],v[1],v[2]);if(d>2600||d<1)continue;const a=Math.acos(clamp(dot(v,b.f)/d,-1,1));if(a<ba){ba=a;best=t;bd=d}}G.lock=best;G.lockD=bd;G.lockA=best?ba:9;
    // missile seeker: hold a target near the nose for a moment to lock
    if(best&&best===G.lockP&&ba<.3)G.lockT+=dt;else G.lockT=0;G.lockP=best;const ml=G.lockT>.8,tk=q=>Math.floor(G.t*q)!=Math.floor((G.t-dt)*q);if(ml&&!G.mlock)sfx('ready',.5);G.mlock=ml;if(G.lockT>0&&!ml&&tk(5))sfx('beep',.25);else if(ml&&h.msl&&tk(11))sfx('beep2',.2)}
  h.sx+=(inp.sx-h.sx)*Math.min(1,dt*8);h.sy+=(inp.sy-h.sy)*Math.min(1,dt*8);
  let sx=h.sx,pt=-h.sy*.95;
  // gentle assists: terrain look-ahead and side clearance
  const fx=Math.sin(h.yaw),fz=-Math.cos(h.yaw),rx=Math.cos(h.yaw),rz=Math.sin(h.yaw),k=G.started?1:2.2;
  const ah=topAt(h.x+fx*h.spd*.8,h.z+fz*h.spd*.8,h.y);h.low=h.y<ah+38&&h.pitch<.12;if(h.y<ah+34)pt=Math.max(pt,Math.min(.5,(ah+34-h.y)/60)*.4*k);
  const hl=Math.max(hAt(h.x-rx*70+fx*70,h.z-rz*70+fz*70),0),hr=Math.max(hAt(h.x+rx*70+fx*70,h.z+rz*70+fz*70),0);
  if(h.y<Math.max(hl,hr)+12)sx+=clamp((hl-hr)/110,-1,1)*.28*k;
  if(h.y>1500)pt=Math.min(pt,-(h.y-1500)/400);
  h.yr=clamp(sx,-1.3,1.3)*1.15*(1-.2*h.boost);h.yaw=wa(h.yaw+h.yr*dt);
  h.pitch+=(clamp(pt,-1,1)-h.pitch)*Math.min(1,dt*2.8);
  h.bank+=(clamp(sx,-1,1)*1.05-h.bank)*Math.min(1,dt*5);
  if(inp.roll&&h.rollT<=0){h.rollT=.75;h.rollD=h.sx<0?-1:1;sfx('roll',.5)}inp.roll=false;
  let extra=0;if(h.rollT>0){h.rollT-=dt;const q=1-Math.max(h.rollT,0)/.75;extra=h.rollD*6.2832*sstep(q);h.x+=rx*h.rollD*30*dt;h.z+=rz*h.rollD*30*dt}
  h.roll=h.bank+extra;
  const wasB=h.boost>.5;h.boost+=((inp.boost?1:0)-h.boost)*Math.min(1,dt*5);if(inp.boost&&!wasB&&h.boost>.5)sfx('ignite',.8);
  const ts=128+107*h.boost-Math.sin(h.pitch)*26;h.spd+=(ts-h.spd)*Math.min(1,dt*(inp.boost?1.5:.8));
  const b=basis(h.yaw,h.pitch,h.roll);
  if(h.dead>0){h.spd=0;h.ex=h.ey=h.ez=0}
  h.x+=(b.f[0]*h.spd+h.ex)*dt;h.y+=(b.f[1]*h.spd+h.ey)*dt;h.z+=(b.f[2]*h.spd+h.ez)*dt;
  const dk=Math.exp(-2.6*dt);h.ex*=dk;h.ey*=dk;h.ez*=dk;
  if(h.dead<=0)collideHero(dt);h.x=wrapL(h.x);h.z=wrapL(h.z);
  // guns and heat cells
  h.gunT-=dt;h.muzT-=dt;
  if(inp.fire&&!h.lock&&h.dead<=0){h.fireT=.3;if(h.gunT<=0){h.gunT=.07;h.muzT=.035;h.heat+=.2;
      for(const s of[-1,1]){const g=[h.x+b.r[0]*.38*s+b.u[0]*-.75+b.f[0]*7.2,h.y+b.r[1]*.38*s+b.u[1]*-.75+b.f[1]*7.2,h.z+b.r[2]*.38*s+b.u[2]*-.75+b.f[2]*7.2],v=h.spd+820;
        bullets.push({x:g[0],y:g[1],z:g[2],vx:b.f[0]*v+rr(-5,5),vy:b.f[1]*v+rr(-5,5),vz:b.f[2]*v+rr(-5,5),life:1.7});
        P(g[0]-b.f[0]*2,g[1]-b.f[1]*2,g[2]-b.f[2]*2,b.f[0]*h.spd*.8+b.r[0]*s*9+rr(-2,2),b.f[1]*h.spd*.8-4,b.f[2]*h.spd*.8+b.r[2]*s*9+rr(-2,2),.5,.13,0,23,0,30,0,.45,.3)}
      sfx('gun',.7);if(h.heat>=8){h.heat=8;h.lock=true;sfx('lock',.8);say(1,'GUNS ARE COOKED. LET THEM COOL')}}}
  else{h.heat=Math.max(0,h.heat-(h.lock?2.2:2.6)*dt);if(h.lock&&h.heat<=2){h.lock=false;sfx('ready',.5)}}
  // missiles: four rails, one reloads every six seconds
  h.mslCd-=dt;if(h.msl<4){h.mslT+=dt;if(h.mslT>=6){h.msl++;h.mslT=0}}
  if(inp.msl){inp.msl=false;if(h.dead>0){}else if(h.msl>0&&h.mslCd<=0){h.msl--;h.mslCd=.4;h.mslSide=-h.mslSide;const s=h.mslSide*3.4;
      missiles.push({x:h.x+b.r[0]*s-b.u[0]*.7,y:h.y+b.r[1]*s-b.u[1]*.7,z:h.z+b.r[2]*s-b.u[2]*.7,d:[b.f[0],b.f[1],b.f[2]],spd:h.spd+30,life:7,tgt:G.mlock?G.lock:null});sfx('whoosh',.8);
      if(G.mlock)say(0,'FOX TWO!');else say(1,'NO TONE ON THAT ONE','blind',4)}else if(h.msl<=0){sfx('tick',.6);say(1,'RAILS ARE EMPTY. RELOADING','empty',4)}}
  updMissiles(dt);
  // fly-through gates: thread one for a bonus
  if(W.feat)for(let i=0;i<W.feat.gates.length;i++){const q=W.feat.gates[i],a=q[2]?wd(h.x-q[0]):wd(h.z-q[1]),lat=q[2]?wd(h.z-q[1]):wd(h.x-q[0]),pa=G.gp[i];G.gp[i]=a;
    if(pa!==undefined&&pa*a<0&&Math.abs(a)<40&&Math.abs(lat)<q[3]-6&&h.y<q[5]-2&&G.t-(G.gt[i]||-9)>3){G.gt[i]=G.t;G.score+=50;G.gates++;G.msg='+50';G.msgT=1.4;sfx('ready',.7);say(1,['THREADED IT. PLUS FIFTY','CLEAN THROUGH THE GATE','SHOWING OFF NOW'][G.gates%3]);
      for(let n=0;n<14;n++)P(h.x+rr(-6,6),h.y+rr(-4,4),h.z+rr(-6,6),rr(-20,20),rr(-5,25),rr(-20,20),rr(.4,.8),rr(.5,1),-1,21,0,20,1,1,.3)}}
  if(h.low&&G.started&&h.dead<=0)say(1,'PULL UP! PULL UP!','low',7);
  if(G.started)for(const t of targets)if(t.alive&&t.type==0){const v=[wd(t.x-h.x),0,wd(t.z-h.z)];if(Math.hypot(v[0],v[2])<700&&dot(v,b.f)<-300){say(1,'BANDIT ON YOUR SIX','six',25);break}}
  h.fireT-=dt;h.hitT-=dt;h.grinT-=dt;h.flinchT-=dt;h.shake*=Math.exp(-5*dt);G.msgT-=dt;G.flash*=Math.exp(-9*dt);
  // chase-camera offset (smoothed, relative to hero so world wrap is seamless)
  {const fb=nrm([b.f[0],b.f[1]*.55,b.f[2]]),d=[-fb[0]*30,8-fb[1]*30,-fb[2]*30],q=Math.min(1,dt*7);h.co[0]+=(d[0]-h.co[0])*q;h.co[1]+=(d[1]-h.co[1])*q;h.co[2]+=(d[2]-h.co[2])*q}
  // hanging charm pendulum
  h.charmV+=(-40*h.charm-3.2*h.charmV-h.yr*15-(h.rollT>0?h.rollD*30:0))*dt;h.charm=clamp(h.charm+h.charmV*dt,-1.2,1.2);
  updTargets(dt);updBullets(dt);updEnemyFire(dt);
  // particles
  for(let i=parts.length-1;i>=0;i--){const p=parts[i];p.life-=dt;if(p.life<=0){parts.splice(i,1);continue}p.vy-=p.grav*dt;const d=Math.exp(-p.drag*dt);p.vx*=d;p.vy*=d;p.vz*=d;p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;p.size=Math.max(.05,p.size+p.grow*dt);
    if(p.kind==1&&p.y<Math.max(hAt(p.x,p.z),0)){p.life=0}}
  for(let i=rings.length-1;i>=0;i--){rings[i].t+=dt;if(rings[i].t>.7)rings.splice(i,1)}
  // ambient: volcano smoke and embers, refinery flares, boost trail
  if(W.feat){if(rnd()<dt*3)P(4350+rr(-40,40),470,4100+rr(-40,40),7+rr(-2,2),rr(18,26),rr(-3,3),rr(13,17),rr(40,60),11,22,0,0,0,.75,.15,true);
    if(rnd()<dt*26){const dx=rr(-60,1000),inC=dx<60;P(4350+(inC?rr(-90,90):dx),Math.max(hAt(4350+dx,4100),0)+4,4100+(inC?rr(-90,90):70*Math.sin(dx/170)+rr(-18,18)),rr(-4,8),rr(9,26),rr(-5,5),rr(2,4.5),rr(1.4,2.8),-.3,20,0,-2,.2,.9,.2)}
    for(const f of W.feat.flares){if(rnd()<dt*22)P(f[0]+rr(-2,2),f[1],f[2]+rr(-2,2),rr(2,7),rr(18,32),rr(-3,3),rr(.35,.7),rr(4,7),-5,20,0,0,0,1,.2);if(rnd()<dt*2)P(f[0],f[1]+14,f[2],6,rr(8,12),0,rr(4,6),rr(6,9),4,22,0,0,0,.6,.2,true)}}
  if(h.boost>.5&&rnd()<dt*40)P(h.x-b.f[0]*14+rr(-1,1),h.y-b.f[1]*14+rr(-1,1),h.z-b.f[2]*14+rr(-1,1),0,2,0,rr(.4,.8),rr(1.2,2),2,22,0,0,0,.9,.4,true)}

/* ============================================================
   MESH BUILDERS (hero, bandit, balloon, boat, cloud)
   ============================================================ */
function MB(){const v=[],o={v,
  tri(a,b,c,m,A){const n=nrm(cross(sub(b,a),sub(c,a)));for(const p of[a,b,c])v.push(p[0],p[1],p[2],n[0],n[1],n[2],m,A===undefined?1:A)},
  quad(a,b,c,d,m,A){o.tri(a,b,c,m,A);o.tri(a,c,d,m,A)},
  box(xa,ya,za,xb,yb,zb,m,A){const x0=Math.min(xa,xb),x1=Math.max(xa,xb),y0=Math.min(ya,yb),y1=Math.max(ya,yb),z0=Math.min(za,zb),z1=Math.max(za,zb);
    o.quad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],m,A);o.quad([x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],m,A);o.quad([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],m,A);
    o.quad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],m,A);o.quad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],m,A);o.quad([x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],m,A)},
  loft(S,mats){const ring=s=>{const ym=(s[2]+s[3])/2,wb=s[1]*.6,wt=s[4]!==undefined?s[4]:s[1]*.55;return[[-wb,s[2],s[0]],[wb,s[2],s[0]],[s[1],ym,s[0]],[wt,s[3],s[0]],[-wt,s[3],s[0]],[-s[1],ym,s[0]]]},mm=k=>Array.isArray(mats)?mats[k]:mats;
    for(let k=0;k<S.length-1;k++){const A=ring(S[k]),B=ring(S[k+1]);for(let i=0;i<6;i++){const j=(i+1)%6;o.quad(A[i],A[j],B[j],B[i],mm(k))}}
    const A=ring(S[0]),B=ring(S[S.length-1]);for(let i=1;i<5;i++){o.tri(A[0],A[i],A[i+1],mm(0));o.tri(B[0],B[i],B[i+1],mm(S.length-2))}},
  oct(cx,cy,cz,rx,ry,rz,mt,mb){const E=[[rx,0,0],[0,0,rz],[-rx,0,0],[0,0,-rz]];for(let i=0;i<4;i++){const a=E[i],b=E[(i+1)%4];o.tri([cx,cy+ry,cz],[cx+a[0],cy,cz+a[2]],[cx+b[0],cy,cz+b[2]],mt);o.tri([cx,cy-ry,cz],[cx+a[0],cy,cz+a[2]],[cx+b[0],cy,cz+b[2]],mb)}}};return o}
function buildHero(){const b=MB();
  b.loft([[-8.6,.06,-.12,.05],[-6.4,.55,-.6,.42],[-4.2,.9,-.85,.72],[-1,1.1,-.95,.85],[3,1.25,-.9,.8],[6.8,1.05,-.6,.6]],[3,0,1,0,0]);
  // grinning jaw: dark mouth plate and jagged ivory teeth both sides of the nose
  for(const s of[-1,1]){const xa=s*.6,xb=s*.95;b.quad([xa,-.08,-6.3],[xb,-.08,-4.3],[xb,-.7,-4.3],[xa,-.62,-6.3],3);
    for(let i=0;i<5;i++){const z0=-6.2+i*.38,x=s*(.62+i*.07+.03);b.tri([x,-.1,z0],[x,-.1,z0+.34],[x,-.36,z0+.17],2);b.tri([x,-.66,z0+.19],[x,-.66,z0+.53],[x,-.42,z0+.36],2)}}
  b.loft([[-4.7,.12,.6,.78],[-3.7,.5,.7,1.5],[-2.3,.55,.75,1.55],[-1.1,.25,.8,1]],12);
  b.box(-.28,.85,-3.5,.28,1.4,-2.9,2);b.box(-.3,1.05,-3.56,.3,1.22,-3.4,3);b.box(-.08,1.4,-3.5,.08,1.45,-2.9,1);b.box(-.3,.7,-2.85,.3,1.45,-2.7,3);
  for(const s of[-1,1]){b.box(s*1,-.75,-2.6,s*1.8,.15,.8,0);b.box(s*1.05,-.7,-2.68,s*1.75,.1,-2.6,3)}
  // cropped delta wings: mismatched steel patch on the left, hazard-striped tips
  const le=x=>-1.6+(x-1.2)/4.5*4.3,te=x=>5-(x-1.2)/4.5*.3;
  for(const s of[-1,1])for(const p of[[1.2,2.4,0],[2.4,3.4,s<0?4:0],[3.4,4.6,0],[4.6,5.7,17]]){const xa=p[0],xb=p[1],m=p[2];
    b.quad([s*xa,.08,le(xa)],[s*xb,.08,le(xb)],[s*xb,.08,te(xb)],[s*xa,.08,te(xa)],m);b.quad([s*xa,-.1,le(xa)],[s*xb,-.1,le(xb)],[s*xb,-.1,te(xb)],[s*xa,-.1,te(xa)],m);
    b.quad([s*xa,.08,le(xa)],[s*xb,.08,le(xb)],[s*xb,-.1,le(xb)],[s*xa,-.1,le(xa)],1);b.quad([s*xa,.08,te(xa)],[s*xb,.08,te(xb)],[s*xb,-.1,te(xb)],[s*xa,-.1,te(xa)],3)}
  // asymmetry: long ivory missile on the left tip, fat sensor pod on the right
  b.box(-5.98,-.2,1.5,-5.62,.16,5.7,2);b.box(-5.94,-.16,1,-5.66,.12,1.5,0);b.box(-6.3,-.03,5,-5.3,.02,5.7,3);
  b.box(5.5,-.48,2.2,6.3,.3,4.9,15);b.box(5.6,-.38,2,6.2,.2,2.2,1);b.box(5.86,.3,3.2,5.96,.95,3.3,3);b.box(5.48,-.1,3.3,6.32,0,3.7,17);
  // twin canted tails: checkerboard left, yellow with a red cap right
  for(const s of[-1,1]){const A=[s*1,.7,3.2],B=[s*1,.6,6.5],C=[s*2,3.3,6.8],D=[s*1.8,3.3,5.3],q=.78,B2=mix3(B,C,q),A2=mix3(A,D,q);
    if(s<0)b.quad(A,B,C,D,16);else{b.quad(A,B,B2,A2,1);b.quad(A2,B2,C,D,0)}
    b.quad([s*1.1,.1,5.2],[s*3.3,.1,6.4],[s*3.3,.1,7.5],[s*1.1,.1,7.3],0);
    b.box(s*.65-.42,-.45,6.8,s*.65+.42,.4,7.7,3);b.box(s*.65-.3,-.32,7.7,s*.65+.3,.28,7.73,20,.8);
    b.box(s*1.28,-.25,1.2,s*1.46,-.07,6.7,4);b.box(s*1.28,.12,2.2,s*1.42,.26,6.5,4);
    b.box(s*.38-.09,-.82,-7,s*.38+.09,-.64,-4.4,3);
    for(let i=0;i<5;i++)b.box(s*1.35-.09,.08,i*1.1-.6,s*1.35+.09,.18,i*1.1-.4,2)}
  for(let i=0;i<7;i++)b.box(-.1,.8,i*.95-.4,.1,.93,i*.95-.2,1);
  return new Float32Array(b.v)}
function buildBandit(){const b=MB();b.loft([[-6.5,.05,-.1,.05],[-4,.6,-.55,.5],[0,.85,-.6,.7],[5,.6,-.4,.45]],[1,13,13]);
  b.loft([[-3.6,.1,.45,.6],[-2.6,.4,.5,1.1],[-1,.2,.55,.8]],3);
  for(const s of[-1,1]){b.quad([s*.8,0,-1.5],[s*5,0,3.6],[s*5,0,4.6],[s*.8,0,4.6],13);b.quad([s*4,.02,2.4],[s*5,.02,3.6],[s*5,.02,4.6],[s*4,.02,4.6],17);b.quad([s*.6,0,3.6],[s*2.4,0,5],[s*2.4,0,5.6],[s*.6,0,5.4],13)}
  b.quad([0,.5,2.2],[0,.45,5.2],[0,2.6,5.6],[0,2.6,4.4],1);b.box(-.4,-.3,5,.4,.3,5.6,3);return new Float32Array(b.v)}
function buildBalloon(){const b=MB();b.oct(0,0,0,9,7,14,2,0);b.box(-.5,-7,8,.5,2,14,17);b.box(-6,-.5,8,6,.5,13,0);b.box(-1.5,-9.5,-2,1.5,-7,2,3);return new Float32Array(b.v)}
function buildBoat(){const b=MB();b.loft([[-16,.3,0,3.2],[-10,3.6,-1,3.6],[12,4,-1,3.4],[15,3,0,3.2]],[4,4,4]);b.box(-3,3.4,-2,3,7.5,6,2);b.box(-3.2,5.6,-2.2,3.2,6.6,6.2,16);b.box(-1.2,3.4,-9,1.2,5,-6,3);b.box(-.25,4.2,-12.5,.25,4.7,-8,3);b.box(-.3,7.5,2,.3,11.5,2.6,0);b.box(-4.1,3.2,10,4.1,3.6,14,17);return new Float32Array(b.v)}
function buildCloud(){const b=MB();b.box(-90,0,-40,90,22,40,14);b.box(-55,22,-28,60,42,26,14);b.box(-20,42,-14,36,56,14,14);b.box(-130,4,-18,-80,18,22,14);b.box(70,6,-24,125,20,16,14);return new Float32Array(b.v)}
const clouds=[];for(let i=0;i<13;i++)clouds.push({x:rr(0,L),y:rr(760,1250),z:rr(0,L),s:rr(.8,2),yaw:rr(0,6.28)});

/* ============================================================
   WEBGL
   ============================================================ */
let gl,RW=640,RH=360,HW=640,HH=360,baseK=2,resDrop=0,resLock=false;
let vTerr=[],vStruct=null,vHero,vBandit,vBalloon,vBoat,vCloud,vSea,vDyn;
const heroMesh=buildHero(),banditMesh=buildBandit(),balloonMesh=buildBalloon(),boatMesh=buildBoat(),cloudMesh=buildCloud();
const DMAX=30000,DV=new Float32Array(DMAX*8);let dn=0;

const matrix=native._malloc(64),dynamic=native._malloc(DV.byteLength);
function upload(data,send){
 const ptr=native._malloc(data.byteLength)
 try{
  native.HEAPU8.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength),ptr)
  return send(ptr)
 }finally{native._free(ptr)}
}
function mkVAO(data,dyn=false){return upload(data,p=>native._rhMesh(p,data.byteLength,+dyn))}
function upTex(){upload(W.tex||new Uint8Array([0,255,0,255]),p=>native._rhTexture(p,W.tex?512:1))}
function mkFBO(){if(!native._rhResize(RW,RH))throw Error('Rusthawk framebuffer incomplete')}
function initGL(){
 gl=native._rhInit()
 if(!gl)throw Error('3cpp WebGL 2 initialization failed')
 glc.dataset.pipeline='3cpp'
  vHero=mkVAO(heroMesh);vBandit=mkVAO(banditMesh);vBalloon=mkVAO(balloonMesh);vBoat=mkVAO(boatMesh);vCloud=mkVAO(cloudMesh);vDyn=mkVAO(DV,true);
  {const S=11000;const b=MB();b.quad([-S,0,-S],[S,0,-S],[S,0,S],[-S,0,S],25);vSea=mkVAO(new Float32Array(b.v))}
  upTex();vTerr=W.strips.map(s=>mkVAO(s));vStruct=W.struct?mkVAO(W.struct):null;mkFBO();return true}
glc.addEventListener('webglcontextlost',e=>{e.preventDefault();G.ctxLost=true});
glc.addEventListener('webglcontextrestored',()=>{G.ctxLost=false;initGL()});

/* ---------- sizing: integer upscale, adaptive internal resolution ---------- */
function resize(){const dpr=window.devicePixelRatio||1,pw=Math.max(1,Math.round(innerWidth*dpr)),ph=Math.max(1,Math.round(innerHeight*dpr));
  let k=Math.max(1,Math.round(ph/340));if(pw/k<200)k=Math.max(1,Math.floor(pw/200));baseK=k;
  HW=Math.ceil(pw/k);HH=Math.ceil(ph/k);hud.width=HW;hud.height=HH;hud.style.width=(HW*k/dpr)+'px';hud.style.height=(HH*k/dpr)+'px';X.imageSmoothingEnabled=false;cockArt=null;setRes()}
function setRes(){const dpr=window.devicePixelRatio||1,pw=Math.round(innerWidth*dpr),ph=Math.round(innerHeight*dpr),k=baseK+resDrop;RW=Math.max(8,Math.ceil(pw/k));RH=Math.max(8,Math.ceil(ph/k));
  glc.width=RW;glc.height=RH;glc.style.width=(RW*k/dpr)+'px';glc.style.height=(RH*k/dpr)+'px';if(gl)mkFBO()}

/* ---------- camera ---------- */
const SUN=nrm([.83*Math.cos(17*Math.PI/180),Math.sin(17*Math.PI/180),.55*Math.cos(17*Math.PI/180)]),MOON=nrm([-.78,.34,-.52]);
let cam={p:[0,0,0],f:[0,0,-1],u:[0,1,0],r:[1,0,0],fov:1,vp:IDENT};
function camOf(v,hb){if(v==0)return{p:[h.x,h.y+340,h.z],f:[0,-1,0],u:[0,0,-1],fov:.96};
  if(v==1){const p=[h.x+h.co[0],h.y+h.co[1],h.z+h.co[2]],tg=[h.x+hb.f[0]*40,h.y+hb.f[1]*40+2,h.z+hb.f[2]*40],rl=RM?0:h.bank*.22;const f=nrm(sub(tg,p)),r0=nrm(cross(f,[0,1,0])),u0=cross(r0,f);return{p,f,u:[u0[0]*Math.cos(rl)+r0[0]*Math.sin(rl),u0[1]*Math.cos(rl)+r0[1]*Math.sin(rl),u0[2]*Math.cos(rl)+r0[2]*Math.sin(rl)],fov:1.08+.14*h.boost}}
  const cb=RM?basis(h.yaw,h.pitch,h.bank*.3):hb;return{p:[h.x+hb.u[0]*1.1-hb.f[0]*2.6,h.y+hb.u[1]*1.1-hb.f[1]*2.6,h.z+hb.u[2]*1.1-hb.f[2]*2.6],f:cb.f,u:cb.u,fov:1.18+.12*h.boost}}
function viewW(i){const t=sstep(clamp(G.vt,0,1));return(G.view==i?t:0)+(G.pv==i?1-t:0)}
function updCam(){const hb=basis(h.yaw,h.pitch,h.roll),a=camOf(G.pv,hb),b=camOf(G.view,hb),t=sstep(clamp(G.vt,0,1));
  const p=mix3(a.p,b.p,t);let f=nrm(mix3(a.f,b.f,t)),u=nrm(mix3(a.u,b.u,t));if(Math.abs(dot(f,u))>.98)u=[0,0,-1];
  const sh=RM?0:h.shake*1.2;p[0]+=Math.sin(G.t*71)*sh;p[1]+=Math.sin(G.t*89+1)*sh;p[2]+=Math.sin(G.t*63+2)*sh;
  const fov=lerp(a.fov,b.fov,t),V=viewM(p,f,u),Pm=persp(fov,RW/RH,1,14000);cam={p,f,u:V.u,r:V.r,fov,vp:mul4(Pm,V.m)}}
function project(x,y,z){const m=cam.vp,px=cam.p[0]+wd(x-cam.p[0]),pz=cam.p[2]+wd(z-cam.p[2]),w=m[3]*px+m[7]*y+m[11]*pz+m[15];if(w<=.01)return null;
  return[(( m[0]*px+m[4]*y+m[8]*pz+m[12])/w*.5+.5)*HW,(1-((m[1]*px+m[5]*y+m[9]*pz+m[13])/w*.5+.5))*HH,w]}

/* ---------- dynamic batch ---------- */
function dv(x,y,z,nx,ny,nz,m,a){if(dn>=DMAX)return;const o=dn*8;DV[o]=x;DV[o+1]=y;DV[o+2]=z;DV[o+3]=nx;DV[o+4]=ny;DV[o+5]=nz;DV[o+6]=m;DV[o+7]=a;dn++}
function dq(a,b,c,d,nx,ny,nz,m,al){dv(a[0],a[1],a[2],nx,ny,nz,m,al);dv(b[0],b[1],b[2],nx,ny,nz,m,al);dv(c[0],c[1],c[2],nx,ny,nz,m,al);dv(a[0],a[1],a[2],nx,ny,nz,m,al);dv(c[0],c[1],c[2],nx,ny,nz,m,al);dv(d[0],d[1],d[2],nx,ny,nz,m,al)}
const cx_=x=>cam.p[0]+wd(x-cam.p[0]),cz_=z=>cam.p[2]+wd(z-cam.p[2]);
function bb(x,y,z,s,m,tone,al){x=cx_(x);z=cz_(z);const r=cam.r,u=cam.u;dq([x-(r[0]+u[0])*s,y-(r[1]+u[1])*s,z-(r[2]+u[2])*s],[x+(r[0]-u[0])*s,y+(r[1]-u[1])*s,z+(r[2]-u[2])*s],[x+(r[0]+u[0])*s,y+(r[1]+u[1])*s,z+(r[2]+u[2])*s],[x-(r[0]-u[0])*s,y-(r[1]-u[1])*s,z-(r[2]-u[2])*s],tone,0,0,m,al)}
function bbR(x,y,z,s,m,tone,al){x=cx_(x);z=cz_(z);const r=cam.r,u=cam.u;let px=x+r[0]*s,py=y+r[1]*s,pz=z+r[2]*s;for(let i=1;i<=8;i++){const a=i*.7854,c=Math.cos(a)*s,q=Math.sin(a)*s,nx=x+r[0]*c+u[0]*q,ny=y+r[1]*c+u[1]*q,nz=z+r[2]*c+u[2]*q;dv(x,y,z,Math.min(1,tone+.12),0,0,m,al);dv(px,py,pz,tone,0,0,m,al);dv(nx,ny,nz,tone,0,0,m,al);px=nx;py=ny;pz=nz}}
function streak(a,b,w,m,tone,al){const d=nrm(sub(b,a)),tc=sub(cam.p,a),s=mulS(nrm(cross(d,tc)),w);dq(sub(a,s),add(a,s),add(b,s),sub(b,s),tone,0,0,m,al)}
function dcube(x,y,z,s,m){x=cx_(x);z=cz_(z);const f=(a,b,c,d,n)=>dq(a,b,c,d,n[0],n[1],n[2],m,1),x0=x-s,x1=x+s,y0=y-s,y1=y+s,z0=z-s,z1=z+s;
  f([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],[0,1,0]);f([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[0,0,-1]);f([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[0,0,1]);f([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[-1,0,0]);f([x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],[1,0,0])}
function buildDyn(hb,showHero){dn=0;
  const hx=cx_(h.x),hz=cz_(h.z),T=(lx,ly,lz)=>[hx+hb.r[0]*lx+hb.u[0]*ly-hb.f[0]*lz,h.y+hb.r[1]*lx+hb.u[1]*ly-hb.f[1]*lz,hz+hb.r[2]*lx+hb.u[2]*ly-hb.f[2]*lz];
  if(showHero){ // engine plumes: white-hot core inside a dithered orange (acid green on afterburner) shell
    const len=2.2+h.spd/128*2+h.boost*10+Math.sin(G.t*60)*.5*(1+h.boost),mat=h.boost>.5?21:20;
    for(const s of[-1,1])for(const[rad,ln,tone,al]of[[.26,len*.5,1,1],[.48,len,.55,.62]]){const ap=T(s*.65,-.02,7.7+ln),K=[[-1,-1],[1,-1],[1,1],[-1,1]];
      for(let i=0;i<4;i++){const a=K[i],b=K[(i+1)%4],A=T(s*.65+a[0]*rad,-.02+a[1]*rad,7.7),B=T(s*.65+b[0]*rad,-.02+b[1]*rad,7.7);dv(A[0],A[1],A[2],tone,0,0,mat,al);dv(B[0],B[1],B[2],tone,0,0,mat,al);dv(ap[0],ap[1],ap[2],tone*.6,0,0,mat,al)}}
    if(h.muzT>0)for(const s of[-1,1]){const g=T(s*.38,-.75,-7.4);bb(g[0],g[1],g[2],1.3,20,1,1)}
    // ground shadow blob
    const gh=Math.max(hAt(h.x,h.z),0),alt=h.y-gh;if(alt<400){const al=clamp(.9-alt/500,.25,.9),fx=Math.sin(h.yaw),fz=-Math.cos(h.yaw),rx=-fz,rz=fx,y=gh+.6,Q=(a,b,c,d)=>dq([hx+fx*a+rx*c,y,hz+fz*a+rz*c],[hx+fx*a+rx*d,y,hz+fz*a+rz*d],[hx+fx*b+rx*d,y,hz+fz*b+rz*d],[hx+fx*b+rx*c,y,hz+fz*b+rz*c],0,0,0,24,al);Q(-7.5,8,-1.1,1.1);Q(-5,-1,-5.6,5.6);Q(-7.4,-5.4,-3,3)}}
  else if(h.muzT>0){const g=T(0,-1.2,-9);bb(g[0],g[1],g[2],.9,20,1,1)}
  for(const d of decals){const x=cx_(d.x),z=cz_(d.z),n=d.n,t=nrm(cross(n,Math.abs(n[1])>.9?[1,0,0]:[0,1,0])),bq=cross(n,t),s=d.s;
    dq([x-(t[0]+bq[0])*s,d.y-(t[1]+bq[1])*s,z-(t[2]+bq[2])*s],[x+(t[0]-bq[0])*s,d.y+(t[1]-bq[1])*s,z+(t[2]-bq[2])*s],[x+(t[0]+bq[0])*s,d.y+(t[1]+bq[1])*s,z+(t[2]+bq[2])*s],[x-(t[0]-bq[0])*s,d.y-(t[1]-bq[1])*s,z-(t[2]-bq[2])*s],0,0,0,24,.72)}
  for(const b of bullets){const a=[cx_(b.x),b.y,cz_(b.z)],v=nrm([b.vx,b.vy,b.vz]);streak(a,sub(a,mulS(v,20)),.42,23,1,1)}
  for(const e of ebul){const a=[cx_(e.x),e.y,cz_(e.z)],v=nrm([e.vx,e.vy,e.vz]);streak(a,sub(a,mulS(v,14)),.5,20,.55,1);bb(a[0],a[1],a[2],.8,20,1,1)}
  for(const m of missiles){const a=[cx_(m.x),m.y,cz_(m.z)];streak(a,sub(a,mulS(m.d,4.5)),.3,26,1,1);bb(a[0]-m.d[0]*5,a[1]-m.d[1]*5,a[2]-m.d[2]*5,.9,20,1,1)}
  for(const p of parts){const q=p.life/p.ml;if(p.kind==1)dcube(p.x,p.y,p.z,p.size,p.mat);else(p.mat==22||(p.size>1.6&&p.mat==20)?bbR:bb)(p.x,p.y,p.z,p.size,p.mat,lerp(p.t1,p.t0,q),p.fade?clamp(q*1.6,0,1)*(p.size>30?.55:.85):1)}
  for(const r of rings){const q=r.t/.7,rad=r.s*(1+q*6),x=cx_(r.x),z=cz_(r.z);for(let i=0;i<22;i++){const a=i/22*6.2832,c=Math.cos(a)*rad,s=Math.sin(a)*rad;bb(x+cam.r[0]*c+cam.u[0]*s,r.y+cam.r[1]*c+cam.u[1]*s,z+cam.r[2]*c+cam.u[2]*s,r.s*.11*(1-q*.5),23,1-q*.6,1-q)}}
  for(const t of targets)if(t.alive&&t.type==1){const x=cx_(t.x),z=cz_(t.z);streak([x,t.y-9,z],[x,t.gy,z],.35,22,.7,1)}
  // wind specks streaking past the camera
  if(viewW(0)<.5){const b=basis(h.yaw,h.pitch,0),sl=h.spd*.03;for(let i=0;i<46;i++){const ox=((i*127.1+G.t*3)%1*0+((i*73.13)%400)),oy=(i*41.7)%240,oz=(i*193.9)%400;
      const x=cam.p[0]+((ox-cam.p[0])%400+600)%400-200,y=cam.p[1]+((oy-cam.p[1])%240+360)%240-120,z=cam.p[2]+((oz-cam.p[2])%400+600)%400-200;
      if(Math.abs(x-cam.p[0])+Math.abs(y-cam.p[1])+Math.abs(z-cam.p[2])<24)continue;streak([x,y,z],[x-b.f[0]*sl,y-b.f[1]*sl,z-b.f[2]*sl],.16,26,.75,.8)}}}

/* ---------- frame ---------- */

function drawMesh(v,m,mode,ck,off){
 new Float32Array(native.HEAPU8.buffer,matrix,16).set(m)
 native._rhDraw(v,matrix,mode,ck,off?.[0]||0,off?.[1]||0,v===vDyn?dynamic:0,dn)
}
function render(){if(!gl||G.ctxLost)return;updCam();const hb=basis(h.yaw,h.pitch,h.roll),cw=viewW(2),ow=viewW(0),showHero=cw<.6&&h.dead<=0&&!(h.inv>0&&(G.t*12|0)&1);

 const ty=Math.tan(cam.fov/2)
 const uniforms=[...cam.r,...cam.u,...cam.f,...MOON,...SUN,ty*RW/RH,ty,G.t,...TH.fogA,...TH.fogB,G.theme,...TH.mid,...TH.top,...TH.halo,...TH.clA,...TH.clB,...cam.vp,...TH.warm,...TH.rim,...cam.p,...TH.pal]
 if(uniforms.length!==413)throw Error('Unexpected frame layout '+uniforms.length)
 new Float32Array(native.HEAPU8.buffer,gl,413).set(uniforms)
 native._rhBegin(RW,RH)
  const sm=new Float32Array(IDENT);sm[12]=Math.round(cam.p[0]/CS)*CS;sm[14]=Math.round(cam.p[2]/CS)*CS;drawMesh(vSea,sm,4,1);
  const bx=Math.floor(cam.p[0]/L)*L,bz=Math.floor(cam.p[2]/L)*L,ff=nrm([cam.f[0],0,cam.f[2]]);
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const ox=bx+i*L,oz=bz+j*L;if(ow<.3&&((ox+L/2-cam.p[0])*ff[0]+(oz+L/2-cam.p[2])*ff[2])<-L*.72)continue;
    for(const v of vTerr)drawMesh(v,IDENT,0,5,[ox,oz]);if(vStruct)drawMesh(vStruct,IDENT,1,5,[ox,oz])}
  for(const t of targets){if(!t.alive)continue;const p=[cx_(t.x),t.y,cz_(t.z)];
    if(t.type==0)drawMesh(vBandit,modelM(basis(t.yaw,t.pitch,t.bank),p),2,.6);else if(t.type==1)drawMesh(vBalloon,modelM(basis(t.yaw,0,0),p),2,1.2);else drawMesh(vBoat,modelM(basis(t.yaw,0,Math.sin(G.t*1.3+t.cx)*.05),[p[0],t.y-1+Math.sin(G.t+t.cz)*.3,p[2]]),2,1)}
  if(ow<.5)for(const c of clouds)drawMesh(vCloud,modelM(basis(c.yaw,0,0),[cx_(c.x+G.t*5),c.y,cz_(c.z)],c.s),2,1);
  if(showHero)drawMesh(vHero,modelM(hb,[cx_(h.x),h.y,cz_(h.z)]),3,.5);

 buildDyn(hb,showHero)
 if(dn){new Float32Array(native.HEAPU8.buffer,dynamic,DMAX*8).set(DV.subarray(0,dn*8));drawMesh(vDyn,IDENT,2,1)}
 native._rhFinish(G.flash)
  drawHUD(cw,ow)}

/* ============================================================
   HUD, COCKPIT, TITLE (Canvas 2D, bitmap font)
   ============================================================ */
const FONT={};'A25755B65656C34443D65556E74647F74644G34553H55755I72227J11152K55655L44447M57755N65555O25552P65644Q25573R65655S34216T72222U55557V55552W55775X55255Y55222Z71247075557126227261247361216455711574616634757771222875757975716 00000/11244-00700.00002:02020+02720!22202>42124<12421,00024'.replace(/(.)(\d{5})/g,(m,c,d)=>{FONT[c]=d;return''});
const C={GRN:'#8cf04a',GRD:'#2c6a2c',IV:'#ece0c0',YL:'#deac2c',RD:'#b03a24',DK:'#12121e',ST:'#4e5870',ST2:'#262c46',ST3:'#1a1e32',OR:'#ec6018',BL:'#285c88',RU:'#7a2620',HI:'#8a94aa',N1:'#7a2620',N2:'#b03a24',N3:'#e26e3c',L1:'#e26e3c',L2:'#b03a24',L3:'#7a2620',L4:'#f6a86a',L5:'#c85a34',FACE:'#0c1018'};
/* colour modes: Rust (house palette) and Natural (real-world colours); same resolution and rendering effects */
const THEMES=[{name:'RUST',pal:PAL,fogA:[.37,.43,.62],fogB:[.93,.56,.33],mid:[.13,.18,.42],top:[.05,.05,.17],halo:[1,.55,.2],clA:[.42,.42,.6],clB:[1,.72,.46],warm:[1,.84,.5],rim:[1,.74,.4],C:Object.assign({},C)},
  {name:'NATURAL',pal:PALNAT,fogA:[.66,.78,.9],fogB:[.9,.9,.84],mid:[.3,.54,.86],top:[.12,.3,.68],halo:[1,.97,.82],clA:[.66,.72,.82],clB:[1,1,1],warm:[1,.98,.9],rim:[.95,.97,1],
   C:{GRN:'#50f050',GRD:'#1c7a2c',IV:'#f0f0f0',YL:'#e8c020',RD:'#c82c20',DK:'#141518',ST:'#7c8088',ST2:'#4c5058',ST3:'#34373d',OR:'#f07818',BL:'#2864a8',RU:'#5a6068',HI:'#b8bcc4',N1:'#6c7480',N2:'#8c96a2',N3:'#b8c0ca',L1:'#c8d4e0',L2:'#8094ac',L3:'#4c6078',L4:'#f0f6fc',L5:'#a0b4c8',FACE:'#0a0c10'}}];
let TH=THEMES[0];
function setTheme(i,quiet){i=((i|0)%2+2)%2;G.theme=i;TH=THEMES[i];Object.assign(C,TH.C);cockArt=null;if(!quiet){G.msg='COLOUR: '+TH.name;G.msgT=1.6}try{localStorage.setItem('rusthawk.theme',String(i))}catch(e){}}
function R(x,y,w,hh,c,ctx){ctx=ctx||X;ctx.fillStyle=c;ctx.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(hh))}
function TX(s,x,y,c,sc,ctx){ctx=ctx||X;sc=sc||1;ctx.fillStyle=c;x=Math.round(x);y=Math.round(y);s=String(s);for(let i=0;i<s.length;i++){const g=FONT[s[i]]||FONT[' '];for(let r=0;r<5;r++){const b=+g[r];for(let q=0;q<3;q++)if(b&(4>>q))ctx.fillRect(x+(i*4+q)*sc,y+r*sc,sc,sc)}}}
const TW=(s,sc)=>(String(s).length*4-1)*(sc||1);
function TC(s,cx,y,c,sc,ctx){TX(s,cx-TW(s,sc)/2,y,c,sc,ctx)}
function LN(x0,y0,x1,y1,c,ctx){ctx=ctx||X;ctx.fillStyle=c;x0=Math.round(x0);y0=Math.round(y0);x1=Math.round(x1);y1=Math.round(y1);const dx=Math.abs(x1-x0),dy=-Math.abs(y1-y0),sx=x0<x1?1:-1,sy=y0<y1?1:-1;let e=dx+dy,n=0;for(;n<2000;n++){ctx.fillRect(x0,y0,1,1);if(x0==x1&&y0==y1)break;const e2=2*e;if(e2>=dy){e+=dy;x0+=sx}if(e2<=dx){e+=dx;y0+=sy}}}
function DISC(cx,cy,r,c,ctx){ctx=ctx||X;ctx.fillStyle=c;cx=Math.round(cx);cy=Math.round(cy);for(let y=-r;y<=r;y++){const w=Math.floor(Math.sqrt(r*r-y*y)+.5);ctx.fillRect(cx-w,cy+y,w*2+1,1)}}
function RING(cx,cy,r,c,ctx){ctx=ctx||X;ctx.fillStyle=c;for(let a=0;a<64;a++){const t=a/64*6.2832;ctx.fillRect(Math.round(cx+Math.cos(t)*r),Math.round(cy+Math.sin(t)*r),1,1)}}
const hsh2=(a,b)=>{let x=Math.imul(a*73856093^b*19349663,2654435761);return((x^x>>>15)>>>0)/4294967296};

/* pilot portrait, 16x16, with animated expressions */
const FACE=["....KKKKKKKK....","...KHHHHHHHHK...","..KHHYYYYYYHHK..","..KHCHCHCHCHhK..",".KHHHHHHHHHHhhK.",".KHGGGGGGGGGGhK.",".KHGggGGGGggGhK.",".KHGggGSSGggGhK.",".KhSGGGSSGGGShK.",".KhSSSSssSSSShK.","..KSSaaaaaaSSK..","..KsSbbbbbbSsK..","...KsSSSSSSsK...","..KRRKssssKRRK..",".KRRRRRYYRRRRRK.","KRRrRRRYYRRRrRRK"];
const MOUTH={neutral:['SSSSSS','SMMMMS'],grin:['MTTTTM','SMMMMS'],strain:['MTTTTM','MTTTTM'],flinch:['SSMMSS','SSMMSS'],focus:['SSSSSS','SSMMMS']};
const radio={who:0,text:'',t:0,cd:{}};
function say(who,text,key,cool){if(key){if((radio.cd[key]||-99)>G.t-(cool||6))return;radio.cd[key]=G.t}radio.who=who;radio.text=text;radio.t=3.2}
function exprNow(){if(h.flinchT>0)return'flinch';if(h.grinT>0)return'grin';if(h.boost>.5)return'strain';if(h.fireT>0)return'focus';return'neutral'}
const WHO=['HAWK','TOWER','WRENCH','DUSTY'],WHOC=['#b03a24','#285c88','#deac2c','#3c8a4a'];
const FPAL=[{H:'#ece0c0',h:'#a8a096',C:'#22223a',Y:'#deac2c',G:'#22223a',g:'#48c8a8',R:'#b03a24',r:'#7a2620',S:'#d69a70',s:'#96605a'},
  {H:'#4e5870',h:'#262c46',C:'#deac2c',Y:'#22223a',G:'#22223a',g:'#e8a03c',R:'#285c88',r:'#1c3c5c',S:'#b8845c',s:'#7a5048'},
  {H:'#deac2c',h:'#a87820',C:'#deac2c',Y:'#ece0c0',G:'#d69a70',g:'#3a1a22',R:'#5a6a50',r:'#3a4a38',S:'#e0a880',s:'#a06a58'},
  {H:'#7a2620',h:'#5a1c14',C:'#b03a24',Y:'#ece0c0',G:'#12121e',g:'#4e5870',R:'#ece0c0',r:'#a8a096',S:'#8a5a3c',s:'#5a3828'}];
function portrait(x,y,s,ex,ctx,who){who=who||0;const m=MOUTH[ex],blink=ex=='neutral'&&(G.t%3.7)<.12,f=FPAL[who],col=Object.assign({K:C.DK,M:'#3a1a22',T:'#fff8e0'},f);
  if(!who)col.g=blink?'#22223a':ex=='flinch'?'#fff8e0':ex=='grin'?'#b4ff50':f.g;else if(blink&&who!=3)col.g=f.G;
  for(let r=0;r<16;r++){const row=FACE[r];for(let q=0;q<16;q++){let ch=row[q];if(ch=='a')ch=m[0][q-5];else if(ch=='b')ch=m[1][q-5];if(ch!='.')R(x+q*s,y+r*s,s,s,col[ch],ctx)}}}
/* the cast, as flat-facet full-body figures for the title line-up */
const BODY=["....HHHH....","...HHHHHH...","...HGGGGH...","...HSSSSH...","....SSSS....","..JJJYYJJJ..",".JJJJYYJJJJ.",".JJJJJJJJJJ.",".JjJJJJJJjJ.",".JjJJBBJJjJ.",".SjJJJJJJjS.","..jPPPPPPj..","...PPPPPP...","...PPppPP...","...PP..PP...","...PP..PP...","...Pp..pP...","...PP..PP...","...PP..PP...","..KKK..KKK..","..KKK..KKK.."];
const BPAL=[{H:['#ece0c0','#a8a096'],G:['#48c8a8','#2c8a7a'],S:['#d69a70','#96605a'],J:['#b03a24','#7a2620'],j:['#7a2620','#5a1c14'],Y:['#deac2c','#a87820'],B:['#22223a','#12121e'],P:['#4e5870','#262c46'],p:['#262c46','#1a1e32'],K:['#22223a','#12121e']},
  {H:['#4e5870','#262c46'],G:['#e8a03c','#a86a20'],S:['#b8845c','#7a5048'],J:['#285c88','#1c3c5c'],j:['#1c3c5c','#142a44'],Y:['#ece0c0','#a8a096'],B:['#deac2c','#a87820'],P:['#262c46','#1a1e32'],p:['#1a1e32','#12121e'],K:['#12121e','#0a0a14']},
  {H:['#deac2c','#a87820'],G:['#e0a880','#a06a58'],S:['#e0a880','#a06a58'],J:['#5a6a50','#3a4a38'],j:['#3a4a38','#2a3628'],Y:['#b03a24','#7a2620'],B:['#22223a','#12121e'],P:['#5a6a50','#3a4a38'],p:['#3a4a38','#2a3628'],K:['#60402c','#3a2618']},
  {H:['#7a2620','#5a1c14'],G:['#12121e','#12121e'],S:['#8a5a3c','#5a3828'],J:['#ece0c0','#a8a096'],j:['#a8a096','#78746e'],Y:['#3c8a4a','#2c6a2c'],B:['#7a2620','#5a1c14'],P:['#7a4a30','#5a3420'],p:['#5a3420','#3a2214'],K:['#22223a','#12121e']}];
function figure(x,y,s,who){for(let r=0;r<BODY.length;r++)for(let q=0;q<12;q++){const ch=BODY[r][q];if(ch=='.')continue;for(const[dx,dy]of[[-1,0],[1,0],[0,-1],[0,1]]){const rr2=BODY[r+dy],c2=rr2&&rr2[q+dx];if(!c2||c2=='.')R(x+(q+dx)*s,y+(r+dy)*s,s,s,C.DK)}}
  for(let r=0;r<BODY.length;r++)for(let q=0;q<12;q++){const ch=BODY[r][q];if(ch!='.')R(x+q*s,y+r*s,s,s,BPAL[who][ch][q<6?0:1])}}
function castLine(cx,y,s){const gap=s*17,x0=Math.round(cx-gap*1.5-6*s);R(x0-s*3,y+21*s,gap*3+s*18,s*2,C.DK);for(let x=0;x<gap*3+s*18;x++)R(x0-s*3+x,y+21*s,1,s,((x/(s*2))|0)&1?C.YL:'#22223a');
  for(let i=0;i<4;i++){const bob=((G.t*2+i*.7)%4)<.3?-s:0;figure(x0+i*gap,y+bob,s,i);TC(WHO[i],x0+i*gap+6*s,y+24*s+2,['#ec6018','#58b0e0','#deac2c','#8cf04a'][i])}
  return y+24*s+9}

/* static cockpit art, plotted once per size: a frame layer under the instruments and a glass layer over them.
   The panel is a grid of bevelled blocks (text readouts, bar gauges, centre scanner, attitude ball, stores, switches), not a row of dials. */
let cockArt=null,cockGlass=null,CK=null;
function btnBox(){const q=(window.devicePixelRatio||1)/baseK;return G.touch?[Math.ceil(172*q),Math.ceil(196*q),Math.ceil(134*q)]:[0,0,0]}
function cockLayout(){const y0=Math.round(HH*.54),bb_=btnBox();let x0=0,x1=HW,bot=HH-6;
  if(G.touch){if(HW-bb_[0]-bb_[1]>=330){x0=bb_[0];x1=HW-bb_[1]}else bot=HH-bb_[2]-4}
  const w=x1-x0,wide=w>=330,ya=y0+23,yb=bot-13,hm=yb-ya,X_=f=>Math.round(x0+w*f),col=(a,b)=>[X_(a),X_(b)-X_(a)],k={y0,x0,x1,w,wide,bot,ya,yb,hm,ty:Math.round(HH*.05)};
  const gh=Math.min(HW*.2,170);k.gx0=Math.round(HW/2-gh);k.gx1=Math.round(HW/2+gh);k.gy0=Math.round(HH*.1);k.gy1=y0-Math.round(Math.max(8,HH*.045))-5;
  if(wide){const[c1,w1]=col(.012,.192),[c2,w2]=col(.2,.362),[c3,w3]=col(.37,.63),[c4,w4]=col(.638,.8),[c5,w5]=col(.808,.988),th=Math.min(58,Math.round(hm*.48));
    k.txt=[c1,ya,w1,th];k.spd={x:c1+(w1>>1),y:ya+th+3+((hm-th-10)>>1),r:Math.min((w1>>1)-5,((hm-th-10)>>1)-3)};
    const rh=Math.min(w2,Math.round(hm*.56));k.radar=[c2,ya,w2,rh];k.bars=[c2,ya+rh+2,w2,hm-rh-2];k.scr=[c3,ya,w3,hm-6];
    const ah=Math.min(w4,Math.round(hm*.52));k.adi={x:c4+(w4>>1),y:ya+(ah>>1)-2,r:(Math.min(w4,ah)>>1)-7};k.alt={x:c4+(w4>>1),y:ya+ah+1+((hm-ah-8)>>1),r:Math.min((w4>>1)-5,((hm-ah-8)>>1)-3)};
    const sh=Math.round(hm*.6);k.sto=[c5,ya,w5,sh];k.sw=[c5,ya+sh+2,w5,hm-sh-2]}
  else{const[c1,w1]=col(.015,.3),[c3,w3]=col(.315,.685),[c5,w5]=col(.7,.985),th=Math.min(51,Math.round(hm*.5)),ah=Math.min(w5,Math.round(hm*.5));
    k.txt=[c1,ya,w1,th];k.bars=[c1,ya+th+2,w1,hm-th-2];k.scr=[c3,ya,w3,hm];k.adi={x:c5+(w5>>1),y:ya+(ah>>1)-2,r:(Math.min(w5,ah)>>1)-7};k.sto=[c5,ya+ah+2,w5,hm-ah-2]}
  return k}
function bevel(g,x,y,w,hh,face){R(x,y,w,hh,C.DK,g);R(x+1,y+1,w-2,hh-2,C.ST,g);R(x+1,y+1,w-2,1,C.HI,g);R(x+1,y+1,1,hh-2,C.HI,g);R(x+1,y+hh-2,w-2,1,C.ST3,g);R(x+w-2,y+1,1,hh-2,C.ST3,g);R(x+3,y+3,w-6,hh-6,C.DK,g);R(x+4,y+4,w-8,hh-8,face,g);
  for(const[a,b]of[[x+1,y+1],[x+w-2,y+1],[x+1,y+hh-2],[x+w-2,y+hh-2]])R(a,b,1,1,C.IV,g)}
const BARN=['THR','HOT','RLD','HUL'],SWN=['BRN','GUN','MSL','LCK','SND','AP'];
function barGeom(k,i){const b=k.bars,iw=b[2]-10,bw=clamp(Math.floor(iw/4)-5,3,9);return[Math.round(b[0]+5+(i+.5)*iw/4-bw/2),b[1]+6,bw,b[3]-19]}
function buildCockpit(){CK=cockLayout();const k=CK,y0=k.y0,mk=()=>{const c=document.createElement('canvas');c.width=HW;c.height=HH;return c},c=mk(),g=c.getContext('2d'),c2=mk(),g2=c2.getContext('2d'),cx=HW>>1,ty=k.ty;
  const top=x=>{const e=Math.min(1,Math.min(x,HW-1-x)/(HW*.22));return Math.round(y0+9*(1-sstep(e)))};
  // dithered reflections on the side glass
  for(let q=0;q<3;q++)for(let i=0;i<70;i++){const x=Math.round(HW*.08+q*7+i*.7),y=Math.round(y0-18-i*1.5);if(y>ty+8&&(x+y)&1)R(x,y,2,1,'rgba(236,224,192,.2)',g)}
  for(let i=0;i<46;i++){const x=Math.round(HW*.91-i*.6),y=Math.round(y0-26-i*1.3);if(y>ty+8&&(x+y)&1)R(x,y,2,1,'rgba(236,224,192,.15)',g)}
  // windscreen frame: two pillars and a top bow, riveted
  const ax=HW*.03,bx=HW*.22,PC=['#6a7690',C.ST,C.ST,C.ST2,C.ST2,C.ST2,C.ST3,C.ST3,C.DK,C.DK];
  for(let i=0;i<10;i++){LN(ax+i,y0+8,bx+i,ty,PC[i],g);LN(HW-1-ax-i,y0+8,HW-1-bx-i,ty,PC[i],g)}
  R(bx,ty-3,HW-2*bx,9,C.ST2,g);R(bx,ty-3,HW-2*bx,1,'#6a7690',g);R(bx,ty+4,HW-2*bx,2,C.DK,g);
  for(let i=1;i<8;i++){const t=i/8;R(lerp(ax,bx,t)+4,lerp(y0+8,ty,t),2,2,C.IV,g);R(HW-1-lerp(ax,bx,t)-5,lerp(y0+8,ty,t),2,2,C.IV,g)}
  for(let x=bx+10;x<HW-bx-8;x+=16)R(x,ty,2,2,C.IV,g);
  k.mir=[Math.round(HW*.33),Math.round(HW*.67),ty+8];for(const mx of k.mir.slice(0,2)){R(mx-14,ty+6,28,14,C.DK,g);R(mx-13,ty+7,26,1,C.HI,g);R(mx-13,ty+7,1,12,C.ST,g);R(mx-1,ty+4,2,3,C.ST,g)}
  // the nose ahead of the glareshield
  const nw=HW*.13,nh=Math.max(8,HH*.045);
  for(let x=Math.round(cx-nw);x<=cx+nw;x++){const q=(x-cx)/nw,t=Math.round(y0+4-nh*Math.sqrt(Math.max(0,1-q*q)));R(x,t-1,1,1,C.DK,g);R(x,t,1,y0+12-t,q>.3?C.N2:C.N1,g);R(x,t,1,1,q>-.2?C.N3:C.N2,g);if(Math.abs(q)<.13)R(x,t,1,4,'#22223a',g)}
  for(let i=-3;i<=3;i++)if(i)R(cx+i*nw/4.2,y0+3-nh*.4,2,2,C.IV,g);R(cx-nw*.6,y0-nh*.12,nw*.22,2,C.YL,g);R(cx+nw*.42,y0-nh*.3,nw*.1,1,C.YL,g);
  // sight glass: a thick bevelled frame held on two angled struts, faint green glass
  for(let i=0;i<3;i++){LN(k.gx0-10+i,y0+2,k.gx0+i,k.gy1,i?C.ST2:C.ST,g);LN(k.gx1+9-i,y0+2,k.gx1-1-i,k.gy1,i?C.ST2:C.ST,g)}
  R(k.gx0+3,k.gy0+2,k.gx1-k.gx0-6,k.gy1-k.gy0-3,'rgba(140,240,74,.05)',g);
  for(const[x,w]of[[k.gx0,3],[k.gx1-3,3]]){R(x,k.gy0,w,k.gy1-k.gy0+1,C.ST,g);R(x,k.gy0,1,k.gy1-k.gy0+1,C.HI,g);R(x+w-1,k.gy0,1,k.gy1-k.gy0+1,C.ST3,g)}
  R(k.gx0,k.gy0,k.gx1-k.gx0,2,C.ST,g);R(k.gx0,k.gy0,k.gx1-k.gx0,1,C.HI,g);R(k.gx0,k.gy1,k.gx1-k.gx0,2,C.ST2,g);
  for(const[px,py]of[[k.gx0,k.gy0],[k.gx1-2,k.gy0],[k.gx0,k.gy1],[k.gx1-2,k.gy1]])R(px,py,2,2,C.IV,g);
  // glareshield hood with stitching, then the panel body
  for(let x=0;x<HW;x++){const t=top(x);R(x,t,1,HH-t,C.ST2,g);R(x,t,1,5,C.DK,g);R(x,t+5,1,1,C.ST,g);if(x%4<2)R(x,t+2,1,1,'#a8a096',g)}
  for(let y=y0+20;y<HH;y++)for(let x=(y&1);x<HW;x+=2)if(y>top(x)+6&&hsh2(x>>3,y>>3)>.45)R(x,y,1,1,C.ST3,g);
  R(0,HH-5,HW,5,C.ST3,g);for(let x=0;x<HW;x+=8)for(let q=0;q<4;q++)R(x+q,HH-5+q,4,1,(x/8&1)?C.YL:C.DK,g);
  for(let i=0;i<4;i++)for(let j=0;j<2;j++)R(k.x1-18+i*3,y0+13+j*3,3,3,(i+j)&1?C.IV:C.DK,g);
  for(let i=0;i<14;i++)for(let q=0;q<3;q++)R(k.x0+5+i,y0+13+((i+q)%6),1,1,((i+q)/3|0)&1?C.YL:C.DK,g);
  // round instruments: ring with highlight arc, screws, glass glint on the top layer
  const dial=d=>{DISC(d.x,d.y,d.r+4,C.DK,g);DISC(d.x,d.y,d.r+3,C.ST,g);for(let a=3.3;a<4.7;a+=.05)R(d.x+Math.cos(a)*(d.r+3),d.y+Math.sin(a)*(d.r+3),1,1,C.HI,g);for(let a=.2;a<1.5;a+=.05)R(d.x+Math.cos(a)*(d.r+3),d.y+Math.sin(a)*(d.r+3),1,1,C.ST3,g);DISC(d.x,d.y,d.r+1,C.DK,g);DISC(d.x,d.y,d.r,C.FACE,g);
    for(const a of[.785,2.356,3.927,5.498])R(d.x+Math.cos(a)*(d.r+4)-.5,d.y+Math.sin(a)*(d.r+4)-.5,1,1,C.IV,g);for(let a=3.5;a<4.4;a+=.08)R(d.x+Math.cos(a)*(d.r-2),d.y+Math.sin(a)*(d.r-2),1,1,'rgba(236,224,192,.38)',g2)};
  const scan=(x,y,w,hh)=>{for(let yy=y;yy<y+hh;yy+=2)R(x,yy,w,1,'rgba(0,0,0,.2)',g2);for(let i=0;i<7;i++)R(x+2+i,y+2+(i>4?1:0),1,1,'rgba(236,224,192,.3)',g2)};
  // text readout block
  bevel(g,...k.txt,C.FACE);
  if(k.spd){const d=k.spd;dial(d);for(let i=0;i<=10;i++){const a=2.356+i/10*4.712,l=i%2?1:3,r=d.r-1;LN(d.x+Math.cos(a)*r,d.y+Math.sin(a)*r,d.x+Math.cos(a)*(r-l),d.y+Math.sin(a)*(r-l),i>7?C.OR:C.IV,g);if(d.r>=18&&i%2==0)TC(i/2,d.x+Math.cos(a)*(r-7)+.5,d.y+Math.sin(a)*(r-7)-2,C.ST,1,g)}TC('KTS',d.x,d.y-Math.round(d.r*.45)-2,C.ST,1,g)}
  if(k.radar){bevel(g,...k.radar,'#06140c');scan(k.radar[0]+4,k.radar[1]+4,k.radar[2]-8,k.radar[3]-8)}
  // bar gauges with tick scales
  bevel(g,...k.bars,C.FACE);for(let i=0;i<4;i++){const b=barGeom(k,i);R(b[0]-1,b[1]-1,b[2]+2,b[3]+2,C.ST3,g);R(b[0],b[1],b[2],b[3],'#06080e',g);for(let t=0;t<=4;t++)R(b[0]+b[2]+1,b[1]+b[3]-1-Math.round(t/4*(b[3]-1)),t%2?1:2,1,i==1&&t>2?C.OR:C.IV,g);TC(BARN[i],b[0]+b[2]/2,b[1]+b[3]+3,C.ST,1,g)}
  // centre scanner screen with button columns
  {const q=k.scr;bevel(g,q[0],q[1],q[2],q[3],C.ST2);k.si=[q[0]+12,q[1]+6,q[2]-24,q[3]-12];const si=k.si;R(si[0]-2,si[1]-2,si[2]+4,si[3]+4,C.DK,g);R(si[0]-1,si[1]-1,si[2]+2,1,C.ST3,g);R(si[0],si[1],si[2],si[3],'#06140c',g);
    for(let i=0;i<5;i++){const y=Math.round(si[1]+3+i*(si[3]-9)/4);for(const x of[q[0]+5,q[0]+q[2]-9]){R(x,y,4,3,C.ST3,g);R(x,y,4,1,C.HI,g)}}
    if(k.wide)for(let i=0;i<7;i++){const x=Math.round(q[0]+8+i*(q[2]-22)/6);R(x,q[1]+q[3]+1,6,4,C.DK,g);R(x+1,q[1]+q[3]+1,4,2,i==3?C.YL:C.ST,g)}
    scan(si[0],si[1],si[2],si[3])}
  // attitude ball and altimeter
  dial({x:k.adi.x,y:k.adi.y,r:k.adi.r+1});for(const a of[-1.047,-.524,0,.524,1.047])R(k.adi.x+Math.sin(a)*(k.adi.r+5)-.5,k.adi.y-Math.cos(a)*(k.adi.r+5)-.5,a?1:2,2,C.YL,g);
  if(k.alt){const d=k.alt;dial(d);for(let i=0;i<10;i++){const a=-1.571+i/10*6.283,r=d.r-1;LN(d.x+Math.cos(a)*r,d.y+Math.sin(a)*r,d.x+Math.cos(a)*(r-2),d.y+Math.sin(a)*(r-2),C.IV,g);if(d.r>=20)TC(i,d.x+Math.cos(a)*(r-6)+.5,d.y+Math.sin(a)*(r-6)-2,C.ST,1,g)}TC('ALT',d.x,d.y-Math.round(d.r*.45)-2,C.ST,1,g)}
  // stores display and switch bank
  bevel(g,...k.sto,'#06140c');scan(k.sto[0]+4,k.sto[1]+4,k.sto[2]-8,k.sto[3]-8);
  k.swc=[];if(k.sw){const q=k.sw;bevel(g,q[0],q[1],q[2],q[3],C.ST3);const rows=q[3]>=44?2:1,cols=rows==2?3:Math.min(6,Math.floor((q[2]-10)/15)),cw=(q[2]-10)/cols,chh=(q[3]-10)/rows;
    for(let i=0;i<rows*cols&&i<6;i++){const x=Math.round(q[0]+5+(i%cols+.5)*cw),y=Math.round(q[1]+6+Math.floor(i/cols)*chh);R(x-2,y,5,3,C.DK,g);R(x-2,y+5,5,7,C.DK,g);R(x-1,y+6,3,5,C.ST2,g);if(chh>=19)TC(SWN[i],x+.5,y+13,C.ST,1,g);k.swc.push([x,y])}}
  // bottom counter strip and warning-lamp housings
  R(k.x0+2,k.yb+3,k.w-4,k.bot-k.yb-3,C.DK,g);R(k.x0+3,k.yb+4,k.w-6,k.bot-k.yb-5,C.FACE,g);R(k.x0+2,k.yb+3,k.w-4,1,C.ST,g);
  const names=k.wide?['LOCK','SHOOT','BURNER','GUN HOT','PULL UP']:['LCK','SHT','BRN','HOT','ALT'];let tw=0;for(const n of names)tw+=TW(n)+8;let lx=Math.round((k.x0+k.x1)/2-tw/2);k.lamps=[];
  for(const n of names){const w=TW(n)+6;R(lx,y0+9,w,10,C.DK,g);R(lx,y0+9,w,1,C.ST,g);R(lx,y0+18,w,1,C.ST3,g);k.lamps.push([lx+1,y0+10,w-2,n]);lx+=w+2}
  // wiring looms tucked under the hood
  const wires=[C.RD,C.YL,'#48c8a8'];for(let w=0;w<3;w++){for(let x=k.x0+22;x<lx-tw-8;x++)R(x,y0+13+w*2+Math.sin(x*.21+w*1.7)*1.6,1,1,wires[w],g);for(let x=lx+6;x<k.x1-22;x++)R(x,y0+13+w*2+Math.sin(x*.24+w*2)*1.6,1,1,wires[(w+1)%3],g)}
  cockArt=c;cockGlass=c2}
function scanner(x,y,w,hh){const cx=x+(w>>1),cy=y+(hh>>1)+3,a=(w>>1)-5,b=Math.min((hh>>1)-13,a*.52),RG=2800,cs=Math.cos(h.yaw),sn=Math.sin(h.yaw);
  for(let i=0;i<72;i++){const t=i/72*6.2832,c=Math.cos(t),q=Math.sin(t);R(cx+c*a,cy+q*b,1,1,C.GRD);if(i%2==0)R(cx+c*a*.5,cy+q*b*.5,1,1,'#1c4420')}
  LN(cx,cy,cx-a*.5,cy-b*.87,'#1c4420');LN(cx,cy,cx+a*.5,cy-b*.87,'#1c4420');for(let i=-a;i<a;i+=2)R(cx+i,cy,1,1,'#1c4420');
  const plot=(dx,dz,dy,col,big)=>{const rx=dx*cs+dz*sn,ry=dx*sn-dz*cs;if(Math.hypot(rx,ry)>RG)return;const px=Math.round(cx+rx/RG*a),py=Math.round(cy-ry/RG*b),st=Math.round(clamp(dy/700,-1,1)*b*.8);R(px,Math.min(py,py-st),1,Math.abs(st)+1,C.GRD);R(px-1,py,3,1,C.GRD);R(px-1,py-st-1,big?3:2,big?3:2,col);if(big)BOX(px-3,py-st-3,7,7,G.mlock?C.OR:C.GRN)};
  for(const t of targets)if(t.alive)plot(wd(t.x-h.x),wd(t.z-h.z),t.y-h.y,t.type==0?C.OR:t.type==1?C.IV:'#58b0e0',t==G.lock);
  for(const m of missiles)plot(wd(m.x-h.x),wd(m.z-h.z),m.y-h.y,C.YL,false);
  R(cx-1,cy-1,3,3,C.GRN);R(cx,cy-3,1,2,C.GRN);
  TX('SCAN 2.8K',x+3,y+3,C.GRD);
  if(G.lock){const n=['BANDIT','BALLOON','BOAT'][G.lock.type],c=G.mlock?C.OR:C.GRN;if(w>=TW(n)+TW('SCAN 2.8K')+12)TX(n,x+w-3-TW(n),y+3,c);TX('RNG '+Math.round(G.lockD),x+3,y+hh-8,c);const q=G.mlock?'LOCKED':'TRACK';TX(q,x+w-3-TW(q),y+hh-8,c)}else TX('NO TARGET',x+3,y+hh-8,C.GRD)}
function BOX(x,y,w,hh,c){R(x,y,w,1,c);R(x,y+hh-1,w,1,c);R(x,y,1,hh,c);R(x+w-1,y,1,hh,c)}
function radar(cx,cy,r,ctx){RING(cx,cy,r,C.GRD);RING(cx,cy,r*.5,'#1c4420');R(cx,cy-r,1,r*2,'#1c4420');R(cx-r,cy,r*2,1,'#1c4420');
  const a=G.t*2.4;LN(cx,cy,cx+Math.cos(a)*r,cy+Math.sin(a)*r,C.GRD);
  const cs=Math.cos(h.yaw),sn=Math.sin(h.yaw),RG=2800;for(const t of targets){if(!t.alive)continue;const dx=wd(t.x-h.x),dz=wd(t.z-h.z),rx=dx*cs+dz*sn,ry=dx*sn-dz*cs,d=Math.hypot(rx,ry);if(d>RG)continue;const px=cx+rx/RG*r,py=cy-ry/RG*r,col=t.type==0?C.OR:t.type==1?C.IV:'#58b0e0';R(px-1,py-1,t==G.lock?3:2,t==G.lock?3:2,col)}
  for(const m of missiles){const dx=wd(m.x-h.x),dz=wd(m.z-h.z),rx=dx*cs+dz*sn,ry=dx*sn-dz*cs;if(Math.hypot(rx,ry)<RG)R(cx+rx/RG*r,cy-ry/RG*r,1,1,C.IV)}
  R(cx,cy-1,1,3,C.GRN);R(cx-1,cy,3,1,C.GRN)}
function heatCells(x,y,w,hh,vert){const n=Math.ceil(h.heat-.001);for(let i=0;i<8;i++){const on=i<n,col=!on?'#1c2430':h.lock?((G.t*6|0)&1?C.RD:C.OR):i<4?C.GRN:i<6?C.YL:C.OR;if(vert)R(x,y-(i+1)*(hh+1),w,hh,col);else R(x+i*(w+1),y,w,hh,col)}}
const LG={R:[30,17,30,18,17],U:[17,17,17,17,14],S:[15,16,14,1,30],T:[31,4,4,4,4],H:[17,17,31,17,17],A:[14,17,31,17,17],W:[17,17,21,27,17],K:[17,18,28,18,17]};
function logo(cx,y,s){const str='RUSTHAWK',w=(str.length*6-1)*s,x0=Math.round(cx-w/2);
  for(let pass=0;pass<2;pass++)for(let i=0;i<str.length;i++){const g=LG[str[i]];for(let r=0;r<5;r++)for(let q=0;q<5;q++)if(g[r]&(16>>q)){const x=x0+(i*6+q)*s,yy=y+r*s;
    if(!pass)R(x-1,yy-1,s+2,s+3,C.DK);else{R(x,yy,s,s,r<2?C.L1:r<4?C.L2:C.L3);R(x,yy,s,1,r<2?C.L4:C.L5);const hv=hsh2(i*7+q,r);if(hv>.8)R(x+1,yy+1,Math.max(2,s>>1),Math.max(1,s>>2),C.YL);else if(hv<.16)R(x+1,yy+s-2,Math.max(1,s>>1),1,C.DK);if(hv>.5&&hv<.62)R(x+s-2,yy+1,1,1,C.IV)}}}
  const by=y+5*s+3;R(x0-2,by-1,w+4,s+2,C.DK);for(let x=0;x<w;x++)R(x0+x,by,1,s,(((x+by)/s|0)&1)?C.YL:'#22223a');
  for(let x=0;x+s<=w;x+=s*2)for(let q=0;q<s;q++)R(x0+x+q,by+s+1,1,Math.max(1,Math.round(s-Math.abs(q-(s-1)/2)*2)),C.IV);
  return by+s*2+3}
function drawHUD(cw,ow){X.clearRect(0,0,HW,HH);const ta=G.titleA,ex=exprNow(),kts=Math.round(h.spd*1.944),ft=Math.round(h.y*3.281),hdg=Math.round(((h.yaw*180/Math.PI)%360+360)%360);
  const hudA=1-ta*.85;
  // gunsight and target box (all views)
  if(ow<.6){X.globalAlpha=hudA;const b=basis(h.yaw,h.pitch,0),a=project(h.x+b.f[0]*600,h.y+b.f[1]*600,h.z+b.f[2]*600);
    if(a){const x=Math.round(a[0]),y=Math.round(a[1]),c=h.lock?C.RD:C.GRN;R(x-7,y,4,1,c);R(x+4,y,4,1,c);R(x,y-7,1,4,c);R(x,y+4,1,4,c);R(x,y,1,1,c)}
    if(G.lock){const t=G.lock,p=project(t.x,t.y+(t.type==2?3:0),t.z);if(p){const s=clamp(Math.round(t.r/p[2]*HH*.9),5,40),x=Math.round(p[0]),y=Math.round(p[1]),c=G.mlock?C.OR:G.lockT>0?((G.t*8|0)&1?C.YL:C.GRN):G.lockA<.06?C.OR:C.GRN;if(G.mlock){const q=s+4;LN(x,y-q,x+q,y,c);LN(x+q,y,x,y+q,c);LN(x,y+q,x-q,y,c);LN(x-q,y,x,y-q,c);if(h.msl)TC('SHOOT',x,y-q-8,c)}
        for(const[sx,sy]of[[-1,-1],[1,-1],[1,1],[-1,1]]){R(x+sx*s-(sx>0?3:0),y+sy*s,4,1,c);R(x+sx*s,y+sy*s-(sy>0?3:0),1,4,c)}TC(Math.round(G.lockD)+'M',x,y+s+3,c)}}
    X.globalAlpha=1}
  if(cw>.02){X.globalAlpha=cw*hudA;if(!cockArt)buildCockpit();const k=CK,cx=HW>>1,sr=Math.sin(h.roll),cr=Math.cos(h.roll),gw=k.gx1-k.gx0,gm=(k.gy0+k.gy1)>>1,gv=1+Math.abs(h.yr)*h.spd/60,vsi=Math.round(Math.sin(h.pitch)*h.spd*197/10)*10;
    // sight glass: clipped pitch ladder, heading scale, speed and altitude tapes down the edges with boxed values, stores and cue
    const ppr=(HH/2)/Math.tan(cam.fov/2);X.save();X.beginPath();X.rect(k.gx0+12,k.gy0+14,gw-24,k.gy1-k.gy0-25);X.clip();
    for(let a=-40;a<=40;a+=10){const off=(h.pitch-a*Math.PI/180)*ppr,px=cx+off*sr,py=HH/2+off*cr,wl=a==0?gw*.4:gw*.2;
      LN(px-cr*wl,py+sr*wl,px-cr*wl*.3,py+sr*wl*.3,C.GRN);LN(px+cr*wl*.3,py-sr*wl*.3,px+cr*wl,py-sr*wl,C.GRN);if(a){TX(Math.abs(a),px+cr*wl+3,py-sr*wl-2,C.GRD);if(a<0)R(px-cr*wl,py+sr*wl,1,3,C.GRN)}}
    X.restore();
    X.save();X.beginPath();X.rect(k.gx0+3,k.gy0+13,gw-6,k.gy1-k.gy0-23);X.clip();
    for(let v=Math.floor((kts-60)/10)*10;v<=kts+60;v+=10){if(v<0)continue;const y=gm-(v-kts)*.8;R(k.gx0+4,y,v%50?3:6,1,C.GRN);if(v%50==0&&Math.abs(y-gm)>9)TX(v,k.gx0+12,y-2,C.GRD)}
    for(let v=Math.floor((ft-600)/100)*100;v<=ft+600;v+=100){if(v<0)continue;const y=gm-(v-ft)*.08;R(k.gx1-5-(v%500?3:6)+1,y,v%500?3:6,1,C.GRN);if(v%500==0&&Math.abs(y-gm)>9){const q=(v/100).toFixed(0);TX(q,k.gx1-13-TW(q),y-2,C.GRD)}}
    X.restore();
    {const y=k.gy0+4,sp=gw>200?1.9:1.3;for(let d=-30;d<=30;d+=5){const hd=((Math.round(hdg/5)*5+d)%360+360)%360,df=hd-hdg,x=cx+(df>180?df-360:df<-180?df+360:df)*sp;if(Math.abs(x-cx)>gw/2-10)continue;R(x,y+6,1,hd%10?2:4,C.GRN);if(hd%30==0)TC(hd==0?'N':hd==90?'E':hd==180?'S':hd==270?'W':hd/10,x,y,C.GRN)}R(cx-1,y+11,3,1,C.GRN);R(cx,y+12,1,2,C.GRN)}
    {const w1=TW('000')+4,w2=TW('00000')+4;R(k.gx0+4,gm-4,w1,9,'#0a1810');BOX(k.gx0+4,gm-4,w1,9,C.GRN);TX(('  '+kts).slice(-3),k.gx0+6,gm-2,C.GRN);R(k.gx1-4-w2,gm-4,w2,9,'#0a1810');BOX(k.gx1-4-w2,gm-4,w2,9,C.GRN);TX(('    '+ft).slice(-5),k.gx1-2-w2,gm-2,C.GRN);
      TX('MSL '+h.msl,k.gx0+6,k.gy1-8,h.msl?C.GRN:C.RD);TX('G '+gv.toFixed(1),k.gx1-6-TW('G 0.0'),k.gy1-8,C.GRN);
      if(G.mlock&&h.msl){if((G.t*8|0)&1)TC('SHOOT',cx,k.gy1-8,C.OR)}else if(G.lockT>0)TC('LOCK',cx,k.gy1-8,C.YL)}
    X.drawImage(cockArt,0,0);
    // rear-view mirrors: sky, glint, and an orange blip for any bandit close behind
    {const b=basis(h.yaw,0,0);for(let q=0;q<2;q++){const mx=k.mir[q],my=k.mir[2];R(mx-12,my,24,11,'#1c2c5c');R(mx-12,my+6,24,5,'#4a4a72');R(mx-12,my+9,24,2,'#7a5a6a');R(mx-10,my+1,3,1,C.HI);R(mx-8,my+2,2,1,C.HI)}
      for(const t of targets){if(!t.alive||t.type)continue;const v=[wd(t.x-h.x),0,wd(t.z-h.z)],d=Math.hypot(v[0],v[2]);if(d>1300||dot(v,b.f)>0)continue;const side=dot(v,b.r),mx=k.mir[side<0?0:1];R(mx+clamp(side/500,-1,1)*9-1,k.mir[2]+3,2,2,C.OR)}}
    // hanging charm
    {const ax=Math.round(HW*.5+gw/2+HW*.04),ay=k.ty+6,ln=18+HH*.02,ex2=ax+Math.sin(h.charm)*ln,ey=ay+Math.cos(h.charm)*ln;LN(ax,ay,ex2,ey,C.DK);R(ex2-3,ey,6,9,C.IV);R(ex2-3,ey+8,6,1,'#a8a096');R(ex2-1,ey+1,2,2,C.DK);R(ex2+4,ey+1,3,8,C.YL);R(ex2+4,ey,3,2,C.OR)}
    // text readout block: every row is a live value
    {const q=k.txt,rows=[['IAS',kts,C.GRN],['ALT',ft,C.GRN],['VSI',vsi,vsi<-1500?C.OR:C.GRN],['HDG',('00'+hdg).slice(-3),C.GRN],['RNG',G.lock?Math.round(G.lockD):'---',G.mlock?C.OR:C.YL],['HUL',Math.round(h.hull),h.hull>60?C.GRN:h.hull>30?C.YL:C.RD],['G',gv.toFixed(1),gv>4?C.OR:C.GRN]],n=Math.min(rows.length,Math.floor((q[3]-9)/7));
      for(let i=0;i<n;i++){const y=q[1]+6+i*7;TX(rows[i][0],q[0]+6,y,C.YL);const v=String(rows[i][1]);TX(v,q[0]+q[2]-6-TW(v),y,rows[i][2])}}
    const needle=(d,ang,r,c)=>{LN(d.x,d.y,d.x+Math.cos(ang)*r,d.y+Math.sin(ang)*r,c);R(d.x-1,d.y-1,3,3,C.ST)};
    if(k.spd){const d=k.spd;R(d.x-7,d.y+Math.round(d.r*.35),15,7,'#06080e');TC(kts,d.x+.5,d.y+Math.round(d.r*.35)+1,C.GRN);needle(d,2.356+clamp(kts/500,0,1)*4.712,d.r-3,C.IV)}
    if(k.alt){const d=k.alt;R(d.x-9,d.y+Math.round(d.r*.35),19,7,'#06080e');TC(ft,d.x+.5,d.y+Math.round(d.r*.35)+1,C.GRN);needle(d,-1.571+(ft%10000)/10000*6.283,d.r*.5,C.YL);needle(d,-1.571+(ft%1000)/1000*6.283,d.r-3,C.IV)}
    if(k.radar){const q=k.radar,r=(Math.min(q[2],q[3])>>1)-7;radar(q[0]+(q[2]>>1),q[1]+(q[3]>>1),r);TX('RDR',q[0]+6,q[1]+6,C.GRD)}
    // bar gauges: throttle, gun heat, missile reload, G
    {const vals=[h.boost,h.heat/8,h.msl>=4?1:h.mslT/6,h.hull/100],cols=[C.GRN,h.lock?((G.t*6|0)&1?C.RD:C.OR):h.heat>6?C.OR:C.YL,h.msl>=4?C.IV:C.YL,h.hull>60?'#58b0e0':h.hull>30?C.YL:((G.t*6|0)&1?C.RD:C.OR)];
      for(let i=0;i<4;i++){const b=barGeom(k,i),hh2=Math.round(clamp(vals[i],0,1)*b[3]);R(b[0],b[1]+b[3]-hh2,b[2],hh2,cols[i]);for(let y=b[1]+b[3]-3;y>b[1]+b[3]-hh2;y-=3)R(b[0],y,b[2],1,'#06080e')}}
    scanner(...k.si);
    // attitude ball with pitch bars and a bank pointer
    {const r=k.adi.r,x0=k.adi.x,yc=k.adi.y,off=clamp(h.pitch*r*1.5,-r,r);for(let y=-r;y<=r;y++){const w=Math.floor(Math.sqrt(r*r-y*y));for(let x=-w;x<=w;x++){const dg=(x*sr+y*cr)-off;R(x0+x,yc+y,1,1,dg>0?(dg>r*.6?'#6a3420':'#8a4a2c'):(dg<-r*.6?'#1c4a7c':'#2c6a9c'))}}
      for(const a of[-.349,-.1745,.1745,.349]){const o=off-a*r*1.5,wl=Math.abs(a)>.2?5:3,px=x0+o*sr,py=yc+o*cr;if(Math.hypot(px-x0,py-yc)<r-4)LN(px-cr*wl,py+sr*wl,px+cr*wl,py-sr*wl,C.IV)}
      {const hx=Math.sqrt(Math.max(0,r*r-off*off));LN(x0+off*sr-cr*hx,yc+off*cr+sr*hx,x0+off*sr+cr*hx,yc+off*cr-sr*hx,C.IV)}
      R(x0-8,yc,5,1,C.YL);R(x0+4,yc,5,1,C.YL);R(x0-1,yc,3,1,C.YL);R(x0,yc-1,1,1,C.YL);R(x0-sr*(r-2)-1,yc-cr*(r-2)-1,3,3,C.YL)}
    // stores: aircraft plan with missile rails, reload bar, gun heat cells
    {const q=k.sto,x0=q[0]+(q[2]>>1),yc=q[1]+Math.round(q[3]*.42),sm=q[3]<58;if(!sm)TC('STORES',x0,q[1]+6,C.GRD);R(x0-1,yc-10,3,18,C.GRN);R(x0-11,yc-2,23,3,C.GRN);R(x0-7,yc-4,15,2,C.GRN);R(x0-4,yc+6,9,2,C.GRN);R(x0,yc-12,1,2,C.GRN);
      for(let i=0;i<4;i++){const px=x0+[-10,-6,5,9][i],on=i<h.msl,re=i==h.msl&&((G.t*4|0)&1);R(px,yc+2,2,6,on?C.IV:re?C.YL:'#12301c');if(on)R(px,yc+1,2,1,C.OR)}
      TX('MSL '+h.msl,q[0]+6,q[1]+q[3]-19,h.msl?C.GRN:C.RD);if(h.msl<4){const bw=q[2]-18-TW('MSL 0');R(q[0]+10+TW('MSL 0'),q[1]+q[3]-18,bw,3,'#12301c');R(q[0]+10+TW('MSL 0'),q[1]+q[3]-18,bw*h.mslT/6,3,C.YL)}
      TX(h.lock?'HOT':'GUN',q[0]+6,q[1]+q[3]-11,h.lock?C.RD:C.GRD);heatCells(q[0]+20,q[1]+q[3]-11,Math.max(1,Math.floor((q[2]-27)/8)-1),5,false)}
    // switch bank: lamps and levers follow real state
    {const st=[h.boost>.5,h.fireT>0,h.msl>0,G.mlock,G.snd,!G.started],lc=[C.GRN,C.OR,C.IV,C.YL,C.GRN,'#58b0e0'];k.swc.forEach((p,i)=>{R(p[0]-1,p[1]+1,3,1,st[i]?lc[i]:'#181c2c');R(p[0],p[1]+(st[i]?6:9),1,3,C.IV);R(p[0]-1,p[1]+(st[i]?6:11),3,1,C.HI)})}
    // bottom counters
    {const y=k.yb+6,mm=Math.floor(G.t/60),ss=Math.floor(G.t%60),tl='TALLY '+('00000'+G.score).slice(-6),kl='KILLS '+('0'+G.kills).slice(-2),cl='TIME '+('0'+mm).slice(-2)+':'+('0'+ss).slice(-2);TX(tl,k.x0+6,y,C.YL);TX(cl,k.x1-6-TW(cl),y,C.GRN);if(k.w>TW(tl)+TW(cl)+TW(kl)+70)TX(kl,k.x0+14+TW(tl),y,C.IV)}
    // warning lamps
    {const bl=(G.t*6|0)&1,st=[G.mlock?C.YL:G.lockT>0&&bl?C.YL:0,G.mlock&&h.msl?(bl?C.OR:'#7a3010'):0,h.boost>.5?C.GRN:0,h.lock?(bl?C.RD:'#5a1c14'):h.heat>6?C.YL:0,h.low&&bl?C.RD:0];
      k.lamps.forEach((l,i)=>{R(l[0],l[1],l[2],8,st[i]||'#181c2c');TX(l[3],l[0]+2,l[1]+2,st[i]?C.DK:'#3a4260')})}
    // control stick: leans with the steering, trigger lights when firing
    {const bx=cx,by=k.bot+4,gx=bx+h.sx*5,gy=k.bot-10+h.sy*3;LN(bx,by,gx,gy+8,C.ST);LN(bx+1,by,gx+1,gy+8,C.DK);R(gx-3,gy,7,10,C.DK);R(gx-2,gy,5,1,C.ST);R(gx+2,gy+2,2,2,h.fireT>0?C.OR:C.RD);R(gx-3,gy+2,1,3,h.mslCd>0?C.YL:C.ST)}
    X.drawImage(cockGlass,0,0);
    X.globalAlpha=1}
  if(cw<.98){X.globalAlpha=(1-cw)*hudA;const bh_=btnBox()[2],bl=G.touch?HH-bh_-24:HH-22;
    R(3,bl-2,49,21,'rgba(18,18,30,.6)');TX('SPD '+kts,5,bl,C.GRN);TX('ALT '+ft,5,bl+6,C.GRN);TX('HDG '+('00'+hdg).slice(-3),5,bl+12,C.GRN);
    const rx=HW-24,ry=G.touch?HH-bh_-24:HH-24;DISC(rx,ry,21,'rgba(18,18,30,.6)');radar(rx,ry,19);
    const sy_=G.touch?HH-bh_-9:HH-9;
    const hw=Math.min(7,Math.floor((HW-120)/8)),hx=Math.round(HW/2-(hw+1)*4);R(hx-2,sy_-2,(hw+1)*8+3,8,'rgba(18,18,30,.6)');heatCells(hx,sy_,hw,4,false);TC('HEAT',HW/2,sy_-8,h.lock?C.RD:C.GRD);R(hx-23,sy_-2,19,8,'rgba(18,18,30,.6)');for(let i=0;i<4;i++){R(hx-21+i*4,sy_,2,5,i<h.msl?C.IV:(i==h.msl&&((G.t*4|0)&1))?C.YL:'#1c2430')}TC('MSL',hx-14,sy_-8,h.msl?C.GRD:C.RD);{const x2=hx+(hw+1)*8+4,hc=h.hull>60?C.GRN:h.hull>30?C.YL:((G.t*6|0)&1?C.RD:C.OR);R(x2,sy_-2,35,8,'rgba(18,18,30,.6)');R(x2+2,sy_,31,4,'#1c2430');R(x2+2,sy_,Math.round(31*h.hull/100),4,hc);TC('HULL',x2+17,sy_-8,h.hull>30?C.GRD:C.RD)}
    X.globalAlpha=1}
  // top-left: portrait and tally
  X.globalAlpha=hudA;R(2,2,20,20,C.DK);portrait(4,4,1,ex);R(2,22,20,1,C.ST);
  // radio strip: framed speaker portrait with one line of text, driven by game events
  if(radio.t>0){X.globalAlpha=hudA*clamp(radio.t*3,0,1);const tw=TW(radio.text),py=cw>.5?26:HH-(G.touch?btnBox()[2]+52:50),px=cw>.5?3:Math.max(3,Math.round(HW/2-(tw+30)/2)),fc=WHOC[radio.who];
    R(px,py,22,22,C.DK);R(px+1,py+1,20,20,fc);R(px+2,py+2,18,18,'#1c2c44');portrait(px+3,py+3,1,radio.who?((G.t*7|0)&1?'focus':'neutral'):((G.t*7|0)&1?'focus':ex),X,radio.who);
    R(px+23,py+5,tw+8,12,'rgba(18,18,30,.78)');R(px+23,py+5,tw+8,1,fc);TX(WHO[radio.who],px+27,py-1,['#ec6018','#58b0e0','#deac2c','#8cf04a'][radio.who]);TX(radio.text,px+27,py+9,C.IV);X.globalAlpha=hudA}TX('TALLY',25,4,C.IV);TX(('00000'+G.score).slice(-6),25,11,C.YL);{const sl=G.snd?'SOUND ON':G.touch?'SOUND OFF':'M: SOUND OFF',sw=TW(sl);R(HW-sw-8,1,sw+7,11,'rgba(18,18,30,.7)');TX(sl,HW-sw-4,4,G.snd?C.GRN:((G.t*2|0)&1?C.YL:C.IV));const cl=(G.touch?'':'C: ')+TH.name,cw3=TW(cl);R(HW-cw3-8,13,cw3+7,11,'rgba(18,18,30,.7)');TX(cl,HW-cw3-4,16,C.IV)}
  if(G.msgT>0&&((G.t*8|0)&1||G.msgT<1.4))TC(G.msg,HW/2,Math.round(HH*.24),h.lock&&G.msg[0]=='G'?C.OR:C.YL);
  if(h.lock&&G.msgT<=0&&((G.t*4|0)&1))TC('GUNS LOCKED',HW/2,Math.round(HH*.24),C.RD);
  if(G.started&&G.helpT>0&&!G.touch){X.globalAlpha=clamp(G.helpT/2,0,1)*.9;const l1=G.pad?'STICK STEER  LT BURNER  RT GUNS  X MISSILE':'MOUSE STEER  HOLD LEFT BURNER  HOLD RIGHT GUNS',l2=G.pad?'B ROLL  Y VIEW  START SOUND  DPAD DOWN COLOUR':'E MISSILE  CLICK ROLL  SPACE VIEW  C COLOUR  M SOUND';if(TW(l1)<HW-8){R(HW/2-TW(l1)/2-3,25,TW(l1)+6,17,'rgba(18,18,30,.55)');TC(l1,HW/2,28,C.IV);TC(l2,HW/2,35,C.IV)}}
  X.globalAlpha=1;
  if(G.hurtF>.02)R(0,0,HW,HH,'rgba(176,58,36,'+G.hurtF.toFixed(2)+')');
  if(h.inv>0&&h.dead<=0&&((G.t*5|0)&1))TC('SPARE AIRFRAME',HW/2,Math.round(HH*.3),C.GRN);
  // title overlay over the live scene
  if(ta>.01){X.globalAlpha=ta;const s=clamp(Math.floor(HW/58),3,8),y=Math.round(HH*.1);const ny=logo(HW/2,y,s);
    const sub1='INTERCEPTOR PILOT // CAPE FURNACE',sc=TW(sub1,2)<HW-10?2:1;R(HW/2-TW(sub1,sc)/2-3,ny,TW(sub1,sc)+6,5*sc+4,'rgba(18,18,30,.7)');TC(sub1,HW/2,ny+2,C.IV,sc);
    const cs_=HW>520&&HH>330?3:2;castLine(HW/2,ny+5*sc+12,cs_);TX('V1.5',HW-TW('V1.5')-4,HH-9,C.ST);
    if((G.t*2|0)&1){const p1=G.touch?'TAP TO TAKE THE STICK':'CLICK, PRESS A KEY OR USE A CONTROLLER';const py_=G.touch?HH-btnBox()[2]-30:HH-40;R(HW/2-TW(p1)/2-3,py_,TW(p1)+6,9,'rgba(18,18,30,.75)');TC(p1,HW/2,py_+2,C.YL)}
    TC(W.done?'AUTOPILOT ENGAGED':'SURVEYING THE CAPE...',HW/2,(G.touch?HH-btnBox()[2]-30:HH-40)+12,C.GRN);X.globalAlpha=1}}

/* ============================================================
   AUDIO (all synthesised; starts muted)
   ============================================================ */
let AC=null,AU=null;
function initAudio(){if(AC)return;try{AC=new(window.AudioContext||window.webkitAudioContext)()}catch(e){return}
  const n=AC.createBuffer(1,AC.sampleRate*2,AC.sampleRate),d=n.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  const master=AC.createGain();master.gain.value=.9;const comp=AC.createDynamicsCompressor();const an=AC.createAnalyser();an.fftSize=2048;master.connect(comp);comp.connect(an);comp.connect(AC.destination);
  const src=AC.createBufferSource();src.buffer=n;src.loop=true;const lp=AC.createBiquadFilter();lp.type='lowpass';lp.frequency.value=320;const rg=AC.createGain();rg.gain.value=.55;src.connect(lp);lp.connect(rg);rg.connect(master);src.start();
  const o1=AC.createOscillator();o1.type='sawtooth';o1.frequency.value=44;const o2=AC.createOscillator();o2.type='sawtooth';o2.frequency.value=66.5;const og=AC.createGain();og.gain.value=.2;const olp=AC.createBiquadFilter();olp.type='lowpass';olp.frequency.value=700;o1.connect(olp);o2.connect(olp);olp.connect(og);og.connect(master);o1.start();o2.start();
  const wh=AC.createOscillator();wh.type='triangle';wh.frequency.value=1500;const wg=AC.createGain();wg.gain.value=.045;wh.connect(wg);wg.connect(master);wh.start();
  const bs=AC.createBufferSource();bs.buffer=n;bs.loop=true;const bp=AC.createBiquadFilter();bp.type='bandpass';bp.frequency.value=420;bp.Q.value=.6;const bg=AC.createGain();bg.gain.value=0;bs.connect(bp);bp.connect(bg);bg.connect(master);bs.start();
  AU={master,noise:n,lp,rg,o1,o2,wh,wg,bg,bp,an}}
function updAudio(){if(!AU||!G.snd)return;const t=AC.currentTime,s=h.spd/128;AU.lp.frequency.setTargetAtTime(260+s*140+h.boost*400,t,.1);AU.o1.frequency.setTargetAtTime(52+s*14+h.boost*18,t,.1);AU.o2.frequency.setTargetAtTime(79+s*21+h.boost*27,t,.1);AU.wh.frequency.setTargetAtTime(900+s*650+h.boost*500,t,.15);AU.bg.gain.setTargetAtTime(h.boost*.4,t,.08);AU.bp.frequency.setTargetAtTime(380+h.boost*300,t,.2)}
function sfx(k,v){if(!AU||!G.snd)return;const t=AC.currentTime,M=AU.master;
  const nz=(dur,f0,f1,g,type,q)=>{const s=AC.createBufferSource();s.buffer=AU.noise;s.loop=true;const f=AC.createBiquadFilter();f.type=type||'lowpass';f.Q.value=q||.7;f.frequency.setValueAtTime(f0,t);f.frequency.exponentialRampToValueAtTime(Math.max(30,f1),t+dur);const gn=AC.createGain();gn.gain.setValueAtTime(g,t);gn.gain.exponentialRampToValueAtTime(.001,t+dur);s.connect(f);f.connect(gn);gn.connect(M);s.start(t,Math.random());s.stop(t+dur+.05)};
  const tone=(dur,f0,f1,g,type)=>{const o=AC.createOscillator();o.type=type||'sine';o.frequency.setValueAtTime(f0,t);o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);const gn=AC.createGain();gn.gain.setValueAtTime(g,t);gn.gain.exponentialRampToValueAtTime(.001,t+dur);o.connect(gn);gn.connect(M);o.start(t);o.stop(t+dur+.05)};
  if(k=='gun'){nz(.07,2600,500,.5*v,'bandpass',.8);tone(.09,150,55,.5*v,'square')}
  else if(k=='boom'){nz(1.3,900,50,.9*v);tone(1.1,90,28,.8*v);nz(.25,3000,400,.3*v,'bandpass')}
  else if(k=='clang'){for(const r of[1,2.76,5.4])tone(.28,190*r,170*r,.22*v,'square');nz(.12,1800,300,.4*v)}
  else if(k=='hit'){tone(.12,620,300,.2*v,'square');tone(.1,1710,1500,.1*v,'triangle')}
  else if(k=='tick'){nz(.05,3000,900,.2*v,'bandpass',2)}
  else if(k=='ignite'){nz(.6,200,1600,.6*v,'bandpass',.5);tone(.5,60,130,.4*v,'sawtooth')}
  else if(k=='roll'){nz(.6,500,1400,.18*v,'bandpass',1.2)}
  else if(k=='whoosh'){nz(.9,700,2600,.55*v,'bandpass',.6);tone(.5,220,90,.3*v,'sawtooth')}
  else if(k=='beep'){tone(.05,880,880,.14*v,'square')}
  else if(k=='beep2'){tone(.04,1480,1480,.12*v,'square')}
  else if(k=='lock'){tone(.25,220,110,.3*v,'square');tone(.25,330,160,.2*v,'square')}
  else if(k=='ready'){tone(.1,660,660,.15*v,'triangle');tone(.16,990,990,.12*v,'triangle')}}
function toggleSound(){if(!AC)initAudio();if(!AC)return;G.snd=!G.snd;if(G.snd){AC.resume();AU.master.gain.setTargetAtTime(.9,AC.currentTime,.05)}else AU.master.gain.setTargetAtTime(0,AC.currentTime,.03)}

/* ============================================================
   INPUT
   ============================================================ */
const keys={};let mSX=0,mSY=0,kbRoll=false,lDown=0,tId=null,tX=0,tY=0,lastTap=0;
function takeover(){if(!G.started){G.started=true;say(1,'RUSTHAWK, YOU HAVE THE STICK');inp.fire=false;inp.boost=false;inp.roll=false;inp.msl=false;if(RM)G.titleA=0}}
function setView(v){if(v==G.view)return;G.pv=G.vt<.5?G.pv:G.view;G.view=v;G.vt=RM?1:0}
function applyKeys(){const kx=(keys.ArrowRight||keys.KeyD?1:0)-(keys.ArrowLeft||keys.KeyA?1:0),ky=(keys.ArrowDown||keys.KeyS?1:0)-(keys.ArrowUp||keys.KeyW?1:0);
  if(!G.started)return;inp.sx=kx||(G.pad?padX:mSX);inp.sy=ky||(G.pad?padY:mSY);inp.fire=!!(keys.KeyF||keys.mouseR||keys.btnGuns||keys.padFire);inp.boost=!!(keys.mouseL||keys.ShiftLeft||keys.ShiftRight||keys.btnBurn||keys.padBurn)}
/* ---------- gamepad (standard mapping), polled once per frame ----------
   left stick steer (pull back to climb; Y axis flips with the Back/Select button), RT guns, X missile, LT or A afterburner,
   B or RB roll, Y or LB cycle view, Start sound, d-pad left/up/right pick overhead/chase/cockpit */
let padX=0,padY=0,padPrev=[],padInv=false,padOK=true;
function padRumble(v){try{const g=padOK&&[...navigator.getGamepads()].find(g=>g&&g.connected);if(g&&g.vibrationActuator&&!RM)g.vibrationActuator.playEffect('dual-rumble',{duration:160,strongMagnitude:clamp(v,0,1),weakMagnitude:clamp(v*.6,0,1)})}catch(e){}}
function pollPad(){if(!padOK||!navigator.getGamepads)return;let g;try{g=[...navigator.getGamepads()].find(g=>g&&g.connected)}catch(e){padOK=false;return}if(!g)return;
  const dz=v=>{const a=Math.abs(v);return a<.16?0:Math.sign(v)*Math.pow((a-.16)/.84,1.4)},B=i=>!!(g.buttons[i]&&(g.buttons[i].pressed||g.buttons[i].value>.3)),hit=i=>B(i)&&!padPrev[i];
  const x=dz(g.axes[0]||0),y=dz(g.axes[1]||0),any=x||y||g.buttons.some((b,i)=>B(i));
  if(any&&!G.pad){G.pad=true;G.helpT=Math.max(G.helpT,8)}
  if(any)takeover();
  if(G.pad){padX=x;padY=padInv?y:-y;keys.padFire=B(7);if(hit(2))inp.msl=true;keys.padBurn=B(6)||B(0);
    if(hit(1)||hit(5))inp.roll=true;if(hit(3)||hit(4))setView((G.view+1)%3);if(hit(9))toggleSound();if(hit(8)){padInv=!padInv;G.msg=padInv?'STICK: PUSH UP TO CLIMB':'STICK: PULL BACK TO CLIMB';G.msgT=2}
    if(hit(13))setTheme(G.theme+1);if(hit(14))setView(0);if(hit(12))setView(1);if(hit(15))setView(2);applyKeys()}
  for(let i=0;i<g.buttons.length;i++)padPrev[i]=B(i)}
addEventListener('gamepadconnected',()=>{G.msg='CONTROLLER CONNECTED';G.msgT=2.5});
addEventListener('keydown',e=>{if(e.repeat){if(e.code=='Space')e.preventDefault();return}keys[e.code]=true;
  if(e.code=='KeyM'){toggleSound();return}if(e.code=='KeyC'){setTheme(G.theme+1);return}takeover();
  if(e.code=='Space'){e.preventDefault();setView((G.view+1)%3)}else if(e.code=='Digit1')setView(0);else if(e.code=='Digit2')setView(1);else if(e.code=='Digit3')setView(2);else if(e.code=='KeyR')inp.roll=true;else if(e.code=='KeyE'||e.code=='Enter')inp.msl=true;
  if(e.code.startsWith('Arrow'))e.preventDefault();applyKeys()});
addEventListener('keyup',e=>{keys[e.code]=false;applyKeys()});
addEventListener('blur',()=>{for(const k in keys)keys[k]=false;applyKeys()});
addEventListener('contextmenu',e=>e.preventDefault());
function steerFrom(x,y){const m=Math.min(innerWidth,innerHeight)*.42;mSX=clamp((x-innerWidth/2)/m,-1,1);mSY=clamp((y-innerHeight/2)/m,-1,1)}
glc.addEventListener('pointerdown',e=>{e.preventDefault();
  if(e.pointerType=='touch'){if(!G.touch){G.touch=true;cockArt=null;document.getElementById('touch').style.display='block'}takeover();const now=performance.now();if(now-lastTap<300)inp.roll=true;lastTap=now;if(tId===null){tId=e.pointerId;tX=e.clientX;tY=e.clientY;mSX=mSY=0}applyKeys();return}
  if(e.button==0&&e.clientX>innerWidth-150&&e.clientY<34){toggleSound();return}
  if(e.button==0&&e.clientX>innerWidth-150&&e.clientY<64){setTheme(G.theme+1);return}
  G.pad=false;takeover();steerFrom(e.clientX,e.clientY);mBtn(e);try{glc.setPointerCapture(e.pointerId)}catch(_){}applyKeys()});
addEventListener('pointermove',e=>{if(e.pointerType=='touch'){if(e.pointerId===tId){mSX=clamp((e.clientX-tX)/70,-1,1);mSY=clamp((e.clientY-tY)/70,-1,1);applyKeys()}return}if(G.pad&&Math.abs(e.movementX)+Math.abs(e.movementY)>6)G.pad=false;steerFrom(e.clientX,e.clientY);if(G.started)mBtn(e);applyKeys()});
// chorded mouse buttons arrive as pointermove, so button state is always read from e.buttons
function mBtn(e){const l=!!(e.buttons&1),r=!!(e.buttons&2);if(l&&!keys.mouseL)lDown=performance.now();if(!l&&keys.mouseL&&performance.now()-lDown<210)inp.roll=true;keys.mouseL=l;keys.mouseR=r;const m=!!(e.buttons&4);if(m&&!keys.mouseM)inp.msl=true;keys.mouseM=m}
function pUp(e){if(e.pointerType=='touch'){if(e.pointerId===tId){tId=null;mSX=mSY=0;applyKeys()}return}
  mBtn(e);applyKeys()}
addEventListener('pointerup',pUp);addEventListener('pointercancel',pUp);
// on-screen touch buttons, drawn with the bitmap font
function mkBtn(label,css,down,up){const c=document.createElement('canvas'),w=TW(label)+12;c.width=w;c.height=17;const g=c.getContext('2d');R(0,0,w,17,C.DK,g);R(1,1,w-2,15,C.ST2,g);R(1,1,w-2,1,C.ST,g);R(2,2,1,1,C.IV,g);R(w-3,2,1,1,C.IV,g);R(2,14,1,1,C.IV,g);R(w-3,14,1,1,C.IV,g);TX(label,6,6,C.YL,1,g);
  c.style.cssText='height:54px;width:'+(w*54/17)+'px;'+css;const d=e=>{e.preventDefault();e.stopPropagation();takeover();down();applyKeys()},u=e=>{e.preventDefault();if(up)up();applyKeys()};
  c.addEventListener('pointerdown',d);c.addEventListener('pointerup',u);c.addEventListener('pointercancel',u);c.addEventListener('pointerleave',u);document.getElementById('touch').appendChild(c)}
mkBtn('VIEW','left:10px;bottom:74px',()=>setView((G.view+1)%3));
mkBtn('SND','left:10px;bottom:10px',()=>toggleSound());
mkBtn('CLR','left:92px;bottom:10px',()=>setTheme(G.theme+1));
mkBtn('BURNER','right:10px;bottom:74px',()=>{keys.btnBurn=true},()=>{keys.btnBurn=false});
mkBtn('MSL','right:105px;bottom:10px',()=>{inp.msl=true});
mkBtn('GUNS','right:10px;bottom:10px',()=>{keys.btnGuns=true},()=>{keys.btnGuns=false});
if(matchMedia('(hover:none) and (pointer:coarse)').matches){G.touch=true;document.getElementById('touch').style.display='block'}

/* ============================================================
   BOOT: worker, loop, debug hook
   ============================================================ */
function onWorld(m){if(m.type=='grid'){W.H=m.H;W.boxes=m.boxes;W.beams=m.beams;W.feat=m.feat;buildBuckets();buildRoute();initTargets()}
  else if(m.type=='terrain'){W.strips.push(m.verts);if(gl)vTerr.push(mkVAO(m.verts))}
  else if(m.type=='struct'){W.struct=m.verts;if(gl)vStruct=mkVAO(m.verts)}
  else if(m.type=='tex'){W.tex=m.tex;if(gl)upTex()}
  else if(m.type=='done')W.done=true}
function startWorld(){try{const src='const genWorld='+genWorld.toString()+';onmessage=function(){genWorld(function(m,t){postMessage(m,(t||[]).filter(Boolean))})}',w=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})));
    w.onmessage=e=>onWorld(e.data);w.onerror=e=>{errs.push('worker: '+e.message);w.terminate();setTimeout(()=>genWorld(onWorld),0)};w.postMessage(0)}catch(e){setTimeout(()=>genWorld(onWorld),0)}}
let last=0,acc=0,fAvg=16,slowT=0,fastT=0;
function frame(now){requestAnimationFrame(frame);if(G.paused||document.hidden){last=now;return}
  pollPad();let dt=Math.min(.1,(now-last)/1000||0);last=now;acc+=dt;let n=0;while(acc>=STEP&&n<14){sim(STEP);acc-=STEP;n++}if(n==14)acc=0;
  tickFrame(dt);render();updAudio();
  // adaptive internal resolution with hysteresis
  fAvg+=(dt*1000-fAvg)*.05;if(!resLock){if(fAvg>25){slowT+=dt;fastT=0;if(slowT>1.5&&resDrop<3){resDrop++;setRes();slowT=0}}else if(fAvg<14){fastT+=dt;slowT=0;if(fastT>5&&resDrop>0){resDrop--;setRes();fastT=0}}else{slowT=fastT=0}}}
function tickFrame(dt){radio.t-=dt;if(G.started){G.titleA=Math.max(0,G.titleA-dt*1.6);G.helpT-=dt}G.vt=Math.min(1,G.vt+dt/.7)}
addEventListener('resize',resize);addEventListener('orientationchange',()=>setTimeout(resize,60));
try{const t=localStorage.getItem('rusthawk.theme');if(t==='1')setTheme(1,true)}catch(e){}
resize();initGL();startWorld();
window.__game={G,h,inp,W,targets,bullets,parts,missiles,ebul,errs,hurt,get res(){return[RW,RH,HW,HH,baseK,resDrop]},
  step(n){for(let i=0;i<n;i++)sim(STEP)},render(dt){tickFrame(dt||0);render()},setView(v,instant){setView(v);if(instant){G.vt=1;G.pv=v}},
  input(o){takeover();Object.assign(inp,o)},takeover,pause(p){G.paused=p},lockRes(d){resLock=true;resDrop=d||0;setRes()},
  rms(){if(!AU)return-1;const d=new Float32Array(2048);AU.an.getFloatTimeDomainData(d);let q=0;for(const v of d)q+=v*v;return Math.sqrt(q/2048)},get acState(){return AC&&AC.state},setTheme,hAt,topAt,RAD,toggleSound,route:()=>route};
// keep score and view across a republish reload
try{const hot=window.claude&&window.claude.hot;if(hot){hot.snapshot(()=>({score:G.score,view:G.view,theme:G.theme}));hot.ready(d=>{if(d&&d.theme)setTheme(d.theme,true);if(d&&d.score){G.score=d.score|0;G.view=G.pv=(d.view|0)%3}})}}catch(e){}
requestAnimationFrame(frame);
