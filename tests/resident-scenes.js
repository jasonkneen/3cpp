// A vertex animation texture often gives up its CPU copy in onUpdate.
export async function measure(T, backend, grab) {
  const r = new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 3;
  const tex = new T.DataTexture(new Float32Array([1,0,0,1]),1,1,T.RGBAFormat,T.FloatType);
  tex.needsUpdate = true;
  const data = {value:tex};
  const material = new T.ShaderMaterial({
    uniforms:{vat:data},
    vertexShader:`uniform sampler2D vat;
      varying vec4 vTint;
      void main() {
        vTint = texelFetch(vat,ivec2(0),0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:"varying vec4 vTint; void main(){ gl_FragColor = vTint; }",
  });
  const g = new T.PlaneGeometry(2,2);
  scene.add(new T.Mesh(g,material));
  const sample = t => {
    data.value = t;
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  };
  let uploads=0, updates=0;
  const send = r.backend.dataTexture;
  r.backend.dataTexture = function(...args) { uploads++; return send.apply(this,args); };
  const before = r.info.memory.textures;
  const out = {};
  let clone;
  try {
    tex.onUpdate = t => { updates++; t.image.data = new Float32Array(0); };
    r.initTexture(tex);
    out.initial = sample(tex);
    tex.needsUpdate = true;
    r.initTexture(tex);
    out.empty = sample(tex);
    tex.image.data = null;
    tex.needsUpdate = true;
    r.backend.updateTexture?.(tex);
    out.nullData = sample(tex);
    clone = tex.clone();
    out.clone = sample(clone);
    tex.image = null;
    tex.needsUpdate = true;
    out.noImage = sample(tex);
    tex.dispose();
    out.afterDispose = sample(clone);
    out.resident = [uploads,updates];
    clone.image = {width:1,height:1,data:new Float32Array([0,1,0,1])};
    clone.needsUpdate = true;
    clone.onUpdate = t => { updates++; t.image.data = null; };
    out.replaced = sample(clone);
    clone.dispose();
    out.released = [uploads,updates,r.info.memory.textures-before];
    const blank = new T.DataTexture(null,1,1,T.RGBAFormat,T.FloatType);
    r.initTexture(blank);
    blank.image.data = new Float32Array([0,0,1,1]);
    blank.needsUpdate = true;
    out.blank = sample(blank);
    blank.dispose();

    // Two material clones still refer to one source when the application
    // supplies the next pose and releases its CPU buffer during the upload.
    const shared=new T.DataTexture(new Float32Array([1,0,0,1]),1,1,T.RGBAFormat,T.FloatType);
    const release=t=>{t.image.data=null;};
    shared.needsUpdate=true;
    shared.onUpdate=release;
    const start=uploads;
    r.initTexture(shared);
    const sibling=shared.clone();
    sibling.onUpdate=release;
    out.sibling=sample(sibling);
    sibling.image.data=new Float32Array([0,1,0,1]);
    sibling.needsUpdate=true;
    out.newPose=sample(sibling);
    const bound=sibling.clone();
    r.backend.createTexture?.(bound);
    r.backend.updateTexture?.(bound);
    out.bound=sample(bound);
    bound.dispose();
    const third=sibling.clone();
    out.latest=sample(third);
    sibling.dispose();
    out.original=sample(shared);
    third.dispose();
    shared.dispose();
    out.shares=[uploads-start,r.info.memory.textures-before];

    // Both views were visible before the CPU copy was released. A new
    // pose uploaded through one view must remain visible through the other.
    const source=new T.DataTexture(new Float32Array([1,0,0,1]),1,1,T.RGBAFormat,T.FloatType);
    source.needsUpdate=true;
    const other=source.clone();
    const earlier=uploads;
    out.retainedFirst=sample(source);
    r.backend.createTexture?.(other);
    out.retainedClone=sample(other);
    other.image.data=new Float32Array([0,0,1,1]);
    other.onUpdate=release;
    other.needsUpdate=true;
    out.latePose=sample(other);
    out.lateOriginal=sample(source);
    other.dispose();
    out.lateSurvivor=sample(source);
    source.dispose();
    out.lateUploads=[uploads-earlier,r.info.memory.textures-before];

    // A loader can allocate both handles before its bytes arrive. Once one
    // upload succeeds, a blank handle must not hide the resident pixels.
    const empty=new T.DataTexture(null,1,1,T.RGBAFormat,T.FloatType);
    const pending=empty.clone();
    r.initTexture(empty);
    r.initTexture(pending);
    const allocated=uploads;
    pending.image.data=new Float32Array([1,0,0,1]);
    pending.needsUpdate=true;
    pending.onUpdate=t=>{t.image.data=new Float32Array(0);};
    out.arrived=sample(pending);
    out.fromBlank=sample(empty);
    pending.dispose();
    out.fromBlankSurvivor=sample(empty);
    empty.dispose();
    out.preallocated=[uploads-allocated,r.info.memory.textures-before];

    // Sharing a Source cannot conflate distinct sampler states.
    const clamped=new T.DataTexture(new Uint8Array([255,0,0,255]),1,1);
    const repeated=clamped.clone();
    repeated.wrapS=T.RepeatWrapping;
    const views=uploads;
    out.clamped=sample(clamped);
    out.repeated=sample(repeated);
    repeated.dispose();
    clamped.dispose();
    out.views=[uploads-views,r.info.memory.textures-before];

  } finally {
    r.backend.dataTexture=send;
    tex.dispose(); clone?.dispose(); material.dispose(); g.dispose(); r.dispose();
  }
  return out;
}
