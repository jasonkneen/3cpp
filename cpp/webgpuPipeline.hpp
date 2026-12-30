// Device-local building blocks for both stand-alone and host-owned render passes.
#pragma once
#include <webgpu/webgpu_cpp.h>
#include <vector>

namespace cpp3::webgpu {
inline wgpu::ShaderModule module(const wgpu::Device &device, const char *wgsl) {
  wgpu::ShaderSourceWGSL source;
  source.code = wgsl;
  wgpu::ShaderModuleDescriptor d;
  d.nextInChain = &source;
  return device.CreateShaderModule(&d);
}
inline wgpu::BindGroup group(const wgpu::Device &device,
                             const wgpu::BindGroupLayout &layout,
                             const std::vector<wgpu::BindGroupEntry> &entries) {
  wgpu::BindGroupDescriptor d;
  d.layout = layout;
  d.entryCount = entries.size();
  d.entries = entries.data();
  return device.CreateBindGroup(&d);
}
} // namespace cpp3::webgpu
