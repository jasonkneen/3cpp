// Only shaderc consumes these. WebGPU lowers the same operations through
// the Naga IR, and WebGL2 has no hardware subgroup interface.
export const subgroupExtensions = ["basic","vote","arithmetic","ballot","shuffle","shuffle_relative","quad"]
  .map(name=>"#extension GL_KHR_shader_subgroup_"+name+" : require").join("\n");
