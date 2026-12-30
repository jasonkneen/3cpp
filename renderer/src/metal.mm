#include <3cpp/metal.hpp>
#include "metalPipeline.hpp"
#include "ui_shaders.hpp"
#include <cstring>
#include <map>
#include <mutex>

namespace cpp3::ui {
namespace {
struct Pipeline {
  id<MTLRenderPipelineState> state;
  id<MTLSamplerState> sampler;
  id<MTLTexture> empty;

  Pipeline(id<MTLDevice> device, MTLPixelFormat format) {
    auto descriptor = [MTLRenderPipelineDescriptor new];
    descriptor.label = @"3cpp UI";
    descriptor.vertexFunction = [metal::library(device, shaders::vertex) newFunctionWithName:@"main0"];
    descriptor.fragmentFunction = [metal::library(device, shaders::fragment) newFunctionWithName:@"main0"];
    auto layout = [MTLVertexDescriptor vertexDescriptor];
    for (unsigned i = 0; i < sizeof(Primitive) / sizeof(Vec4); ++i) {
      layout.attributes[i].format = MTLVertexFormatFloat4;
      layout.attributes[i].offset = sizeof(Vec4) * i;
      layout.attributes[i].bufferIndex = 1;
    }
    layout.layouts[1].stepFunction = MTLVertexStepFunctionPerInstance;
    layout.layouts[1].stride = sizeof(Primitive);
    descriptor.vertexDescriptor = layout;
    auto target = descriptor.colorAttachments[0];
    target.pixelFormat = format;
    target.blendingEnabled = YES;
    target.sourceRGBBlendFactor = target.sourceAlphaBlendFactor = MTLBlendFactorOne;
    target.destinationRGBBlendFactor = target.destinationAlphaBlendFactor =
        MTLBlendFactorOneMinusSourceAlpha;
    state = metal::build(device, descriptor);
    auto sample = [MTLSamplerDescriptor new];
    sample.minFilter = sample.magFilter = MTLSamplerMinMagFilterLinear;
    sampler = [device newSamplerStateWithDescriptor:sample];
    auto image = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                   width:1 height:1 mipmapped:NO];
    empty = [device newTextureWithDescriptor:image];
    uint32_t zero = 0;
    [empty replaceRegion:MTLRegionMake2D(0, 0, 1, 1) mipmapLevel:0 withBytes:&zero bytesPerRow:4];
    if (!sampler || !empty) throw std::runtime_error("3cpp UI sampler allocation failed");
  }
};

std::shared_ptr<Pipeline> pipeline(id<MTLDevice> device, MTLPixelFormat format) {
  using Key = std::pair<uintptr_t, MTLPixelFormat>;
  static std::mutex lock;
  static std::map<Key, std::weak_ptr<Pipeline>> entries;
  std::lock_guard guard(lock);
  auto &entry = entries[{reinterpret_cast<uintptr_t>((__bridge void*)device), format}];
  if (auto existing = entry.lock()) return existing;
  auto made = std::make_shared<Pipeline>(device, format);
  entry = made;
  return made;
}
} // namespace

struct MetalRenderer::Impl {
  std::shared_ptr<Pipeline> pipeline;
  id<MTLBuffer> instances = nil;

  void draw(id<MTLRenderCommandEncoder> encoder, const View &view,
            std::span<const Primitive> items, id<MTLTexture> texture, id<MTLCommandBuffer> commands) {
    if (items.empty() || view.size.x <= 0 || view.size.y <= 0 || view.size.z <= 0) return;
    if (!encoder || encoder.device != pipeline->state.device)
      throw std::invalid_argument("3cpp UI requires a live encoder on the renderer device");
    [encoder setRenderPipelineState:pipeline->state];
    [encoder setVertexBytes:&view length:sizeof(view) atIndex:0];
    [encoder setFragmentBytes:&view length:sizeof(view) atIndex:0];
    [encoder setFragmentTexture:texture ?: pipeline->empty atIndex:1];
    [encoder setFragmentSamplerState:pipeline->sampler atIndex:2];
    const auto bytes = items.size_bytes();
    if (bytes <= 4096) {
      [encoder setVertexBytes:items.data() length:bytes atIndex:1];
    } else {
      // Do not overwrite a buffer in flight. Reuse resident geometry when only
      // the frame clock changes, e.g. a graph with animated connections.
      if (instances.length != bytes || std::memcmp(instances.contents, items.data(), bytes)) {
        instances = [encoder.device newBufferWithBytes:items.data() length:bytes
                                               options:MTLResourceStorageModeShared];
        if (!instances) throw std::runtime_error("3cpp UI instance buffer allocation failed");
      }
      [encoder setVertexBuffer:instances offset:0 atIndex:1];
    }
    if (commands && !commands.retainedReferences) {
      // A later batch can replace instances even before commit. Qt owns the
      // command buffer and will not retain external Metal resources for us.
      id<MTLBuffer> buffer = bytes > 4096 ? instances : nil;
      auto keep = pipeline;
      [commands addCompletedHandler:^(id<MTLCommandBuffer>) {
          (void)keep;
          (void)buffer;
          (void)texture;
      }];
    }
    [encoder drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4
              instanceCount:items.size()];
  }
};

MetalRenderer::MetalRenderer(id<MTLDevice> device, MTLPixelFormat format) : impl_(new Impl) {
  if (!device) throw std::invalid_argument("3cpp UI requires a Metal device");
  impl_->pipeline = pipeline(device, format);
}
MetalRenderer::~MetalRenderer() = default;
void MetalRenderer::background(id<MTLRenderCommandEncoder> encoder, const Frame &frame,
                               id<MTLCommandBuffer> commands) {
  impl_->draw(encoder, frame.view(), frame.items().first(frame.backgroundCount()), nil, commands);
}
void MetalRenderer::encode(id<MTLRenderCommandEncoder> encoder, const Frame &frame,
                           id<MTLTexture> texture, id<MTLCommandBuffer> commands) {
  if (frame.backgroundCount() && !texture)
    throw std::invalid_argument("3cpp UI glass requires the background pass");
  impl_->draw(encoder, frame.view(), frame.items().subspan(frame.backgroundCount()), texture, commands);
}
} // namespace cpp3::ui
