import { Matrix4 } from "./math.js";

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
    const key = union.length + "_" + intersection.length;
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
    const state = { key, count:list.length, union:union.length, cppClipPlanes:{value} };
    scope.set(id,state);
    return state;
  }
  return {
    register(object) { if (object.isClippingGroup) groups ??= new WeakMap(); },
    planes,
  };
}

// Main wrappers are installed after shader hooks and morph/skinning. The
// uniforms live on the draw, while only the two counts affect the program.
export function clipShader(vs,fs,clip,coverage) {
  const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  const {count,union} = clip;
  vs = vs.replace(main,"out vec4 cppClipPosition;\nvoid cppUnclippedVertex(){") +
    "\nvoid main(){cppUnclippedVertex();cppClipPosition=gl_Position;}\n";
  let test = "", finish = "";
  if (coverage && /\bout\s+vec4\s+resultColor\s*;/.test(fs)) {
    test = "float cppOpacity=1., cppOutside=1.;\n";
    for (let i=0; i<count; i++) {
      test += "{float d=dot(cppClipPlanes["+i+"],cppClipPosition);"+
        "float w=max(fwidth(d)*.5,1.e-7);"+
        (i<union ? "cppOpacity*=smoothstep(-w,w,d);" : "cppOutside*=1.-smoothstep(-w,w,d);")+"}\n";
    }
    if (union<count) test += "cppOpacity*=1.-cppOutside;\n";
    test += "if(cppOpacity<=0.)discard;\n";
    finish = "resultColor.a*=cppOpacity;";
  } else {
    const outside = i => "dot(cppClipPlanes["+i+"],cppClipPosition)<0.";
    for (let i=0; i<union; i++) test += "if("+outside(i)+")discard;\n";
    if (count>union) test += "if("+Array.from({length:count-union},(_,i)=>outside(union+i)).join("&&")+")discard;\n";
  }
  fs = fs.replace(main,"in vec4 cppClipPosition;\nuniform vec4 cppClipPlanes["+count+"];\nvoid cppUnclippedFragment(){") +
    "\nvoid main(){\n"+test+"cppUnclippedFragment();"+finish+"}\n";
  return {vs,fs};
}
