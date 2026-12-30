#include <3cpp/webgpu.hpp>
#include "webgpuPipeline.hpp"
#include "ui_shaders.hpp"
#include <array>
#include <cstring>

namespace cpp3::ui {
struct WebGPURenderer::Impl {
  wgpu::Device device;
  wgpu::Queue queue;
  wgpu::TextureFormat format;
  wgpu::RenderPipeline pipeline;
  wgpu::Buffer uniforms, instances;
  wgpu::Sampler sampler;
  wgpu::TextureView empty, background, atlas;
  wgpu::BindGroup plain, glass, sprites;
  uint32_t width = 0, height = 0;
  std::vector<Primitive> retained;

  wgpu::Buffer buffer(uint64_t bytes, wgpu::BufferUsage usage) {
    wgpu::BufferDescriptor d;
    d.size = bytes;
    d.usage = usage | wgpu::BufferUsage::CopyDst;
    return device.CreateBuffer(&d);
  }
  wgpu::TextureView texture(uint32_t w, uint32_t h) {
    wgpu::TextureDescriptor d;
    d.size = {w, h, 1};
    d.format = format;
    d.usage = wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::RenderAttachment;
    return device.CreateTexture(&d).CreateView();
  }
  wgpu::BindGroup inputs(const wgpu::TextureView &textureView) {
    std::vector<wgpu::BindGroupEntry> e(3);
    e[0].binding = 0;
    e[0].buffer = uniforms;
    e[0].size = sizeof(View);
    e[1].binding = 1;
    e[1].textureView = textureView;
    e[2].binding = 2;
    e[2].sampler = sampler;
    return webgpu::group(device, pipeline.GetBindGroupLayout(0), e);
  }
  Impl(wgpu::Device gpu, wgpu::TextureFormat color)
      : device(std::move(gpu)), queue(device.GetQueue()), format(color) {
    std::array<wgpu::VertexAttribute, sizeof(Primitive)/sizeof(Vec4)> attrs;
    for (unsigned i = 0; i < attrs.size(); ++i) {
      attrs[i].shaderLocation = i;
      attrs[i].offset = sizeof(Vec4) * i;
      attrs[i].format = wgpu::VertexFormat::Float32x4;
    }
    wgpu::VertexBufferLayout layout;
    layout.stepMode = wgpu::VertexStepMode::Instance;
    layout.arrayStride = sizeof(Primitive);
    layout.attributeCount = attrs.size();
    layout.attributes = attrs.data();
    wgpu::BlendState blend;
    blend.color.srcFactor = blend.alpha.srcFactor = wgpu::BlendFactor::One;
    blend.color.dstFactor = blend.alpha.dstFactor = wgpu::BlendFactor::OneMinusSrcAlpha;
    wgpu::ColorTargetState target;
    target.format = format;
    target.blend = &blend;
    wgpu::FragmentState fragment;
    fragment.module = webgpu::module(device, shaders::fragment);
    fragment.targetCount = 1;
    fragment.targets = &target;
    wgpu::RenderPipelineDescriptor descriptor;
    descriptor.label = "3cpp UI";
    descriptor.vertex.module = webgpu::module(device, shaders::vertex);
    descriptor.vertex.buffers = &layout;
    descriptor.vertex.bufferCount = 1;
    descriptor.fragment = &fragment;
    descriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleStrip;
    pipeline = device.CreateRenderPipeline(&descriptor);
    wgpu::SamplerDescriptor sd;
    sd.magFilter = sd.minFilter = wgpu::FilterMode::Linear;
    sampler = device.CreateSampler(&sd);
    uniforms = buffer(sizeof(View), wgpu::BufferUsage::Uniform);
    empty = texture(1, 1);
    plain = inputs(empty);
  }
  void upload(const Frame &frame) {
    queue.WriteBuffer(uniforms, 0, &frame.view(), sizeof(View));
    const auto items = frame.items();
    if (items.empty()) return;
    if (items.size() == retained.size() &&
        !std::memcmp(items.data(), retained.data(), items.size_bytes())) return;
    if (!instances || items.size_bytes() > instances.GetSize())
      instances = buffer(std::max<size_t>(4096, items.size_bytes()), wgpu::BufferUsage::Vertex);
    retained.assign(items.begin(), items.end());
    queue.WriteBuffer(instances, 0, items.data(), items.size_bytes());
  }

  void pass(const wgpu::CommandEncoder &encoder, const wgpu::TextureView &dest,
            const wgpu::BindGroup &group, size_t count, size_t start = 0) {
    wgpu::RenderPassColorAttachment attachment;
    attachment.view = dest;
    attachment.loadOp = wgpu::LoadOp::Clear;
    attachment.storeOp = wgpu::StoreOp::Store;
    attachment.clearValue = {0, 0, 0, 0};
    wgpu::RenderPassDescriptor descriptor;
    descriptor.colorAttachmentCount = 1;
    descriptor.colorAttachments = &attachment;
    auto pass = encoder.BeginRenderPass(&descriptor);
    if (count) {
      pass.SetPipeline(pipeline);
      pass.SetVertexBuffer(0, instances);
      pass.SetBindGroup(0, group);
      pass.Draw(4, uint32_t(count), 0, uint32_t(start));
    }
    pass.End();
  }
};

WebGPURenderer::WebGPURenderer(wgpu::Device device, wgpu::TextureFormat format)
    : impl_(new Impl(std::move(device), format)) {}
WebGPURenderer::~WebGPURenderer() = default;

void WebGPURenderer::record(const wgpu::CommandEncoder &encoder, const wgpu::TextureView &target,
                            const Frame &frame, uint32_t width, uint32_t height,
                            const wgpu::TextureView &atlas) {
  auto &s = *impl_;
  if (!width || !height) return;
  s.upload(frame);
  if (frame.backgroundCount()) {
    if (!s.background || s.width != width || s.height != height) {
      s.width = width;
      s.height = height;
      s.background = s.texture(width, height);
      s.glass = s.inputs(s.background);
    }
    s.pass(encoder, s.background, s.plain, frame.backgroundCount());
  }
  if (atlas && s.atlas.Get() != atlas.Get()) {
    s.atlas = atlas;
    s.sprites = s.inputs(atlas);
  }
  s.pass(encoder, target, frame.backgroundCount() ? s.glass : (atlas ? s.sprites : s.plain),
         frame.items().size() - frame.backgroundCount(), frame.backgroundCount());
}
} // namespace cpp3::ui
