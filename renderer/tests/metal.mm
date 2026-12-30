#include <3cpp/metal.hpp>
#include <array>
#include <cstdio>
#include <stdexcept>

using namespace cpp3::ui;
static void require(bool ok, const char *reason) {
  if (!ok) throw std::runtime_error(reason);
}
int main() {
  @autoreleasepool {
    try {
      auto device = MTLCreateSystemDefaultDevice();
      require(device != nil, "No Metal device");
      auto queue = [device newCommandQueue];
      MetalRenderer renderer(device);
      Frame frame;
      constexpr unsigned side = 128;
      auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                    width:side height:side mipmapped:NO];
      desc.usage = MTLTextureUsageShaderRead | MTLTextureUsageRenderTarget;
      desc.storageMode = MTLStorageModeShared;
      auto out = [device newTextureWithDescriptor:desc];
      auto back = [device newTextureWithDescriptor:desc];
      desc.usage = MTLTextureUsageShaderRead | MTLTextureUsageShaderWrite;
      auto atlas = [device newTextureWithDescriptor:desc];
      id<MTLTexture> image = nil;
      std::array<std::array<uint8_t, 4>, side * side> pixels{};
      const auto render = [&] {
        auto buffer = [queue commandBuffer];
        auto pass = [MTLRenderPassDescriptor renderPassDescriptor];
        auto target = pass.colorAttachments[0];
        target.loadAction = MTLLoadActionClear;
        target.storeAction = MTLStoreActionStore;
        target.clearColor = MTLClearColorMake(0, 0, 0, 0);
        if (frame.backgroundCount()) {
          target.texture = back;
          auto encoder = [buffer renderCommandEncoderWithDescriptor:pass];
          renderer.background(encoder, frame);
          [encoder endEncoding];
        }
        target.texture = out;
        auto encoder = [buffer renderCommandEncoderWithDescriptor:pass];
        renderer.encode(encoder, frame, frame.backgroundCount() ? back : image);
        [encoder endEncoding];
        require(buffer.status == MTLCommandBufferStatusNotEnqueued, "Renderer submitted host work");
        [buffer commit];
        [buffer waitUntilCompleted];
        require(buffer.status == MTLCommandBufferStatusCompleted, "Metal rendering failed");
        [out getBytes:pixels.data() bytesPerRow:side*4 fromRegion:MTLRegionMake2D(0,0,side,side)
           mipmapLevel:0];
      };
      const auto pixel = [&](int x, int y) { return pixels[y*side+x]; };
      frame.reset(64, 64, 2);
      frame.mask({0,0,64,64}, 10);
      frame.rectangle({0,0,64,32}, 0, {1,0,0,0.5f});
      frame.line({0,48,64,48}, 3, {0,1,0,1}, {0,1,0,1});
      render();
      require(pixel(0,0)[3] == 0, "Rounded mask");
      require(pixel(64,20)[0] == 128 && pixel(64,20)[3] == 128, "Premultiplied red");
      require(pixel(64,96)[1] == 255 && pixel(64,119)[3] == 0, "Line or vertical orientation");

      frame.reset(side, side, 1);
      frame.rectangle({0,0,64,128}, 0, {1,0,0,1});
      frame.rectangle({64,0,64,128}, 0, {0,0,1,1});
      frame.glass({16,16,96,96}, 8, {}, {1,1,1,1}, 3, 0);
      require(frame.backgroundCount() == 2, "Glass pass boundary");
      render();
      require(pixel(64,64)[0] > 42 && pixel(64,64)[2] > 128, "Backdrop blur");
      require(pixel(64,2)[0] == 0 && pixel(64,2)[2] == 255, "Glass overdraw");
      frame.reset(side, side, 1);
      frame.rectangle({0,0,128,128}, 0, {0,1,0,.5f});
      frame.glass({16,16,96,96}, 8, {}, {}, 0, 0);
      render();
      require(pixel(64,64)[3] == 128 && pixel(4,4)[3] == 128, "Glass resolved alpha twice");
      frame.reset(side, side, 1);
      frame.shader({0,0,128,128}, 16, 1, {1,0,0,1}, {0,0,1,1}, {2,1,0,0});
      render();
      require(pixel(0,0)[3] == 0 && pixel(64,64)[3] == 255, "Shader mask");
      for (const auto style : {Wallpaper::Aurora, Wallpaper::LiquidGlass, Wallpaper::Contour, Wallpaper::Halftone}) {
        frame.reset(side, side, 1);
        frame.wallpaper({0,0,128,128}, 8, style, {0,0,0,1}, {1,0,0,1}, {0,1,0,1}, {0,0,1,1}, 1, 1, 1, 0);
        require(frame.items().size()==1 && frame.backgroundCount()==0, "Wallpaper should use one pass");
        render();
        require(pixel(0,0)[3]==0 && pixel(64,64)[3]==255, "Wallpaper mask");
        require(pixel(64,64)[0]+pixel(64,64)[1]+pixel(64,64)[2]==0, "Quiet center");
        const auto start=pixels;
        frame.setSeconds(4.5f);
        render();
        size_t changed=0;
        for (size_t i=0;i<pixels.size();++i) if (pixels[i]!=start[i]) ++changed;
        require(changed>200, "Wallpaper animation did not advance");
        frame.reset(side, side, 1);
        frame.wallpaper({0,0,128,128}, 0, style, {0,0,0,1}, {1,0,0,1}, {0,1,0,1}, {0,0,1,1}, 0);
        render();
        require(pixel(1,1)[0]+pixel(1,1)[1]+pixel(1,1)[2]==0, "Zero intensity");
      }
      frame.reset(side, side, 1);
      for (int i = 0; i < 100; ++i)
        frame.rectangle({float(i), 20, 1, 40}, 0, {0,1,0,1});
      render();
      require(pixel(99,44)[1] == 255 && pixel(102,44)[3] == 0, "Instancing");
      frame.reset(side, side, 1, 0.25f);
      frame.traveler({0,64,128,64}, 0, 1, 1, 4, {0,1,1,1}, {}, 0);
      render();
      require(pixel(32,64)[1] == 255 && pixel(96,64)[3] == 0, "Path animation");
      MetalPaths paths(device);
      auto command = [queue commandBufferWithUnretainedReferences];
      Path vector;
      vector.edges = {{1.5f,31,1.5f,0},{31,0,31,31},{8,8,8,24},{24,24,24,8}};
      vector.clip = {{0,30,0,0},{28,0,28,30}};
      Path gradient = vector;
      gradient.paint = Path::Paint::Linear;
      gradient.x = {1.f/32.f,0,0,0};
      gradient.stops = {{{1,0,0,1},0},{{0,0,1,1},1}};
      PathTile tiles[] = {{7,11,32,32,&vector},{40,0,32,32,&gradient}};
      paths.rasterize(command,atlas,tiles);
      [command commit];
      [command waitUntilCompleted];
      require(command.status == MTLCommandBufferStatusCompleted,"Path coverage pass");
      image = atlas;
      frame.reset(side,side,1);
      auto& glyph = frame.add(Brush::Image,{0,0,32,32});
      glyph.style.y = glyph.style.w = 1;
      glyph.fill = {0,1,0,1};
      glyph.data = {7.f/128,11.f/128,.25f,.25f};
      glyph.extra = {0,0,32,27};
      frame.image({32,0,32,32},{40.f/128,0,.25f,.25f},.5f);
      frame.ellipse({70,0,48,16},{0,0,1,1});
      render();
      require(pixel(1,2)[1]==128 && pixel(5,2)[1]==255 && pixel(5,2)[0]==0,"Mask tint and antialiasing");
      require(pixel(16,16)[3]==0 && pixel(29,5)[3]==0 && pixel(3,28)[3]==0,"Winding, clip path or box");
      require(pixel(35,3)[3]==128 && pixel(35,3)[0]>100 && pixel(58,3)[2]>90,"Atlas gradient");
      require(pixel(94,8)[2]==255 && pixel(70,0)[3]==0,"Ellipse");
      std::printf("PASS Metal UI on %s\n", device.name.UTF8String);
      return 0;
    } catch (const std::exception &error) {
      std::fprintf(stderr, "%s\n", error.what());
      return 1;
    }
  }
}
