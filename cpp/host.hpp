// What src/host.js needs from the Mac to stand in for a browser: loading files,
// reading pictures and passing on the mouse and keyboard.
#pragma once
#import <Accelerate/Accelerate.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <JavaScriptCore/JavaScriptCore.h>
#include <SDL3/SDL.h>
namespace host {
// Loads that have not yet called back.
inline int waiting = 0;
inline JSValue *buffer(JSContext *js, void *bytes, size_t size) {
  return [JSValue valueWithJSValueRef:JSObjectMakeArrayBufferWithBytesNoCopy(
                                          js.JSGlobalContextRef, bytes, size,
                                          [](void *p, void *) { free(p); },
                                          nullptr, nullptr)
                            inContext:js];
}
inline NSData *bytes(JSValue *from, double at, double size) {
  const auto js = from.context.JSGlobalContextRef;
  const auto object = JSValueToObject(js, from.JSValueRef, nullptr);
  const auto all =
      (const char *)JSObjectGetArrayBufferBytesPtr(js, object, nullptr);
  return [NSData dataWithBytesNoCopy:(void *)(all + size_t(at))
                              length:size_t(size)
                        freeWhenDone:NO];
}
// Straight, not premultiplied, sRGB bytes with the top row first.
inline NSDictionary *picture(JSContext *js, NSData *data) {
  const auto source =
      CGImageSourceCreateWithData((__bridge CFDataRef)data, nullptr);
  if (!source)
    return nil;
  const auto image = CGImageSourceCreateImageAtIndex(source, 0, nullptr);
  CFRelease(source);
  if (!image)
    return nil;
  const auto space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  vImage_CGImageFormat format = {};
  format.bitsPerComponent = 8;
  format.bitsPerPixel = 32;
  format.colorSpace = space;
  format.bitmapInfo = uint32_t(kCGImageAlphaLast);
  const size_t w = CGImageGetWidth(image), h = CGImageGetHeight(image);
  vImage_Buffer out = {malloc(w * h * 4), h, w, w * 4};
  const auto error = vImageBuffer_InitWithCGImage(&out, &format, nullptr, image,
                                                  kvImageNoAllocate);
  CGColorSpaceRelease(space);
  CGImageRelease(image);
  if (error) {
    free(out.data);
    return nil;
  }
  return @{
    @"width" : @(w),
    @"height" : @(h),
    @"data" : buffer(js, out.data, w * h * 4)
  };
}
inline void open(JSContext *js, NSString *folder) {
  __weak JSContext *weak = js;
  js[@"__folder"] =
      [NSURL fileURLWithPath:folder isDirectory:YES].absoluteString;
  js[@"__resolveURL"] = ^NSString *(NSString *path, NSString *base) {
    return [NSURL URLWithString:path relativeToURL:[NSURL URLWithString:base]]
        .absoluteURL.absoluteString;
  };
  js[@"__text"] = ^NSString *(JSValue *from, double at, double size) {
    return [[NSString alloc] initWithData:bytes(from, at, size)
                                 encoding:NSUTF8StringEncoding];
  };
  js[@"__image"] = ^NSDictionary *(JSValue *from, double at, double size) {
    return picture(weak, bytes(from, at, size));
  };
  // Answers arrive on the main thread, from the run loop in turn().
  auto session =
      [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration
                                                 .defaultSessionConfiguration
                                    delegate:nil
                               delegateQueue:NSOperationQueue.mainQueue];
  js[@"__fetch"] = ^(NSString *url, JSValue *done) {
    ++waiting;
    [[session
          dataTaskWithURL:[NSURL URLWithString:url]
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *e) {
          --waiting;
          if (e || !data) {
            [done callWithArguments:@[ @0 ]];
            return;
          }
          const auto copy = malloc(data.length + 1);
          [data getBytes:copy length:data.length];
          const auto status = [response isKindOfClass:NSHTTPURLResponse.class]
                                  ? ((NSHTTPURLResponse *)response).statusCode
                                  : 200;
          [done callWithArguments:@[
            @(status), buffer(weak, copy, data.length)
          ]];
        }] resume];
  };
}
// Lets finished loads and compiled modules call back.
inline void turn(double seconds) {
  CFRunLoopRunInMode(kCFRunLoopDefaultMode, seconds, false);
}
// The names a browser gives keys, which go by position on the keyboard.
inline NSString *keyCode(SDL_Scancode key) {
  if (key >= SDL_SCANCODE_A && key <= SDL_SCANCODE_Z)
    return [NSString stringWithFormat:@"Key%c", 'A' + key - SDL_SCANCODE_A];
  if (key >= SDL_SCANCODE_1 && key <= SDL_SCANCODE_0)
    return
        [NSString stringWithFormat:@"Digit%d", (key - SDL_SCANCODE_1 + 1) % 10];
  if (key >= SDL_SCANCODE_F1 && key <= SDL_SCANCODE_F12)
    return [NSString stringWithFormat:@"F%d", key - SDL_SCANCODE_F1 + 1];
  switch (key) {
  case SDL_SCANCODE_LEFT:
    return @"ArrowLeft";
  case SDL_SCANCODE_RIGHT:
    return @"ArrowRight";
  case SDL_SCANCODE_UP:
    return @"ArrowUp";
  case SDL_SCANCODE_DOWN:
    return @"ArrowDown";
  case SDL_SCANCODE_SPACE:
    return @"Space";
  case SDL_SCANCODE_RETURN:
    return @"Enter";
  case SDL_SCANCODE_TAB:
    return @"Tab";
  case SDL_SCANCODE_BACKSPACE:
    return @"Backspace";
  case SDL_SCANCODE_LSHIFT:
    return @"ShiftLeft";
  case SDL_SCANCODE_RSHIFT:
    return @"ShiftRight";
  case SDL_SCANCODE_LCTRL:
    return @"ControlLeft";
  case SDL_SCANCODE_RCTRL:
    return @"ControlRight";
  case SDL_SCANCODE_LALT:
    return @"AltLeft";
  case SDL_SCANCODE_RALT:
    return @"AltRight";
  case SDL_SCANCODE_LGUI:
    return @"MetaLeft";
  case SDL_SCANCODE_RGUI:
    return @"MetaRight";
  case SDL_SCANCODE_MINUS:
    return @"Minus";
  case SDL_SCANCODE_EQUALS:
    return @"Equal";
  case SDL_SCANCODE_LEFTBRACKET:
    return @"BracketLeft";
  case SDL_SCANCODE_RIGHTBRACKET:
    return @"BracketRight";
  case SDL_SCANCODE_SEMICOLON:
    return @"Semicolon";
  case SDL_SCANCODE_APOSTROPHE:
    return @"Quote";
  case SDL_SCANCODE_GRAVE:
    return @"Backquote";
  case SDL_SCANCODE_COMMA:
    return @"Comma";
  case SDL_SCANCODE_PERIOD:
    return @"Period";
  case SDL_SCANCODE_SLASH:
    return @"Slash";
  case SDL_SCANCODE_BACKSLASH:
    return @"Backslash";
  default:
    return @"";
  }
}
inline NSString *keyName(const SDL_KeyboardEvent &e) {
  const auto code = keyCode(e.scancode);
  if (e.scancode == SDL_SCANCODE_SPACE)
    return @" ";
  for (NSString *side in @[ @"Left", @"Right" ])
    if ([code hasSuffix:side] && ![code hasPrefix:@"Arrow"] &&
        ![code hasPrefix:@"Bracket"])
      return [code substringToIndex:code.length - side.length];
  const auto typed = SDL_GetKeyFromScancode(e.scancode, e.mod, false);
  if (typed > 32 && typed < 127)
    return [NSString stringWithFormat:@"%c", char(typed)];
  return code;
}
inline void input(JSContext *js, const SDL_Event &e, SDL_Window *window) {
  const auto mods = SDL_GetModState();
  NSMutableDictionary *fields = [@{
    @"shiftKey" : @(bool(mods & SDL_KMOD_SHIFT)),
    @"ctrlKey" : @(bool(mods & SDL_KMOD_CTRL)),
    @"altKey" : @(bool(mods & SDL_KMOD_ALT)),
    @"metaKey" : @(bool(mods & SDL_KMOD_GUI))
  } mutableCopy];
  NSString *type = nil;
  const auto place = [&](float x, float y) {
    float px, py;
    const auto held = SDL_GetMouseState(&px, &py);
    fields[@"clientX"] = fields[@"offsetX"] = @(x);
    fields[@"clientY"] = fields[@"offsetY"] = @(y);
    fields[@"buttons"] = @((held & SDL_BUTTON_LMASK ? 1 : 0) |
                           (held & SDL_BUTTON_RMASK ? 2 : 0) |
                           (held & SDL_BUTTON_MMASK ? 4 : 0));
  };
  switch (e.type) {
  case SDL_EVENT_MOUSE_MOTION:
    type = @"pointermove";
    place(e.motion.x, e.motion.y);
    fields[@"button"] = @-1;
    fields[@"movementX"] = @(e.motion.xrel);
    fields[@"movementY"] = @(e.motion.yrel);
    break;
  case SDL_EVENT_MOUSE_BUTTON_DOWN:
  case SDL_EVENT_MOUSE_BUTTON_UP:
    type = e.button.down ? @"pointerdown" : @"pointerup";
    place(e.button.x, e.button.y);
    fields[@"button"] = @(e.button.button - 1);
    break;
  case SDL_EVENT_MOUSE_WHEEL:
    type = @"wheel";
    place(e.wheel.mouse_x, e.wheel.mouse_y);
    // SDL counts a tenth of the pixels a trackpad moved, away from the user.
    fields[@"deltaX"] = @(e.wheel.x * 10);
    fields[@"deltaY"] = @(e.wheel.y * -10);
    fields[@"deltaMode"] = @0;
    break;
  case SDL_EVENT_WINDOW_MOUSE_LEAVE:
    type = @"pointerleave";
    break;
  case SDL_EVENT_KEY_DOWN:
  case SDL_EVENT_KEY_UP:
    type = e.key.down ? @"keydown" : @"keyup";
    fields[@"code"] = keyCode(e.key.scancode);
    fields[@"key"] = keyName(e.key);
    fields[@"repeat"] = @(bool(e.key.repeat));
    break;
  case SDL_EVENT_WINDOW_RESIZED:
  case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED: {
    int w, h;
    SDL_GetWindowSize(window, &w, &h);
    [js[@"__resized"] callWithArguments:@[
      @(w), @(h), @(SDL_GetWindowPixelDensity(window))
    ]];
    return;
  }
  default:
    return;
  }
  [js[@"__input"] callWithArguments:@[ type, fields ]];
}
} // namespace host
