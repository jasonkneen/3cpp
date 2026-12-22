#include "shapes.hpp"
#include "compile.hpp"
#import <JavaScriptCore/JavaScriptCore.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#include <SDL3/SDL.h>
#include <vector>
using namespace cpp3;
static void check(bool ok, NSString *msg = @"Invalid renderer input") {
  if (!ok) {
    fprintf(stderr, "%s\n", msg.UTF8String);
    exit(1);
  }
}
static NSString *readFile(NSString *file) {
  NSError *err = nil;
  auto s = [NSString
      stringWithContentsOfFile:[NSBundle.mainBundle.executablePath
                                       .stringByDeletingLastPathComponent
                                   stringByAppendingPathComponent:file]
                      encoding:NSUTF8StringEncoding
                         error:&err];
  check(s != nil, err.localizedDescription);
  return s;
}
static NSData *bytes(JSValue *a, JSTypedArrayType type) {
  auto ctx = a.context.JSGlobalContextRef;
  check(JSValueGetTypedArrayType(ctx, a.JSValueRef, nullptr) == type);
  auto obj = JSValueToObject(ctx, a.JSValueRef, nullptr);
  auto len = JSObjectGetTypedArrayByteLength(ctx, obj, nullptr);
  auto offset = JSObjectGetTypedArrayByteOffset(ctx, obj, nullptr);
  check(offset == 0);
  auto p = JSObjectGetTypedArrayBytesPtr(ctx, obj, nullptr);
  check(p || !len);
  return [NSData dataWithBytes:p length:len];
}
// The contents of a typed array, to read or fill in place.
template <class T> static T *numbers(JSValue *a, size_t count) {
  if (a.isNull || a.isUndefined)
    return nullptr;
  auto ctx = a.context.JSGlobalContextRef;
  check(JSValueGetTypedArrayType(ctx, a.JSValueRef, nullptr) ==
        (std::is_same_v<T, unsigned> || std::is_same_v<T, Track>
             ? kJSTypedArrayTypeUint32Array
         : std::is_same_v<T, float> || std::is_same_v<T, Vertex>
             ? kJSTypedArrayTypeFloat32Array
             : kJSTypedArrayTypeFloat64Array));
  auto obj = JSValueToObject(ctx, a.JSValueRef, nullptr);
  check(JSObjectGetTypedArrayByteOffset(ctx, obj, nullptr) == 0 &&
        JSObjectGetTypedArrayByteLength(ctx, obj, nullptr) >=
            count * sizeof(T));
  return static_cast<T *>(JSObjectGetTypedArrayBytesPtr(ctx, obj, nullptr));
}
static std::vector<double> matrix(JSValue *a) {
  std::vector<double> m;
  for (NSNumber *x in a.toArray)
    m.push_back(x.doubleValue);
  check(m.size() == 16);
  return m;
}
// What src/engine.js calls. Arrays are read and filled in where they are.
static NSDictionary *maths() {
  using A = JSValue *;
  using N = unsigned;
  return @{
    @"bounds" : ^(A p, N n, A out) {
      bounds(numbers<double>(p, 3 * n), n, numbers<double>(out, 10));
    },
    @"normals" : ^bool(A p, N n, A index, N count, A out) {
      return normals(numbers<double>(p, 3 * n), n,
                     numbers<unsigned>(index, count), count,
                     numbers<float>(out, 3 * n));
    },
    @"transform" : ^(A p, A normal, N n, A m, A outP, A outN) {
      transform(numbers<double>(p, 3 * n), numbers<double>(normal, 3 * n), n,
                numbers<double>(m, 16), numbers<double>(outP, 3 * n),
                numbers<double>(outN, 3 * n));
    },
    @"palette" : ^(A matrices, N n, A out) {
      palette(numbers<double>(matrices, 32 * (n + 1)), n,
              numbers<float>(out, 16 * n));
    },
    @"pack" : ^int(N n, A position, A normal, A color, A uv, A distance,
                   A index, N count, bool wire, bool loop, A joints, A weights,
                   A palette, N bones, A vertices, A indices) {
      return pack({n, numbers<float>(position, 3 * n),
                   numbers<float>(normal, 3 * n), numbers<float>(color, 3 * n),
                   numbers<float>(uv, 2 * n), numbers<float>(distance, n),
                   numbers<unsigned>(index, count), count, wire, loop,
                   numbers<unsigned>(joints, 4 * n),
                   numbers<float>(weights, 4 * n),
                   numbers<float>(palette, 16 * bones), bones},
                  numbers<Vertex>(vertices, n),
                  numbers<unsigned>(indices, 2 * count + 1));
    },
    @"reach" : ^bool(A target, A copies, N count) {
      return reach(*numbers<Target>(target, 1),
                   numbers<double>(copies, 16 * count), count);
    },
    @"strike" : ^N(A target, A copies, N count, A p, N n, A index, N first,
                   N last, N side) {
      return strike(*numbers<Target>(target, 1),
                    numbers<double>(copies, 16 * count), count,
                    numbers<double>(p, 3 * n), n,
                    numbers<unsigned>(index, last), first, last, side);
    },
    @"struck" : ^(A out) {
      struck(numbers<Hit>(out, hits.size()));
    },
    @"keepClip" : ^N(A times, A values, A tracks, N count) {
      return keepClip(numbers<double>(times, 0), numbers<double>(values, 0),
                      numbers<Track>(tracks, count), count);
    },
    @"sampleClip" : ^(N id, double time, A out) {
      sampleClip(id, time, numbers<double>(out, 0));
    },
    @"makeShape" : ^(N kind, A values, N count, A sizes) {
      makeShape(Kind(kind), numbers<double>(values, count), count,
                numbers<unsigned>(sizes, 3));
    },
    @"edges" : ^N(A p, N n, A index, N count, double threshold) {
      return edges(numbers<double>(p, 3 * n), n,
                   numbers<unsigned>(index, count), count, threshold);
    },
    @"takeShape" : ^(A position, A normal, A uv, A index, A groups) {
      takeShape(numbers<float>(position, shape.position.size()),
                numbers<float>(normal, shape.normal.size()),
                numbers<float>(uv, shape.uv.size()),
                numbers<unsigned>(index, shape.index.size()),
                numbers<unsigned>(groups, shape.groups.size()));
    },
    @"dropClip" : ^(N id) {
      dropClip(id);
    }
  };
}
int main(int argc, char **argv) {
  @autoreleasepool {
    bool test = argc > 1 && !strcmp(argv[1], "--test");
    auto gpu = MTLCreateSystemDefaultDevice();
    check(gpu != nil, @"Metal unavailable");
    auto queue = [gpu newCommandQueue];
    SDL_Window *win = nullptr;
    SDL_MetalView surface = nullptr;
    CAMetalLayer *layer = nil;
    if (!test) {
      check(SDL_Init(SDL_INIT_VIDEO), @(SDL_GetError()));
      win = SDL_CreateWindow("3cpp  /  Metal", 960, 640, SDL_WINDOW_METAL);
      check(win != nullptr, @(SDL_GetError()));
      surface = SDL_Metal_CreateView(win);
      check(surface != nullptr);
      layer = (__bridge CAMetalLayer *)SDL_Metal_GetLayer(surface);
      layer.device = gpu;
      layer.framebufferOnly = NO;
      layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
    }
    auto depths = [NSMutableArray array];
    auto pipelines=[NSMutableDictionary dictionary];
    auto samplerDesc=[MTLSamplerDescriptor new];
    samplerDesc.minFilter=samplerDesc.magFilter=MTLSamplerMinMagFilterLinear;
    samplerDesc.mipFilter=MTLSamplerMipFilterLinear;
    auto sampler=[gpu newSamplerStateWithDescriptor:samplerDesc];
    auto makeFunction=^id<MTLFunction>(NSString *source,bool vertex){
      NSError *error=nil;
      try {
        auto translated=translate(source.UTF8String,vertex);
        auto lib=[gpu newLibraryWithSource:@(translated.c_str()) options:nil error:&error];
        check(lib!=nil,error.localizedDescription);
        auto function=[lib newFunctionWithName:@"main0"];
        check(function!=nil,@"Missing shader entry point");
        return function;
      }catch(const std::exception &e){
        fprintf(stderr,"%s\n",e.what());exit(1);
      }
    };
    auto compile=^(unsigned key,NSString *vs,NSString *fs){
      NSError *error=nil;
      auto p=[MTLRenderPipelineDescriptor new];
      p.vertexFunction=makeFunction(vs,true);
      p.fragmentFunction=makeFunction(fs,false);
      auto layout=[MTLVertexDescriptor vertexDescriptor];
      layout.layouts[0].stride=sizeof(Vertex);
      for(int a=0;a<4;a++){
        layout.attributes[a].format=a==3?MTLVertexFormatFloat2:MTLVertexFormatFloat3;
        layout.attributes[a].offset=3*a*sizeof(float);
        layout.attributes[a].bufferIndex=0;
      }
      p.vertexDescriptor=layout;
      p.depthAttachmentPixelFormat=MTLPixelFormatDepth32Float;
      auto c=p.colorAttachments[0];
      c.pixelFormat=MTLPixelFormatBGRA8Unorm;
      c.sourceRGBBlendFactor=MTLBlendFactorSourceAlpha;
      c.destinationRGBBlendFactor=c.destinationAlphaBlendFactor=MTLBlendFactorOneMinusSourceAlpha;
      for(unsigned i=0;i<2;i++){
        c.blendingEnabled=i;
        auto state=[gpu newRenderPipelineStateWithDescriptor:p error:&error];
        check(state!=nil,error.localizedDescription);
        pipelines[@(2*key+i)]=state;
      }
    };
    for (int i = 0; i < 4; i++) {
      auto d = [MTLDepthStencilDescriptor new];
      d.depthCompareFunction =
          i & 1 ? MTLCompareFunctionAlways : MTLCompareFunctionLessEqual;
      d.depthWriteEnabled = i == 0;
      [depths addObject:[gpu newDepthStencilStateWithDescriptor:d]];
    }
    auto vertices = [NSMutableDictionary dictionary],
         indices = [NSMutableDictionary dictionary],
         textures = [NSMutableDictionary dictionary];
    __block id<MTLTexture> target = nil, z = nil;
    __block id<MTLCommandBuffer> cmd = nil;
    __block id<MTLRenderCommandEncoder> enc = nil;
    auto js = [JSContext new];
    js.exceptionHandler = ^(JSContext *ctx, JSValue *e) {
      NSLog(@"%@ %@", e, e[@"stack"]);
      exit(1);
    };
    js[@"__metal"] = @{
      @"name" : @"Metal",
      @"compile":compile,
      @"maths" : maths(),
      @"arrange" : ^(unsigned depth, JSValue *items, unsigned count,
                     JSValue *view, JSValue *order) {
        arrange(frameAt(depth), numbers<Item>(items, count), count,
                *numbers<View>(view, 1), numbers<Order>(order, count));
      },
      @"replace" : ^(unsigned depth, unsigned item, JSValue *world) {
        replace(frameAt(depth), item, matrix(world).data());
      },
      @"placeCopy" : ^(unsigned depth, unsigned item, JSValue *local) {
        placeCopy(frameAt(depth), item, matrix(local).data());
      },
      @"sort" : ^(JSValue *keys, unsigned count) {
        sortKeys(numbers<RenderKey>(keys, count), count);
      },
      @"begin" : ^(int w, int h, double r, double g, double b, double alpha){
          check(w > 0 && h > 0 && w <= 16384 && h <= 16384 && !enc);
    if (target.width != w || target.height != h) {
      auto desc = [MTLTextureDescriptor
          texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                                       width:w
                                      height:h
                                   mipmapped:NO];
      desc.usage = MTLTextureUsageRenderTarget;
      desc.storageMode = test ? MTLStorageModeShared : MTLStorageModePrivate;
      target = [gpu newTextureWithDescriptor:desc];
      desc.pixelFormat = MTLPixelFormatDepth32Float;
      desc.storageMode = MTLStorageModePrivate;
      z = [gpu newTextureWithDescriptor:desc];
      check(target && z);
      if (layer) {
        SDL_SetWindowSize(win, w, h);
        layer.drawableSize = CGSizeMake(w, h);
      }
    }
    cmd = [queue commandBuffer];
    auto pass = [MTLRenderPassDescriptor renderPassDescriptor];
    auto color = pass.colorAttachments[0];
    color.texture = target;
    color.loadAction = MTLLoadActionClear;
    color.storeAction = MTLStoreActionStore;
    color.clearColor = MTLClearColorMake(r, g, b, alpha);
    pass.depthAttachment.texture = z;
    pass.depthAttachment.loadAction = MTLLoadActionClear;
    pass.depthAttachment.clearDepth = 1;
    enc = [cmd renderCommandEncoderWithDescriptor:pass];
  }
  ,
 @"upload":^(unsigned i,JSValue *v,JSValue *ix){
 auto a=bytes(v,kJSTypedArrayTypeFloat32Array),b=bytes(ix,kJSTypedArrayTypeUint32Array);
 check(a.length%sizeof(Vertex)==0);
 if(!b.length)return;
 for(size_t j=0;j<b.length/4;j++)check(((const unsigned*)b.bytes)[j]<a.length/sizeof(Vertex));
 vertices[@(i)]=[gpu newBufferWithBytes:a.bytes length:a.length options:MTLResourceStorageModeShared];
 indices[@(i)]=[gpu newBufferWithBytes:b.bytes length:b.length options:MTLResourceStorageModeShared];
 },
 @"texture":^(unsigned i,unsigned w,unsigned h,JSValue *v,bool srgb){
 auto a=bytes(v,kJSTypedArrayTypeUint8Array);check(w&&h&&w<=16384&&h<=16384&&a.length==4ull*w*h);
 auto desc=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:srgb?MTLPixelFormatRGBA8Unorm_sRGB:MTLPixelFormatRGBA8Unorm width:w height:h mipmapped:YES];
 desc.storageMode=MTLStorageModeShared;
 auto t=[gpu newTextureWithDescriptor:desc];check(t!=nil);
 [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:a.bytes bytesPerRow:w*4];
 if(t.mipmapLevelCount>1){auto upload=[queue commandBuffer];auto blit=[upload blitCommandEncoder];[blit generateMipmapsForTexture:t];[blit endEncoding];[upload commit];}
 textures[@(i)]=t;
 },
 @"draw":^(unsigned key,unsigned i,unsigned tex,JSValue *v,unsigned flags,unsigned mode,unsigned start,unsigned n,unsigned copies,unsigned batch,unsigned depth,int item){
 auto data=[NSMutableData dataWithData:bytes(v,kJSTypedArrayTypeFloat32Array)];
 check(data.length==sizeof(Draw));
 const auto &at=placed(frameAt(depth),item);
 fill(*static_cast<Draw*>(data.mutableBytes),at);
 if(at.mirrored)flags|=Flip;
 id<MTLBuffer> ib=indices[@(i)];
 check(enc&&ib&&textures[@(tex)]&&mode<=Strip&&validRange(start,n,ib.length/4)&&data.length==sizeof(Draw));
 [enc setRenderPipelineState:pipelines[@(2*key+(flags&1))]];[enc setDepthStencilState:depths[(flags>>1)&3]];
 [enc setCullMode:flags&Double?MTLCullModeNone:flags&Back?MTLCullModeFront:MTLCullModeBack];
 [enc setFrontFacingWinding:flags&Flip?MTLWindingClockwise:MTLWindingCounterClockwise];
 [enc setVertexBuffer:vertices[@(i)] offset:0 atIndex:0];
 [enc setVertexBytes:data.bytes length:data.length atIndex:1];[enc setFragmentBytes:data.bytes length:data.length atIndex:1];
 [enc setFragmentSamplerState:sampler atIndex:0];
 [enc setFragmentTexture:textures[@(tex)] atIndex:0];
 static constexpr MTLPrimitiveType modes[]={MTLPrimitiveTypeTriangle,MTLPrimitiveTypeLine,MTLPrimitiveTypePoint,MTLPrimitiveTypeLineStrip};
 [enc drawIndexedPrimitives:modes[mode] indexCount:n indexType:MTLIndexTypeUInt32 indexBuffer:ib indexBufferOffset:start*4];
 },
 @"release":^(unsigned i,bool tex){if(tex)textures[@(i)]=nil;else {vertices[@(i)]=nil;indices[@(i)]=nil;}},
 @"dispose":^{[pipelines removeAllObjects];[textures removeAllObjects];[vertices removeAllObjects];[indices removeAllObjects];},
 @"end":^{
 [enc endEncoding];enc=nil;
 if(layer){auto drawable=[layer nextDrawable];if(drawable&&drawable.texture.width==target.width&&drawable.texture.height==target.height){
 auto blit=[cmd blitCommandEncoder];[blit copyFromTexture:target toTexture:drawable.texture];[blit endEncoding];[cmd presentDrawable:drawable];}}
 [cmd commit];if(test){[cmd waitUntilCompleted];check(cmd.status==MTLCommandBufferStatusCompleted,cmd.error.localizedDescription);}cmd=nil;
 }
};
js[@"__resolveURL"] = ^NSString *(NSString *path, NSString *base) {
  return [NSURL URLWithString:path relativeToURL:[NSURL URLWithString:base]].absoluteURL.absoluteString;
};
js[@"print"] = ^(JSValue *s) {
  NSLog(@"%@", s);
};
[js evaluateScript:readFile(@"host.js")];
[js evaluateScript:readFile(@"scene.js")];
auto start = SDL_GetTicks();
do {
  @autoreleasepool {
    SDL_Event event;
    while (!test && SDL_PollEvent(&event))
      if (event.type == SDL_EVENT_QUIT ||
          (event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_ESCAPE))
        goto done;
    [js[@"__tick"] callWithArguments:@[ @(test ? 0 : SDL_GetTicks() - start) ]];
    if (!test)
      SDL_Delay(1);
  }
} while (!test);
if(argc>3) {
  check(!strcmp(argv[3],"--rear"),@"Unknown test pose");
  [js[@"demo"][@"rear"] callWithArguments:@[@YES,@YES]];
}
check(target != nil, @"Scene did not render");
{
  auto w = target.width, h = target.height;
  std::vector<unsigned char> buf(w * h * 4);
  [target getBytes:buf.data()
       bytesPerRow:w * 4
        fromRegion:MTLRegionMake2D(0, 0, w, h)
       mipmapLevel:0];
  auto f = fopen(argc>2?argv[2]:"dist/frame.ppm", "wb");
  check(f);
  fprintf(f, "P6\n%lu %lu\n255\n", w, h);
  for (size_t j = 0; j < buf.size(); j += 4) {
    fputc(buf[j + 2], f);
    fputc(buf[j + 1], f);
    fputc(buf[j], f);
  }
  fclose(f);
  printf("Metal %s %lux%lu\n", gpu.name.UTF8String, w, h);
}
done : if (surface) SDL_Metal_DestroyView(surface);
if (win)
  SDL_DestroyWindow(win);
if (!test)
  SDL_Quit();
}
}
