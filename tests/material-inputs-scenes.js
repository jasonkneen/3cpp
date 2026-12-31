export async function measure(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 3;
  const m = new T.MeshPhysicalNodeMaterial();
  const S = T.TSL, mesh = new T.Mesh(new T.PlaneGeometry(2,2),m);
  const scene = new T.Scene().add(mesh);
  const tex = new T.DataTexture(new Uint8Array([64,128,192,224]),1,1);
  tex.needsUpdate = true;
  Object.assign(m,{
    color:new T.Color(.65,.45,.2),map:tex,roughness:.8,metalness:.4,aoMapIntensity:.75,
    aoMap:tex,roughnessMap:tex,metalnessMap:tex,opacity:.9,alphaTest:0,
    clearcoat:.8,clearcoatRoughness:.4,clearcoatMap:tex,clearcoatRoughnessMap:tex,
    sheen:.5,sheenColor:new T.Color(.6,.4,.2),sheenRoughness:.3,
    specularIntensity:.7,specularColor:new T.Color(.9,.55,.2),specularIntensityMap:tex,
    specularColorMap:tex,iridescenceIOR:1.3,iridescence:.45,iridescenceThicknessMap:tex,
    iridescenceThicknessMinimum:80,iridescenceThicknessMaximum:320,ior:1.6,thickness:.5,thicknessMap:tex,
    attenuationColor:new T.Color(.3,.2,.1),emissive:new T.Color(.3,.5,.1),emissiveIntensity:1.4,
    anisotropy:.4,anisotropyRotation:Math.PI/3,emissiveMap:tex,
  });
  m.outputColorTransform=false;
  const values = {};
  function read(node,names) {
    let color = node.at(-1);
    for (let j=node.length-2;j>=0;--j)
      color=S.uv().x.lessThan((j+1)/4).select(node[j],color);
    m.fragmentNode=S.vec4(color,1);
    m.needsUpdate=true;
    const render = suffix=>{
      r.render(scene,camera);
      const pixels=grab(r,32);
      names.forEach((key,j)=>{
        const at = 4*(32*16+8*j+4);
        values[key+suffix]=pixels.slice(at,at+3);
      });
    };
    render("");
    return render;
  }
  const again=read([
    S.vec3(S.materialAO,S.materialRoughness,S.materialMetalness),
    S.materialColor.rgb,S.materialEmissive.rgb,
    S.vec3(S.materialOpacity,S.materialAlphaTest,S.materialThickness),
  ],["orm","color","emission","surface"]);
  m.roughness=.2; m.aoMapIntensity=.5; m.emissiveIntensity=.8; m.opacity=.7;
  m.color.setRGB(.18,.3,.71);
  again("Changed");
  read([
    S.vec3(S.materialClearcoat,S.materialClearcoatRoughness,S.materialIOR.div(2)),
    S.vec3(S.materialIridescence,S.materialIridescenceIOR.div(2),S.materialIridescenceThickness.div(400)),
    S.materialSheen,S.vec3(S.materialSheenRoughness,S.materialSpecularIntensity,S.materialThickness),
  ],["coat","film","sheen","factors"]);
  read([
    S.vec3(S.materialSpecularColor),S.vec3(S.materialAttenuationColor),
    S.vec3(S.materialAnisotropy,S.materialAnisotropyVector.length()),
    S.normalMap(S.vec3(.5,.5,1)).mul(.5).add(.5),
  ],["specular","attenuation","anisotropy","normal"]);
  tex.dispose(); m.dispose(); mesh.geometry.dispose(); r.dispose();
  return values;
}
