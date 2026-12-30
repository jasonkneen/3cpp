#pragma once
#include "path.hpp"
#import <Metal/Metal.h>
#include <memory>

namespace cpp3::ui {
// Fills a set of non-overlapping regions of an RGBA8 atlas in one compute
// dispatch. Encode outside a render pass, before sampling the texture.
class MetalPaths final {
public:
  explicit MetalPaths(id<MTLDevice> device);
  ~MetalPaths();
  void rasterize(id<MTLCommandBuffer> commands, id<MTLTexture> atlas,
                 std::span<const PathTile> tiles);
private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

// The host owns the pass, command buffer and presentation. Use color-only
// attachments, one sample. A renderer may be reused across resizes.
class MetalRenderer final {
public:
  explicit MetalRenderer(id<MTLDevice> device,
                         MTLPixelFormat format = MTLPixelFormatRGBA8Unorm);
  ~MetalRenderer();
  // Record just the primitives preceding the first glass panel into the
  // background texture in a separate pass, then pass that texture to encode.
  // Supply the command buffer for hosts using unretained references (e.g.
  // QRhi). Each batch keeps its own immutable instance data until completion.
  void background(id<MTLRenderCommandEncoder> encoder, const Frame &frame,
                  id<MTLCommandBuffer> commands = nil);
  // The texture supplies the background for glass or the atlas for image batches.
  void encode(id<MTLRenderCommandEncoder> encoder, const Frame &frame,
              id<MTLTexture> backgroundTexture = nil, id<MTLCommandBuffer> commands = nil);
private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};
} // namespace cpp3::ui
