// Compiles the browser's shaders for Metal, and finds out where they keep
// their uniforms.
#pragma once
#include "loose.hpp"
#include "draw-storage.hpp"
#include <algorithm>
#include <shaderc/shaderc.hpp>
#include <spirv_cross/spirv_msl.hpp>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

struct Sampled {
  unsigned unit;
  Form shape;
};
struct Stage {
  std::string source;
  std::vector<Member> members;
  unsigned size = 0;
  std::vector<Sampled> samplers;
  std::vector<unsigned> inputs, storage;
};
enum Buffers : unsigned { VertexData, DrawData, LightData, LooseData };

// Varyings pair up by name in WebGL and by number in Metal, so both stages
// number them through the same table. `units` says which unit a sampler reads.
inline Stage
translate(std::string source, bool vertex,
          std::unordered_map<std::string, unsigned> &varyings,
          const std::vector<std::pair<std::string, int>> &units) {
  static const std::string was = "#version 300 es";
  const bool subgroups = source.find("GL_KHR_shader_subgroup_") != std::string::npos;
  const bool distances = vertex && source.find("gl_ClipDistance") != std::string::npos;
  const bool interpolation = source.find("noperspective ") != std::string::npos ||
                             source.find("sample out ") != std::string::npos ||
                             source.find("sample in ") != std::string::npos;
  if (!source.compare(0, was.size(), was))
    source.replace(0, was.size(), subgroups || distances || interpolation
                                     ? "#version 450" : "#version 310 es");
  // Rows are stored bottom first, as in WebGL, but Metal counts points down.
  static const std::string point = "gl_PointCoord",
                           turned = "vec2(gl_PointCoord.x,1.-gl_PointCoord.y)";
  for (size_t at = 0; (at = source.find(point, at)) != std::string::npos;
       at += turned.size())
    source.replace(at, point.size(), turned);
  static shaderc::Compiler compiler;
  shaderc::CompileOptions options;
  // Gathers loose uniforms into a block, as Vulkan and Metal need them.
  if (subgroups)
    options.SetTargetEnvironment(shaderc_target_env_vulkan, shaderc_env_version_vulkan_1_1);
  options.SetVulkanRulesRelaxed(true);
  options.SetAutoBindUniforms(true);
  options.SetAutoMapLocations(true);
  const auto result = compiler.CompileGlslToSpv(
      source, vertex ? shaderc_vertex_shader : shaderc_fragment_shader,
      vertex ? "material.vert" : "material.frag", options);
  if (result.GetCompilationStatus() != shaderc_compilation_status_success)
    throw std::runtime_error(result.GetErrorMessage());
  spirv_cross::CompilerMSL msl(result.cbegin(),
                               result.cend() - result.cbegin());
  auto common = msl.get_common_options();
  common.vertex.fixup_clipspace = common.vertex.flip_vert_y = true;
  msl.set_common_options(common);
  auto metal = msl.get_msl_options();
  metal.enable_decoration_binding = true;
  metal.platform = spirv_cross::CompilerMSL::Options::macOS;
  metal.set_msl_version(2, 3);
  msl.set_msl_options(metal);
  Stage stage;
  const auto resources = msl.get_shader_resources();
  for (const auto &block : resources.storage_buffers) {
    const auto slot = msl.get_decoration(block.id, spv::DecorationBinding) - DrawStorage::first;
    if (slot >= DrawStorage::count)
      throw std::runtime_error("Unsupported draw storage binding " + block.name);
    msl.set_decoration(block.id, spv::DecorationBinding, DrawStorage::metal + slot);
    stage.storage.push_back(slot);
  }
  for (const auto &block : resources.uniform_buffers) {
    const bool draw = block.name == "Draw", light = block.name == "LocalLights";
    if (!draw && !light && block.name != "gl_DefaultUniformBlock")
      throw std::runtime_error("Unsupported uniform block " + block.name);
    msl.set_decoration(block.id, spv::DecorationBinding,
                       draw    ? DrawData
                       : light ? LightData
                               : LooseData);
    if (draw || light)
      continue;
    const auto &type = msl.get_type(block.base_type_id);
    stage.size = (msl.get_declared_struct_size(type) + 15) & ~15;
    for (unsigned i = 0; i < type.member_types.size(); ++i) {
      const auto &t = msl.get_type(type.member_types[i]);
      const auto &name = msl.get_member_name(type.self, i);
      using Base = spirv_cross::SPIRType;
      if (t.array.size() > 1 ||
          (t.basetype != Base::Float && t.basetype != Base::Int &&
           t.basetype != Base::UInt))
        throw std::runtime_error("Unsupported shader uniform " + name);
      stage.members.push_back(
          {name, t.basetype != Base::Float,
           unsigned(msl.type_struct_member_offset(type, i)), t.vecsize,
           t.columns, t.array.empty() ? 1 : t.array[0],
           t.columns > 1
               ? unsigned(msl.type_struct_member_matrix_stride(type, i))
               : 0,
           t.array.empty()
               ? 0
               : unsigned(msl.type_struct_member_array_stride(type, i))});
    }
  }
  for (const auto &sampler : resources.sampled_images) {
    // The last unit named for a sampler counts, as when WebGL sets them in turn.
    const auto unit =
        std::find_if(units.rbegin(), units.rend(),
                     [&](const auto &u) { return u.first == sampler.name; });
    // A sampler nobody has given a unit reads the first, as in WebGL.
    const unsigned at = unit == units.rend() ? 0 : unit->second;
    if (at > 15)
      throw std::runtime_error("Too many textures: " + sampler.name);
    msl.set_decoration(sampler.id, spv::DecorationBinding, at);
    const auto &image = msl.get_type(sampler.type_id).image;
    stage.samplers.push_back(
        {at, image.depth            ? Form::Depth
                                 : image.arrayed             ? Form::Array
                                 : image.dim == spv::Dim3D   ? Form::Solid
                                 : image.dim == spv::DimCube ? Form::Cube
                                                             : Form::Flat});
  }
  if (vertex)
    for (const auto &input : resources.stage_inputs)
      // A matrix takes a location for each column.
      for (unsigned i = 0; i < msl.get_type(input.type_id).columns; ++i)
        stage.inputs.push_back(
            msl.get_decoration(input.id, spv::DecorationLocation) + i);
  for (const auto &v :
       vertex ? resources.stage_outputs : resources.stage_inputs) {
    const auto it = varyings.find(v.name);
    if (it != varyings.end()) {
      msl.set_decoration(v.id, spv::DecorationLocation, it->second);
      continue;
    }
    unsigned next = 0;
    for (const auto &[name, at] : varyings)
      next = std::max(next, at + 1);
    const auto &type = msl.get_type(v.type_id);
    varyings[v.name] = next;
    // Each column of a matrix and each entry of an array takes a location.
    const unsigned count = type.columns * (type.array.empty() ? 1 : type.array[0]);
    if (count > 1)
      varyings[v.name + " last"] = next + count - 1;
    msl.set_decoration(v.id, spv::DecorationLocation, next);
  }
  stage.source = msl.compile();
  return stage;
}
