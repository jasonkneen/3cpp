// Metal shader and pipeline compilation shared by the scene and embedded renderers.
// The caller supplies the device. No process-wide device, window or event loop here.
#pragma once
#import <Metal/Metal.h>
#include <stdexcept>
#include <string>

namespace cpp3::metal {
inline std::string reason(NSError *error) {
  return error.localizedDescription.UTF8String ?: "Metal failed";
}
inline id<MTLLibrary> library(id<MTLDevice> device, const std::string &source) {
  NSError *error = nil;
  auto made = [device newLibraryWithSource:@(source.c_str())
                                  options:nil
                                    error:&error];
  if (!made) throw std::runtime_error(reason(error));
  return made;
}
inline id<MTLRenderPipelineState> build(id<MTLDevice> device,
                                        MTLRenderPipelineDescriptor *descriptor) {
  NSError *error = nil;
  auto made = [device newRenderPipelineStateWithDescriptor:descriptor error:&error];
  if (!made) throw std::runtime_error(reason(error));
  return made;
}
} // namespace cpp3::metal
