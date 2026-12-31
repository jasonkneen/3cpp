async function render(T,backend,grab,nodes) {
  const renderer = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await renderer.init?.();
  renderer.setSize(32,32);
  renderer.outputColorSpace = T.LinearSRGBColorSpace;
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,20);
  const perspective = new T.PerspectiveCamera(50,1,.1,20);
  camera.position.z = perspective.position.z = 2;
  const Material = nodes ? T.MeshPhongNodeMaterial : T.MeshPhongMaterial;
  const m = new Material({color:0x816545,shininess:14,specular:0x534735});
  const mesh = new T.Mesh(new T.PlaneGeometry(2,2),m);
  const sun = new T.DirectionalLight(0xffd0ef,2.1);
  const fill = new T.PointLight(0x70a8ff,4.5,6,2);
  const ambient = new T.AmbientLight(0xd0ffee,.8);
  const scene = new T.Scene().add(mesh,sun);
  const values = {};
  function sample(key,view=camera,x=16) {
    renderer.render(scene,view);
    const at = 4*(32*16+x);
    values[key] = grab(renderer,32).slice(at,at+3);
  }
  sun.position.set(0,0,1);
  sample("front");
  sun.position.set(1,.4,2);
  sample("angled");
  sample("orthoEdge",camera,26);
  sample("perspectiveEdge",perspective,26);
  m.shininess = 60;
  m.specular.setRGB(.026,.16,.055);
  sample("narrow");
  fill.position.set(-.7,0,1.2);
  scene.add(fill,ambient);
  sample("fill");
  const tex = new T.DataTexture(new Uint8Array([42,150,66,255,195,21,248,255]),2,1);
  tex.needsUpdate = true;
  m.specularMap = tex;
  m.needsUpdate = true;
  sample("masked");
  tex.offset.x = -.25;
  sample("shifted");
  m.emissiveMap = tex;
  m.emissive.setRGB(.23,.16,.08);
  m.aoMap = tex;
  m.aoMapIntensity = .7;
  m.map = tex;
  m.needsUpdate = true;
  sample("packed");
  if (nodes) {
    m.shininessNode = T.TSL.uniform(7);
    m.specularNode = T.TSL.uniform(new T.Color(.15,.005,.36));
    m.needsUpdate = true;
    sample("nodes");
    m.shininessNode.value = 44;
    m.specularNode.value.setRGB(.6,.2,.01);
    sample("nodeEdit");
  }
  scene.remove(sun,fill);
  sample("ambient");
  scene.remove(ambient);
  sample("emissive");
  renderer.dispose();
  return values;
}
export const measure = (T,backend,grab) => render(T,backend,grab,false);
export const nodePhong = (T,backend,grab) => render(T,backend,grab,true);
