export const measure=(T,backend,grab)=>render(T,backend,grab,false);
export const classic=(T,backend,grab)=>render(T,backend,grab,true);
async function render(T,backend,grab,classic) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene();
  const ortho=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  ortho.position.z=3;
  const g=new T.LineGeometry().setPositions([-.75,0,0,0,0,0,.75,0,0]);
  const Class=classic ? T.LineMaterial : T.Line2NodeMaterial;
  const m=new Class({color:new T.Color(1,.5,.25),linewidth:8,alphaToCoverage:false});
  const line=new T.Line2(g,m);
  line.computeLineDistances();
  scene.add(line);
  const results={};
  const attr=g.attributes;
  results.data=[g.instanceCount,attr.position.count,g.index.count,attr.instanceStart.count,
    attr.instanceEnd.count,+(attr.instanceStart.data===attr.instanceEnd.data),
    ...Array.from(attr.instanceDistanceStart.data.array,x=>Math.round(x*100))];
  function test(key,camera=ortho) {
    r.inspector?.nodeFrame.update();
    r.render(scene,camera);
    const bytes=grab(r,64);
    const color=(x,y=32)=>bytes.slice(4*(64*y+x),4*(64*y+x)+3);
    const coverage=bytes.reduce((n,v,i)=>n+ +(i%4===0 && v>0),0);
    results[key]=[coverage,...color(4),...color(12),...color(32),...color(52),...color(58,29)];
  }
  test("solid");
  m.linewidth=4;
  test("narrow");
  m.worldUnits=true;
  m.linewidth=.25;
  test("world");
  m.dashed=true;
  m.dashSize=.25;
  m.gapSize=.125;
  test("worldDash");
  m.worldUnits=false;
  m.linewidth=8;
  test("dash");
  if (classic) {
    m.dashOffset=.125;
    m.dashScale=2;
  } else {
    m.offsetNode=T.TSL.float(.125);
    m.dashScaleNode=T.TSL.float(2);
  }
  m.needsUpdate=true;
  test("shift");
  m.dashed=false;
  g.setColors([1,.25,0,1,1,0,1,0,1]);
  m.vertexColors=true;
  m.needsUpdate=true;
  test("gradient");
  if (classic) m.color.setRGB(.5,.75,1);
  else m.colorNode=T.TSL.vec3(.5,.75,1);
  m.needsUpdate=true;
  test("tint");
  const p=new T.PerspectiveCamera(60,1,.1,20);
  p.position.z=2;
  test("perspective",p);
  m.worldUnits=true;
  m.linewidth=.25;
  test("worldPerspective",p);
  m.worldUnits=false;
  m.linewidth=8;
  test("restored");
  const ray=new T.Raycaster();
  const hits=[];
  for (const y of [0,.1,.2]) {
    ray.setFromCamera(new T.Vector2(-.25,y),ortho);
    const hit=ray.intersectObject(line);
    hits.push(hit.length,...hit.flatMap(x=>[x.faceIndex,Math.round(x.distance*100),Math.round(x.pointOnLine.x*100)]));
  }
  results.hits=hits;
  g.dispose();m.dispose();r.dispose();
  return results;
}
