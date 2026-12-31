import { Matrix4 } from "./math.js";

const drivers=new WeakMap();
export function clipDriver(renderer) {
  const backend=renderer?.backend;
  if (!backend) return null;
  if (backend.isMetalBackend || backend.name==="Metal") return "metal";
  if (backend.isWebGPUBackend)
    return backend.device?.features.has("clip-distances") ? "gpu" : null;
  if (!drivers.has(backend)) {
    const gl=renderer.getContext?.();
    const ext=gl?.getExtension?.("WEBGL_clip_cull_distance");
    drivers.set(backend,ext ? "gl" : null);
  }
  return drivers.get(backend);
}

// Collect groups during the existing scene traversal. A draw can share its
// material with a sibling outside the group, so never store planes on it.
export function clippingContext(renderer, camera, shadow, projection = camera.projectionMatrix) {
  const global = shadow ? null : renderer.clippingPlanes;
  let groups, inverse, projections, states;
  function group(object) {
    if (!object) return null;
    if (groups.has(object)) return groups.get(object);
    const base = group(object.parent);
    const value = object.isClippingGroup && object.enabled &&
      (!shadow || object.clipShadows) && object.clippingPlanes.length
      ? { source:object, base } : base;
    groups.set(object,value);
    return value;
  }
  function planes(object,material) {
    if (!shadow && material.isShaderMaterial && !material.clipping &&
        !material.isMeshDepthMaterial && !material.isMeshDistanceMaterial) return null;
    const local = renderer.localClippingEnabled && (!shadow || material.clipShadows)
      ? material.clippingPlanes : null;
    const parent = groups && group(object.parent);
    if (!parent && !global?.length && !local?.length) return null;
    // A large scene often shares just one global plane or a single group.
    // Reuse its upload data for all compatible draws in this camera pass.
    states ??= new Map();
    let scope = states.get(parent);
    if (!scope) states.set(parent,scope = new Map());
    const id = local?.length ? material : null;
    if (scope.has(id)) return scope.get(id);
    const union = global?.slice() ?? [], intersection = [];
    for (let g=parent; g; g=g.base)
      (g.source.clipIntersection ? intersection : union).push(...g.source.clippingPlanes);
    if (local?.length) (material.clipIntersection ? intersection : union).push(...local);
    const hardware=union.length && union.length<=8 ? clipDriver(renderer) : null;
    const key = union.length + "_" + intersection.length + (hardware ? "_"+hardware : "");
    const list = union.concat(intersection);
    // Transform each world-space plane once per view, using the inverse
    // transpose of projection * view. Interpolate homogeneous coordinates
    // from the final vertex shader, including deformation and instancing.
    inverse ??= new Matrix4().multiplyMatrices(camera.matrixWorld,
      projection===camera.projectionMatrix ? camera.projectionMatrixInverse : projection.clone().invert());
    projections ??= new Map();
    const value = new Float32Array(list.length*4);
    list.forEach((p,index)=>{
      let projected = projections.get(p);
      if (!projected) {
        const {x,y,z} = p.normal, m = inverse.elements;
        projected = new Float32Array(4);
        for (let i=0; i<4; i++) {
          const j = 4*i;
          projected[i] = x*m[j]+y*m[j+1]+z*m[j+2]+p.constant*m[j+3];
        }
        projections.set(p,projected);
      }
      value.set(projected,index*4);
    });
    const state = {key,hardware,count:list.length,union:union.length,cppClipPlanes:{value},
      unionPlanes:union,intersectionPlanes:intersection};
    scope.set(id,state);
    return state;
  }
  return {
    register(object) { if (object.isClippingGroup) groups ??= new WeakMap(); },
    getGroupContext(object) {
      this.register(object);
      return Object.assign(Object.create(this),{group:object,parentContext:this});
    },
    planes,
  };
}

// Main wrappers are installed after shader hooks and morph/skinning. The
// uniforms live on the draw, while only the two counts affect the program.
export function clipShader(vs,fs,clip,coverage,program) {
  const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  const {count,union,hardware} = clip;
  const first=hardware ? union : 0;
  const planes="uniform vec4 cppClipPlanes["+count+"];\n";
  let declarations="",write="";
  if (first) {
    // The C++ GL state cache and the WGSL translator use the same plane
    // count. Metal infers the array length from the static writes.
    const gl=hardware==="gl";
    vs=vs.replace("#version 300 es","#version 300 es\n"+
      (gl ? "#extension GL_ANGLE_clip_cull_distance : require\n" : "")+
      "#define CPP3_CLIP_COUNT "+first);
    declarations+=planes+(gl ? "out float gl_ClipDistance["+first+"];\n" : "");
    write=program?.writes ?? clipWrites(first,"gl_ClipDistance");
  }
  if (first<count) {
    declarations+="out vec4 cppClipPosition;\n";
    write+="cppClipPosition=gl_Position;";
  }
  vs = vs.replace(main,declarations+"void cppUnclippedVertex(){") +
    "\nvoid main(){cppUnclippedVertex();"+write+"}\n";
  if (first===count) return {vs,fs};
  const canCover = /\bout\s+vec4\s+resultColor\s*;/.test(fs);
  const nodeTests = canCover || !program?.tests?.finish ? program?.tests : null;
  const {test,finish} = nodeTests ?? clipTests(union,count-union,!!first,coverage && canCover);
  fs = fs.replace(main,"in vec4 cppClipPosition;\n"+planes+"void cppUnclippedFragment(){") +
    "\nvoid main(){\n"+test+"cppUnclippedFragment();"+finish+"}\n";
  return {vs,fs};
}

export function clipWrites(count,distance) {
  let writes="";
  for (let i=0;i<count;i++)
    writes+=distance+"["+i+"]=dot(cppClipPlanes["+i+"],gl_Position);\n";
  return writes;
}

export function clipTests(union,intersection,hardware,coverage) {
  const count=union+intersection, first=hardware ? union : 0;
  let test = "", finish = "";
  if (coverage) {
    test = "float cppOpacity=1., cppOutside=1.;\n";
    for (let i=first; i<count; i++) {
      test += "{float d=dot(cppClipPlanes["+i+"],cppClipPosition);"+
        "float w=max(fwidth(d)*.5,1.e-7);"+
        (i<union ? "cppOpacity*=smoothstep(-w,w,d);" : "cppOutside*=1.-smoothstep(-w,w,d);")+"}\n";
    }
    if (union<count) test += "cppOpacity*=1.-cppOutside;\n";
    test += "if(cppOpacity<=0.)discard;\n";
    finish = "resultColor.a*=cppOpacity;";
  } else {
    const outside = i => "dot(cppClipPlanes["+i+"],cppClipPosition)<0.";
    for (let i=first; i<union; i++) test += "if("+outside(i)+")discard;\n";
    if (count>union) test += "if("+Array.from({length:count-union},(_,i)=>outside(union+i)).join("&&")+")discard;\n";
  }
  return {test,finish};
}
