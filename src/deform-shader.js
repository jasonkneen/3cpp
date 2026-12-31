// Position and normal are updated together. As in the node material
// pipeline, remove squared scale before applying the orientation.
export function instanceTransform(matrix) {
  return `{
    mat4 nodeCopy=${matrix};
    transformed=(nodeCopy*vec4(transformed,1.)).xyz;
    mat3 axes=mat3(nodeCopy);
    vec3 scaleSq=vec3(dot(axes[0],axes[0]),dot(axes[1],axes[1]),dot(axes[2],axes[2]));
    objectNormal=axes*(objectNormal/max(scaleSq,vec3(1.e-30)));
  }\n`;
}
