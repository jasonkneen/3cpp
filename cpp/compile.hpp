#pragma once
#include <shaderc/shaderc.hpp>
#include <spirv_cross/spirv_msl.hpp>

inline std::string translate(const char *source, bool vertex) {
  static shaderc::Compiler compiler;
  auto result = compiler.CompileGlslToSpv(
      source, vertex ? shaderc_vertex_shader : shaderc_fragment_shader,
      vertex ? "material.vert" : "material.frag");
  if (result.GetCompilationStatus() != shaderc_compilation_status_success)
    throw std::runtime_error(result.GetErrorMessage());
  spirv_cross::CompilerMSL msl(result.cbegin(),
                               result.cend() - result.cbegin());
  auto opts = msl.get_msl_options();
  opts.enable_decoration_binding = true;
  opts.platform = spirv_cross::CompilerMSL::Options::macOS;
  opts.set_msl_version(2, 3);
  msl.set_msl_options(opts);
  return msl.compile();
}
