import { shipShadow } from "./shadows.js";
import { addRocks } from "./rocks.js";
import * as T from "three";
const { sin, cos, hypot } = Math;
import { height, terrainGrid, terrainVertex, globe } from "./planet.js";
// Interpolate the same diagonal split as the indexed terrain mesh.
export function groundHeight(x, z) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = x - i,
    v = z - j;
  return (
    (1 - Math.max(u, v)) * height(i, j) +
    Math.min(u, v) * height(i + 1, j + 1) +
    (u > v ? (u - v) * height(i + 1, j) : (v - u) * height(i, j + 1))
  );
}
export function surfaceQuery(p, o, options) {
  const e = options?.normalEps === undefined ? 2 : 0.15;
  const { x, y, z } = p,
    h = groundHeight(x, z);
  o.normal
    .set(
      groundHeight(x - e, z) - groundHeight(x + e, z),
      2 * e,
      groundHeight(x, z - e) - groundHeight(x, z + e),
    )
    .normalize();
  o.direction.copy(o.normal);
  o.surfacePosition.set(x, h, z);
  o.altitude = y - h;
  return o;
}
const noise = `
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);}
float fb(vec2 p){return .54*n(p)+.26*n(p*2.09)+.13*n(p*4.17)+.07*n(p*8.2);}
`;
function paint(geometry, uniforms, fragment, vertex) {
  return new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms,
      vertexShader:
        vertex ??
        `varying vec3 point;
void main(){point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: "varying vec3 point;\n" + noise + fragment,
    }),
  );
}
export function addVale(scene, camera, view, ship, renderer, key) {
  const shadow = shipShadow(renderer, ship, key);
  const car = new T.Vector3(),
    walker = new T.Vector3();
  const sky = paint(
    new T.SphereGeometry(41000, 64, 48),
    { eye: { value: camera.position }, ...globe },
    `
uniform vec3 eye;
uniform vec3 east;
uniform vec3 zenith;
uniform vec3 south;
void main(){
 vec3 ray=normalize(point);
 vec3 stars=mat3(east,zenith,south)*ray;
 vec2 p=vec2(atan(stars.x,-stars.z),asin(stars.y));
 float space=smoothstep(70.,1250.,eye.y);
 float elevation=asin(ray.y)+acos(5200./max(5200.,5200.+eye.y));
 vec3 col=mix(vec3(1.,.755,.56),vec3(.49,.34,.5),smoothstep(-.02,.33,elevation));
 col=mix(col,vec3(.045,.079,.19),smoothstep(.18,.64,elevation));
 col+=.09*(fb(p*vec2(5.,42.))-.4);
 col=mix(col,vec3(.012,.02,.063)+vec3(.18,.09,.23)*pow(fb(p*vec2(3.,8.)),3.),space);
 col+=vec3(.37,.66,1.)*space*exp(-50.*abs(elevation));
 col+=smoothstep(.994,1.,hash(floor(p*360.)))*max(space,smoothstep(.16,.5,elevation));
 vec2 q=p-vec2(-.32,.293);q=mat2(.96,-.28,.28,.96)*q;
 float r=length(q),ring=length(q*vec2(1.,5.));
 col+=vec3(.31,.54,.72)*exp(-abs(r-.19)*43.);
 if(r<.19){
 float b=fb(q*vec2(12.,160.)+.8*fb(q*12.));
 vec3 norm=vec3(q/.19,sqrt(1.-r*r/.0361));
 float lit=smoothstep(-.1,.5,dot(norm,normalize(vec3(-.85,.55,-.2))));
 vec3 planet=mix(vec3(.11,.13,.27),mix(vec3(.12,.54,.71),vec3(.87,.96,1.),b),lit);
 col=mix(col,planet+pow(r/.19,8.)*vec3(.22,.44,.5),max(space,smoothstep(.04,.38,elevation)));
 }
 if(ring>.234&&ring<.38&&(r>.19||q.y<0.)){
 col=mix(col,vec3(1.,.9,.75),(.28+.38*n(vec2(ring*530.)))*(1.-smoothstep(.32,.38,ring))*(1.-smoothstep(.001,.004,abs(ring-.3))*.48));}
 gl_FragColor=vec4(col,1.);
}`,
  );
  scene.add(sky);
  sky.frustumCulled = false;
  const { verts, indices } = terrainGrid();
  const updateRocks = addRocks(scene, camera);
  const ground = new T.BufferGeometry();
  ground.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  ground.setIndex(indices);
  const terrain = paint(
    ground,
    {
      ...globe,
      shipPos: { value: ship.position },
      eye: { value: camera.position },
      car: { value: car },
      walker: { value: walker },
      heading: { value: view.roverForward },
    },
    `
uniform vec3 eye;
varying vec3 world;
uniform vec3 shipPos;
uniform vec3 car;
uniform vec3 walker;
uniform vec3 heading;
void main(){
 vec2 p=world.xz;
 vec3 norm=normalize(cross(dFdx(point),dFdy(point)));
 float grain=fb(p*1.1),s=fb(p*.14);
 float light=max(0.,dot(norm,normalize(vec3(-1.,.72,-.4))));
 vec3 sand=mix(vec3(.62,.28,.21),vec3(1.,.68,.43),.66*s+.34*grain);
 sand+=.021*sin(p.y*31.+grain*7.+p.x*8.)+.062*(hash(floor(p*50.))-.5);
 float cliff=smoothstep(.05,.27,1.-norm.y);
 vec3 rock=mix(vec3(.29,.15,.17),vec3(.68,.34,.23),grain+.14*sin(point.y*6.+s*5.));
 vec3 col=mix(sand,rock,cliff)*(.55+.79*light)+vec3(.075,.056,.11);
 vec2 v=point.xz-car.xz;
 vec2 local=vec2(dot(v,heading.xz),dot(v,vec2(-heading.z,heading.x)))/vec2(2.95,1.7);
 vec2 tyre=abs(local*vec2(2.95,1.7));
 tyre=vec2(min(tyre.x,abs(tyre.x-1.72)),tyre.y-1.48);
 col*=.28+.72*smoothstep(.08,.55,length(tyre*vec2(.74,1.2)));
 col*=.38+.62*smoothstep(.18,1.24,length(local));
 col*=1.-.48*(1.-smoothstep(.12,.82,length(point.xz-walker.xz)))*step(.025,walker.y-point.y);
 float d=distance(point,eye);
 vec3 sunlight=normalize(vec3(-5.,7.,-3.));
 vec3 ax=normalize(cross(vec3(0.,1.,0.),sunlight));
 vec3 rel=point-shipPos;
 vec2 shadowUV=.5+vec2(dot(ax,rel),dot(cross(sunlight,ax),rel))/20.;
 if(all(lessThan(abs(shadowUV-.5),vec2(.5)))&&dot(rel,sunlight)<0.){
 float occlusion=0.;
 float spread=.002+max(0.,-dot(rel,sunlight))*.00028;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)
 occlusion+=texture(baseMap,shadowUV+vec2(i,j)*spread).r;
 col*=1.-.57*occlusion/9.*(1.-smoothstep(45.,155.,length(rel)));
 }
 float space=smoothstep(80.,1600.,eye.y);
 vec3 globeNormal=normalize(point+vec3(0.,5200.,0.));
 float day=dot(globeNormal,normalize(vec3(-1.,.46,-.48)));
 float terrain=.52*fb(world.xz*.0027)+.26*fb(world.yx*.004)+.22*fb(world.zy*.008);
 float density=.5*fb(world.zx*.0013)+.5*fb(world.zy*.0018);
 vec3 rusty=mix(vec3(.44,.135,.11),vec3(1.,.70,.43),terrain);
 rusty+=.064*sin(length(point+vec3(0.,5200.,0.))*.058);
 rusty=mix(rusty,vec3(.99,.86,.71),smoothstep(.57,.8,density));
 rusty*=.19+.86*smoothstep(-.24,.72,day)+.2*light;
 float edge=pow(1.-max(0.,dot(globeNormal,normalize(eye-point))),4.);
 rusty=mix(rusty,vec3(.44,.74,1.),edge*.81);
 col=mix(col,vec3(1.,.735,.59),smoothstep(12.,184.+max(0.,eye.y)*3.,d)*.93);
 gl_FragColor=vec4(mix(col,rusty,space),1.);
}`,
    terrainVertex,
  );
  terrain.material.map = shadow.texture;
  scene.add(terrain);
  const markers = view.surveySites.map((site) => {
    const group = new T.Group();
    group.position.copy(site.position);
    const mat = new T.MeshBasicMaterial({ color: 0x67ffed });
    for (let j = -1; j < 2; j++) {
      const shard = new T.Mesh(new T.OctahedronGeometry(0.52), mat);
      shard.scale.y = j ? 1.8 : 3;
      shard.position.set(j * 0.63, j ? 0.6 : 1.2, 0);
      shard.rotation.z = -j * 0.47;
      group.add(shard);
    }
    scene.add(group);
    return group;
  });
  return (flying = false) => {
    sky.position.copy(camera.position);
    updateRocks();
    shadow.update(camera);
    if (flying) car.setScalar(1e5);
    else car.copy(view.roverPosition);
    if (flying || view.mode !== "eva") walker.setScalar(1e5);
    else walker.copy(view.evaPosition);
    markers.forEach((m, i) => {
      m.visible = !flying && !view.surveySites[i].collected;
      m.position.copy(view.surveySites[i].position);
    });
  };
}
