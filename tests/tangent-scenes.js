export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, {vec2,vec3,vec4}=S;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.25,10);
  camera.position.set(1.2,.2,3);
  camera.lookAt(0,0,0);
  const m=new T.MeshBasicNodeMaterial({side:T.DoubleSide});
  m.refractionRatio=.75;
  const geometry=new T.PlaneGeometry(6,6);
  const mesh=new T.Mesh(geometry,m);
  mesh.rotation.set(.27,-.13,.17);
  const scene=new T.Scene().add(mesh);
  const values={};
  const pack=v=>v.mul(.5).add(.5);
  const probes=[
    ["tangent",pack(S.tangentView)],["bitangent",pack(S.bitangentView)],
    ["frameT",pack(S.tangentViewFrame)],["frameB",pack(S.bitangentViewFrame)],
    ["normal",pack(S.normalFlat)],
    ["parallax",vec3(S.parallaxUV(vec2(.5),.4).xy,S.parallaxDirection.z)],
    ["reflect",pack(S.reflectView)],["refract",pack(S.refractView)],
    ["worldReflection",pack(S.reflectVector)],["worldRefraction",pack(S.refractVector)],
    ["map",pack(S.normalMap(vec3(.8,.6,1)))],
    ["color",S.vertexColor().rgb],["second",S.vertexColor(1).rgb],
    ["facing",vec3(S.float(S.frontFacing),pack(S.faceDirection),S.vertexColor().a)],
    ["noise",vec3(...[.1,1,9].map(t=>S.triNoise3D(vec3(-.26,.12,.83),S.float(1.3),S.float(t))))],
  ];
  function set(nodes) {
    let output=nodes.at(-1)[1];
    for (let i=nodes.length-2;i>=0;i--)
      output=S.screenUV.x.lessThan((i+1)/16).select(nodes[i][1],output);
    m.fragmentNode=vec4(output,1);
    m.needsUpdate=true;
  }
  function read(tag,nodes) {
    r.render(scene,camera);
    const data=grab(r,64);
    nodes.forEach(([name],i)=>{
      const k=4*(32*64+4*i+2);
      values[tag+name]=data.slice(k,k+3);
    });
  }
  set(probes);
  read("",probes);
  const authored=geometry.clone();
  function attribute(name,values) {
    authored.setAttribute(name,new T.Float32BufferAttribute(Array(4).fill(values).flat(),values.length));
  }
  attribute("tangent",[0,1,0,-1]);
  attribute("color",[.8,.25,.5,.375]);
  attribute("color1",[.25,.75,.125]);
  mesh.geometry=authored;
  read("attr",probes);
  mesh.geometry=geometry;
  read("again",probes);
  mesh.geometry=authored;
  const basis=[
    ["localT",pack(S.tangentLocal)],["localB",pack(S.bitangentLocal)],
    ["sign",pack(vec3(S.tangentGeometry.xy,S.tangentGeometry.w))],
    ["geometryB",pack(S.bitangentGeometry)],["worldT",pack(S.tangentWorld)],
  ];
  set(basis);
  read("",basis);
  // r187's getBitangent() shares the first result between coordinate
  // spaces within a graph. Evaluate the world-space value independently.
  const world=[["worldB",pack(S.bitangentWorld)]];
  set(world);
  read("",world);
  mesh.rotation.y+=Math.PI;
  const back=[probes[0],probes[1],probes[4],probes[13]];
  set(back);
  read("back",back);
  mesh.rotation.y-=Math.PI;
  const physical=new T.MeshPhysicalNodeMaterial({roughness:.3,anisotropy:.8,anisotropyRotation:.7});
  physical.outputNode=vec4(pack(S.bentNormalView),1);
  mesh.material=physical;
  read("",[["bent"]]);
  physical.dispose();
  m.dispose(); geometry.dispose(); authored.dispose(); r.dispose();
  return values;
}
