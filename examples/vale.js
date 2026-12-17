import * as T from "three";
const { sin, cos, hypot } = Math;
export function height(x, z) {
  const r = hypot(x, z + 35),
    ridge = Math.max(0, Math.min(1, (r - 83) / 36));
  return (
    0.085 * sin(x * 1.25 + z * 0.87) * cos(z * 0.68) +
    0.08 * sin(z * 1.54 + x * 0.31) +
    0.56 * sin(x * 0.12) * sin(z * 0.09) +
    0.22 * cos(x * 0.19 + z * 0.15) +
    ridge *
      (18 +
        6 * sin(x * 0.16 + z * 0.1) +
        5 * cos(z * 0.2 - x * 0.09) +
        3 * sin(z * 0.56 + x * 0.3) +
        sin(x * 1.7 + z * 1.2))
  );
}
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
export function surfaceQuery(p, o) {
  const { x, y, z } = p,
    h = groundHeight(x, z);
  o.normal
    .set(
      height(x - 2, z) - height(x + 2, z),
      4,
      height(x, z - 2) - height(x, z + 2),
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
function paint(geometry, uniforms, fragment) {
  return new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms,
      vertexShader: `varying vec3 point;
void main(){point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: "varying vec3 point;\n" + noise + fragment,
    }),
  );
}
export function addVale(scene, camera, view) {
  const sky = paint(
    new T.SphereGeometry(420, 48, 32),
    {},
    `
void main(){
 vec3 ray=normalize(point);
 vec2 p=vec2(atan(ray.x,-ray.z),asin(ray.y));
 vec3 col=mix(vec3(1.,.755,.56),vec3(.49,.34,.5),smoothstep(-.02,.33,p.y));
 col=mix(col,vec3(.045,.079,.19),smoothstep(.18,.64,p.y));
 col+=.09*(fb(p*vec2(5.,42.))-.4);
 col+=smoothstep(.994,1.,hash(floor(p*360.)))*smoothstep(.16,.5,p.y);
 vec2 q=p-vec2(-.32,.293);q=mat2(.96,-.28,.28,.96)*q;
 float r=length(q),ring=length(q*vec2(1.,5.));
 col+=vec3(.31,.54,.72)*exp(-abs(r-.19)*43.);
 if(r<.19){
 float b=fb(q*vec2(12.,160.)+.8*fb(q*12.));
 vec3 norm=vec3(q/.19,sqrt(1.-r*r/.0361));
 float lit=smoothstep(-.1,.5,dot(norm,normalize(vec3(-.85,.55,-.2))));
 vec3 planet=mix(vec3(.11,.13,.27),mix(vec3(.12,.54,.71),vec3(.87,.96,1.),b),lit);
 col=mix(col,planet+pow(r/.19,8.)*vec3(.22,.44,.5),smoothstep(.04,.38,p.y));
 }
 if(ring>.234&&ring<.38&&(r>.19||q.y<0.)){
 col=mix(col,vec3(1.,.9,.75),(.28+.38*n(vec2(ring*530.)))*(1.-smoothstep(.32,.38,ring))*(1.-smoothstep(.001,.004,abs(ring-.3))*.48));}
 gl_FragColor=vec4(col,1.);
}`,
  );
  scene.add(sky);
  const verts = [],
    indices = [];
  for (let j = 0; j <= 320; j++)
    for (let i = 0; i <= 320; i++) {
      const x = i - 160,
        z = j - 195,
        k = j * 321 + i;
      verts.push(x, height(x, z), z);
      if (i * j) indices.push(k - 322, k - 1, k, k - 322, k, k - 321);
    }
  let seed = 321;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4200; i++) {
    const x = random() * 210 - 105,
      z = random() * 210 - 140,
      y = height(x, z),
      size = 0.06 + random() ** 5 * 0.9;
    if (hypot(x, z) < 7) continue;
    const k = verts.length / 3;
    verts.push(x, y + size * 0.72, z);
    for (let j = 0; j < 6; j++) {
      const a = (j * Math.PI) / 3 + i,
        s = size * (0.6 + random() * 0.6);
      verts.push(x + cos(a) * s, y - size * 0.13, z + sin(a) * s * 0.7);
      indices.push(k, k + 1 + ((j + 1) % 6), k + 1 + j);
    }
  }
  const ground = new T.BufferGeometry();
  ground.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  ground.setIndex(indices);
  scene.add(
    paint(
      ground,
      {
        eye: { value: camera.position },
        car: { value: view.roverPosition },
        walker: { value: view.evaPosition },
        heading: { value: view.roverForward },
      },
      `
uniform vec3 eye;
uniform vec3 car;
uniform vec3 walker;
uniform vec3 heading;
void main(){
 vec2 p=point.xz;
 vec3 norm=normalize(cross(dFdx(point),dFdy(point)));
 float grain=fb(p*1.1),s=fb(p*.14);
 float light=max(0.,dot(norm,normalize(vec3(-1.,.72,-.4))));
 vec3 sand=mix(vec3(.62,.28,.21),vec3(1.,.68,.43),.66*s+.34*grain);
 sand+=.021*sin(p.y*31.+grain*7.+p.x*8.)+.062*(hash(floor(p*50.))-.5);
 float cliff=smoothstep(.05,.27,1.-norm.y);
 vec3 rock=mix(vec3(.29,.15,.17),vec3(.68,.34,.23),grain+.14*sin(point.y*6.+s*5.));
 vec3 col=mix(sand,rock,cliff)*(.55+.79*light)+vec3(.075,.056,.11);
 vec2 v=p-car.xz;
 vec2 local=vec2(dot(v,heading.xz),dot(v,vec2(-heading.z,heading.x)))/vec2(2.95,1.7);
 vec2 tyre=abs(local*vec2(2.95,1.7));
 tyre=vec2(min(tyre.x,abs(tyre.x-1.72)),tyre.y-1.48);
 col*=.28+.72*smoothstep(.08,.55,length(tyre*vec2(.74,1.2)));
 col*=.38+.62*smoothstep(.18,1.24,length(local));
 col*=1.-.48*(1.-smoothstep(.12,.82,length(p-walker.xz)))*step(.1,walker.y-point.y);
 float d=distance(point,eye);
 gl_FragColor=vec4(mix(col,vec3(1.,.735,.59),smoothstep(12.,184.,d)*.93),1.);
}`,
    ),
  );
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
  return () => {
    sky.position.copy(camera.position);
    markers.forEach((m, i) => (m.visible = !view.surveySites[i].collected));
  };
}
