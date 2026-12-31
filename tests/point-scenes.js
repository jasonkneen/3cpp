export async function measure(T,backend,grab,nodes=false) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(62,1,.25,20);
  camera.position.z=4;
  const ortho=new T.OrthographicCamera(-2,2,2,-2,.25,20);
  ortho.position.z=4;
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute([0,0,0],3));
  const m=new T.PointsMaterial({size:4});
  const point=new T.Points(g,m);
  scene.add(point);
  const values={};
  function read(name,view=camera) {
    r.render(scene,view);
    const data=grab(r,64);
    const at=(x,y)=>data.slice((64*y+x)*4,(64*y+x)*4+3);
    let width=0;
    for (let x=0;x<64;x++) width+=+at(x,32).some(v=>v>0);
    values[name]=[width];
    return at;
  }
  function probe(tag,at) {
    for (const [name,x,y] of [["TL",24,24],["TR",40,24],["BL",24,40],["BR",40,40]])
      values[tag+name]=at(x,y);
  }
  if (nodes) {
    const S=T.TSL, node=new T.PointsNodeMaterial();
    node.sizeNode=S.uniform(4);
    node.fragmentNode=S.vec4(S.pointUV,S.float(S.vertexIndex).mul(.5),1);
    point.material=node;
    probe("uv",read("node"));
    node.sizeNode.value=2;
    read("smaller");
    node.dispose();
  } else {
    read("near");
    point.position.z=-4;
    read("far");
    read("ortho",ortho);
    m.sizeAttenuation=false;
    m.needsUpdate=true;
    read("fixed");
    m.size=32;
    const data=new Uint8Array([255,0,0,255,0,255,0,255,0,0,255,255,255,255,0,255]);
    const map=new T.DataTexture(data,2,2);
    map.needsUpdate=true;
    m.map=map;
    m.needsUpdate=true;
    probe("map",read("mapped"));
    map.repeat.set(.4,.4);
    map.offset.set(.5,0);
    probe("shift",read("shifted"));
    map.dispose();
    m.map=null;
    m.alphaMap=new T.DataTexture(data,2,2);
    m.alphaMap.needsUpdate=true;
    m.alphaTest=.5;
    m.needsUpdate=true;
    probe("mask",read("masked"));
    m.alphaMap.dispose();
    m.alphaMap=null;
    m.alphaTest=0;
    m.size=8;
    m.needsUpdate=true;
    r.setPixelRatio(2);
    r.setSize(32,32);
    read("retina");
  }
  g.dispose(); m.dispose(); r.dispose();
  return values;
}
export const nodePoints=(T,backend,grab)=>measure(T,backend,grab,true);
