export async function measure(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z = 3;
  const scene = new T.Scene();
  const geometry = new T.PlaneGeometry(2,2);
  const mesh = new T.Mesh(geometry);
  const light = new T.DirectionalLight(0xffefd0,3.2);
  light.position.set(.42,.21,1);
  scene.add(mesh,light,new T.AmbientLight(0xc4d2ff,.77));
  const texture = (bytes,n=4) => {
    const t = new T.DataTexture(new Uint8Array(bytes),bytes.length/n,1,n===2 ? T.RGFormat : T.RGBAFormat);
    t.needsUpdate = true;
    return t;
  };
  const shared = texture([62,91,190,128]), incline = texture([175,145,239,255]);
  const values = {};
  function sample(name,m,x=16) {
    if (m) mesh.material=m;
    r.render(scene,view);
    const at=4*(32*16+x);
    values[name]=grab(r,32).slice(at,at+3);
  }
  const physical = opts=>new T.MeshPhysicalMaterial({color:0x9b8255,metalness:.05,roughness:.48,...opts});
  sample("reference",physical());
  sample("roughDiffuse",physical({diffuseRoughness:.85}));
  sample("roughPacked",physical({diffuseRoughness:.95,diffuseRoughnessMap:shared}));
  sample("coating",physical({clearcoat:1,clearcoatRoughness:.8,clearcoatMap:shared,clearcoatRoughnessMap:shared}));
  sample("coatNormal",physical({clearcoat:1,clearcoatRoughness:.42,clearcoatNormalMap:incline,
    clearcoatNormalScale:new T.Vector2(.55,.8)}));
  sample("tinted",physical({specularColorMap:shared,specularIntensityMap:shared}));
  sample("film",physical({iridescence:.85,iridescenceIOR:1.5,iridescenceMap:shared,
    iridescenceThicknessMap:shared,iridescenceThicknessMinimum:60,iridescenceThicknessMaximum:390}));
  sample("fabric",physical({sheen:1,sheenColor:0xff8142,sheenRoughness:.9,sheenColorMap:shared,sheenRoughnessMap:shared}));
  sample("brushed",physical({anisotropy:.95,anisotropyRotation:.68,anisotropyMap:shared}));
  sample("mixed",physical({specularColorMap:shared,specularIntensityMap:shared,clearcoat:.95,
    clearcoatMap:shared,clearcoatRoughness:.8,clearcoatRoughnessMap:shared,normalMap:incline,aoMap:shared,
    roughnessMap:texture([128,196,128,255]),metalnessMap:shared,emissive:0x332655,
    emissiveMap:texture([72,151,239,255]),lightMap:texture([212,13,27,255]),lightMapIntensity:.72}));
  sample("baked",new T.MeshLambertMaterial({color:0x978352,lightMap:shared,lightMapIntensity:2}));
  sample("basicBaked",new T.MeshBasicMaterial({color:0x978352,lightMap:shared,lightMapIntensity:2,aoMap:shared}));
  sample("normal",new T.MeshNormalMaterial({normalMap:incline}));
  // r187 declares its packed-normal helper on standard and physical materials.
  sample("packedRG",physical({normalMap:texture([175,145],2)}));
  mesh.rotation.z = Math.PI/2;
  sample("objectSpace",new T.MeshNormalMaterial({normalMap:incline,normalMapType:T.ObjectSpaceNormalMap,normalScale:new T.Vector2(0,0)}));
  mesh.rotation.z=0;
  const ramp = texture(Array.from({length:32},(_,i)=>[i*8,0,0,255]).flat());
  const bump = new T.MeshNormalMaterial({bumpMap:ramp,bumpScale:15});
  sample("bump",bump);
  bump.bumpScale=-6;
  sample("invertedBump");
  const alt = geometry.attributes.uv.clone();
  for (let i=0;i<alt.count;i++) alt.setX(i,1-alt.getX(i));
  geometry.setAttribute("uv1",alt);
  const other = texture([242,16,27,255,14,229,47,255]);
  other.channel=1;
  sample("secondUV",new T.MeshBasicMaterial({map:other}),6);
  sample("alphaTest",new T.MeshBasicMaterial({alphaMap:other,alphaTest:.6}),25);
  r.dispose();
  return values;
}
