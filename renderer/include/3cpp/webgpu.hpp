#pragma once
#include "renderer.hpp"
#include <webgpu/webgpu_cpp.h>
#include <memory>

namespace cpp3::ui {
// One renderer per independently submitted surface. Records into a host-owned
// command encoder. Submit it before recording the next frame on this renderer.
class WebGPURenderer final {
public:
  explicit WebGPURenderer(wgpu::Device device, wgpu::TextureFormat format);
  ~WebGPURenderer();
  void record(const wgpu::CommandEncoder &encoder, const wgpu::TextureView &target,
              const Frame &frame, uint32_t width, uint32_t height,
              const wgpu::TextureView &atlas = {});
private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};
} // namespace cpp3::ui
