// What src/host.js needs from Linux and Windows to stand in for a browser:
// loading files, reading pictures and passing on the mouse and keyboard. The
// quickjs-ng counterpart to cpp/host.hpp, which does the same for the Mac
// through JavaScriptCore.
#pragma once
#include <SDL3/SDL.h>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <quickjs.h>
#include <string>
#include <vector>
#define STBI_NO_STDIO
#define STB_IMAGE_IMPLEMENTATION
#include <stb_image.h>
namespace host {
// Loads that have not yet called back. Every fetch here is a local file read
// finished before it returns, so this never actually goes above zero; it
// exists so scene.js's load-then-run wait works the same as on the Mac.
inline int waiting = 0;
inline JSValue global(JSContext *js, const char *name) {
  const auto g = JS_GetGlobalObject(js);
  const auto v = JS_GetPropertyStr(js, g, name);
  JS_FreeValue(js, g);
  return v;
}
inline void call(JSContext *js, const char *name, int argc, JSValueConst *argv) {
  const auto f = global(js, name);
  const auto r = JS_Call(js, f, JS_UNDEFINED, argc, argv);
  if (JS_IsException(r)) {
    const auto e = JS_GetException(js);
    fprintf(stderr, "%s\n", JS_ToCString(js, e));
    exit(1);
  }
  JS_FreeValue(js, f);
  JS_FreeValue(js, r);
}
inline JSValue buffer(JSContext *js, void *bytes, size_t size) {
  // quickjs-ng's one realloc/free callback: asked to shrink to zero, it frees
  // and must return null; this buffer is never resized, so that is its only
  // call.
  return JS_NewArrayBuffer(
      js, (uint8_t *)bytes, size, 0,
      [](JSRuntime *, void *, void *p, size_t size) -> void * {
        if (!size)
          free(p);
        return nullptr;
      },
      nullptr, false);
}
// bytes(from, at, size): from is always a plain ArrayBuffer by the time
// src/host.js calls here, as it is for the Mac.
inline uint8_t *bytes(JSContext *js, JSValueConst from, double at) {
  size_t size = 0;
  const auto all = JS_GetArrayBuffer(js, &size, from);
  return all ? all + size_t(at) : nullptr;
}
static JSValue qjs_text(JSContext *js, JSValueConst, int n, JSValueConst *v) {
  if (n < 3)
    return JS_UNDEFINED;
  double at = 0, size = 0;
  JS_ToFloat64(js, &at, v[1]);
  JS_ToFloat64(js, &size, v[2]);
  const auto p = bytes(js, v[0], at);
  return p ? JS_NewStringLen(js, (const char *)p, size_t(size)) : JS_UNDEFINED;
}
// Straight, not premultiplied, sRGB bytes with the top row first, as the
// Mac's picture() promises.
static JSValue qjs_image(JSContext *js, JSValueConst, int n, JSValueConst *v) {
  if (n < 3)
    return JS_UNDEFINED;
  double at = 0, size = 0;
  JS_ToFloat64(js, &at, v[1]);
  JS_ToFloat64(js, &size, v[2]);
  const auto p = bytes(js, v[0], at);
  if (!p)
    return JS_UNDEFINED;
  int w, h, channels;
  const auto decoded =
      stbi_load_from_memory(p, int(size), &w, &h, &channels, 4);
  if (!decoded)
    return JS_UNDEFINED;
  const auto out = JS_NewObject(js);
  JS_SetPropertyStr(js, out, "width", JS_NewInt32(js, w));
  JS_SetPropertyStr(js, out, "height", JS_NewInt32(js, h));
  JS_SetPropertyStr(js, out, "data", buffer(js, decoded, size_t(w) * h * 4));
  return out;
}
inline std::string folder;
// True for a path this app already treats as resolved: an http(s)/file(:)
// address, or an absolute filesystem path. Returning one of these unchanged
// is what stops a loader resolving its own already-resolved base a second
// time against __folder and doubling the folder onto the front of it.
inline bool isAbsolute(const std::string &s) {
  return s.rfind("http://", 0) == 0 || s.rfind("https://", 0) == 0 ||
         s.rfind("file://", 0) == 0 || s.rfind("data:", 0) == 0 ||
         (!s.empty() && s[0] == '/');
}
// The directory part of a resolved path or URL: up to and including its
// last '/', or the whole thing if it already ends in one.
inline std::string directoryOf(const std::string &s) {
  const auto slash = s.find_last_of('/');
  return slash == std::string::npos ? s : s.substr(0, slash);
}
// Collapses "." and ".." segments the way joining two paths with "/" can
// introduce, so a loader that resolves its own URL a second time against
// itself still lands on one clean path instead of growing "/./" forever.
inline std::string normalize(const std::string &s) {
  const bool fromRoot = !s.empty() && s[0] == '/';
  std::vector<std::string> parts;
  for (size_t i = 0, n = s.size(); i <= n;) {
    const auto next = s.find('/', i);
    const auto part = s.substr(i, (next == std::string::npos ? n : next) - i);
    if (part == "..") {
      if (!parts.empty())
        parts.pop_back();
    } else if (!part.empty() && part != ".") {
      parts.push_back(part);
    }
    if (next == std::string::npos)
      break;
    i = next + 1;
  }
  std::string out = fromRoot ? "/" : "";
  for (size_t i = 0; i < parts.size(); ++i)
    out += (i ? "/" : "") + parts[i];
  return out;
}
// Resolves a URL against a base the way src/host.js's URL class expects:
// an address this app already considers absolute is kept as-is; anything
// else is read as a file relative to base's own directory, or to the app's
// folder when there is no base.
static JSValue qjs_resolveURL(JSContext *js, JSValueConst, int n,
                              JSValueConst *v) {
  if (n < 1)
    return JS_UNDEFINED;
  size_t len = 0;
  const auto path = JS_ToCStringLen(js, &len, v[0]);
  std::string s(path, len);
  JS_FreeCString(js, path);
  if (isAbsolute(s))
    return JS_NewStringLen(js, s.data(), s.size());
  std::string base;
  if (n > 1) {
    size_t blen = 0;
    const auto b = JS_ToCStringLen(js, &blen, v[1]);
    base.assign(b, blen);
    JS_FreeCString(js, b);
  }
  const auto dir = base.empty() ? folder : directoryOf(base);
  const auto resolved = normalize(dir + "/" + s);
  return JS_NewStringLen(js, resolved.data(), resolved.size());
}
// Decodes a base64 payload, the only encoding this app's data: URLs use
// (always a PNG picture so far). Invalid input yields an empty vector, which
// reads downstream as "no body" the same as a failed fetch does.
inline std::vector<uint8_t> base64Decode(const std::string &s) {
  int val[256];
  std::fill(std::begin(val), std::end(val), -1);
  const char *chars =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (int i = 0; i < 64; ++i)
    val[(unsigned char)chars[i]] = i;
  std::vector<uint8_t> out;
  int bits = 0, buffer = 0;
  for (const char c : s) {
    if (c == '=')
      break;
    const auto v = (unsigned char)c < 256 ? val[(unsigned char)c] : -1;
    if (v < 0)
      continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back((uint8_t)(buffer >> bits));
    }
  }
  return out;
}
// Files beside the app, data: addresses and the web. There is no network
// client here yet (see the desktop report): an http(s) URL fails the same
// as a broken connection would.
static JSValue qjs_fetch(JSContext *js, JSValueConst, int n, JSValueConst *v) {
  if (n < 2)
    return JS_UNDEFINED;
  size_t len = 0;
  const auto url = JS_ToCStringLen(js, &len, v[0]);
  std::string path(url, len);
  JS_FreeCString(js, url);
  const auto fail = [&] {
    JSValueConst args[] = {JS_NewInt32(js, 0), JS_UNDEFINED};
    JS_Call(js, v[1], JS_UNDEFINED, 2, args);
  };
  if (path.rfind("data:", 0) == 0) {
    const auto comma = path.find(',');
    if (comma == std::string::npos)
      return fail(), JS_UNDEFINED;
    const auto header = path.substr(5, comma - 5);
    auto body = header.find(";base64") != std::string::npos
                    ? base64Decode(path.substr(comma + 1))
                    : std::vector<uint8_t>(path.begin() + comma + 1,
                                            path.end());
    const auto size = body.size();
    const auto data = (uint8_t *)malloc(size);
    memcpy(data, body.data(), size);
    JSValueConst args[] = {JS_NewInt32(js, 200), buffer(js, data, size)};
    JS_Call(js, v[1], JS_UNDEFINED, 2, args);
    return JS_UNDEFINED;
  }
  if (path.rfind("file://", 0) == 0)
    path = path.substr(7);
  else if (path.rfind("http://", 0) == 0 || path.rfind("https://", 0) == 0)
    return fail(), JS_UNDEFINED;
  auto f = fopen(path.c_str(), "rb");
  if (!f)
    return fail(), JS_UNDEFINED;
  fseek(f, 0, SEEK_END);
  const auto size = ftell(f);
  fseek(f, 0, SEEK_SET);
  const auto data = (uint8_t *)malloc(size);
  const auto got = fread(data, 1, size, f);
  fclose(f);
  JSValueConst args[] = {JS_NewInt32(js, 200), buffer(js, data, got)};
  JS_Call(js, v[1], JS_UNDEFINED, 2, args);
  return JS_UNDEFINED;
}
inline void open(JSContext *js, const std::string &appFolder) {
  folder = appFolder;
  const auto g = JS_GetGlobalObject(js);
  JS_SetPropertyStr(js, g, "__folder", JS_NewString(js, (folder + "/").c_str()));
  JS_SetPropertyStr(js, g, "__resolveURL",
                    JS_NewCFunction(js, qjs_resolveURL, "__resolveURL", 2));
  JS_SetPropertyStr(js, g, "__text", JS_NewCFunction(js, qjs_text, "__text", 3));
  JS_SetPropertyStr(js, g, "__image",
                    JS_NewCFunction(js, qjs_image, "__image", 3));
  JS_SetPropertyStr(js, g, "__fetch", JS_NewCFunction(js, qjs_fetch, "__fetch", 2));
  JS_FreeValue(js, g);
}
// Promises that failed with nothing to catch them, and why. One that finds a
// handler before the pending jobs run out was caught after all.
inline std::vector<std::pair<void *, std::string>> uncaught;
inline void trackRejections(JSRuntime *rt) {
  JS_SetHostPromiseRejectionTracker(
      rt,
      [](JSContext *js, JSValueConst promise, JSValueConst reason, bool handled,
         void *) {
        void *const key = JS_VALUE_GET_PTR(promise);
        if (handled) {
          std::erase_if(uncaught, [&](auto &u) { return u.first == key; });
          return;
        }
        const auto s = JS_ToCString(js, reason);
        uncaught.emplace_back(key, s ? s : "?");
        JS_FreeCString(js, s);
      },
      nullptr);
}
// Lets any pending quickjs job run. There is nothing async waiting on real
// I/O here, so this never has to sleep the way the Mac's turn() does. A game
// plays on after an uncaught failure, as it would in a browser, but a headless
// run stops: whatever it was waiting for is not coming.
inline void turn(JSRuntime *rt, bool headless) {
  JSContext *ctx;
  while (JS_IsJobPending(rt))
    JS_ExecutePendingJob(rt, &ctx);
  for (const auto &[_, why] : uncaught)
    fprintf(stderr, "Unhandled rejection: %s\n", why.c_str());
  if (headless && !uncaught.empty())
    exit(1);
  uncaught.clear();
}
// The names a browser gives keys, which go by position on the keyboard. Same
// table as cpp/host.hpp, without the Objective-C.
inline std::string keyCode(SDL_Scancode key) {
  if (key >= SDL_SCANCODE_A && key <= SDL_SCANCODE_Z)
    return std::string("Key") + char('A' + key - SDL_SCANCODE_A);
  if (key >= SDL_SCANCODE_1 && key <= SDL_SCANCODE_0)
    return "Digit" + std::to_string((key - SDL_SCANCODE_1 + 1) % 10);
  if (key >= SDL_SCANCODE_F1 && key <= SDL_SCANCODE_F12)
    return "F" + std::to_string(key - SDL_SCANCODE_F1 + 1);
  switch (key) {
  case SDL_SCANCODE_LEFT: return "ArrowLeft";
  case SDL_SCANCODE_RIGHT: return "ArrowRight";
  case SDL_SCANCODE_UP: return "ArrowUp";
  case SDL_SCANCODE_DOWN: return "ArrowDown";
  case SDL_SCANCODE_SPACE: return "Space";
  case SDL_SCANCODE_RETURN: return "Enter";
  case SDL_SCANCODE_TAB: return "Tab";
  case SDL_SCANCODE_BACKSPACE: return "Backspace";
  case SDL_SCANCODE_LSHIFT: return "ShiftLeft";
  case SDL_SCANCODE_RSHIFT: return "ShiftRight";
  case SDL_SCANCODE_LCTRL: return "ControlLeft";
  case SDL_SCANCODE_RCTRL: return "ControlRight";
  case SDL_SCANCODE_LALT: return "AltLeft";
  case SDL_SCANCODE_RALT: return "AltRight";
  case SDL_SCANCODE_LGUI: return "MetaLeft";
  case SDL_SCANCODE_RGUI: return "MetaRight";
  case SDL_SCANCODE_MINUS: return "Minus";
  case SDL_SCANCODE_EQUALS: return "Equal";
  case SDL_SCANCODE_LEFTBRACKET: return "BracketLeft";
  case SDL_SCANCODE_RIGHTBRACKET: return "BracketRight";
  case SDL_SCANCODE_SEMICOLON: return "Semicolon";
  case SDL_SCANCODE_APOSTROPHE: return "Quote";
  case SDL_SCANCODE_GRAVE: return "Backquote";
  case SDL_SCANCODE_COMMA: return "Comma";
  case SDL_SCANCODE_PERIOD: return "Period";
  case SDL_SCANCODE_SLASH: return "Slash";
  case SDL_SCANCODE_BACKSLASH: return "Backslash";
  default: return "";
  }
}
inline std::string keyName(const SDL_KeyboardEvent &e) {
  const auto code = keyCode(e.scancode);
  if (e.scancode == SDL_SCANCODE_SPACE)
    return " ";
  for (auto side : {"Left", "Right"})
    if (code.size() > strlen(side) &&
        code.compare(code.size() - strlen(side), strlen(side), side) == 0 &&
        code.rfind("Arrow", 0) != 0 && code.rfind("Bracket", 0) != 0)
      return code.substr(0, code.size() - strlen(side));
  const auto typed = SDL_GetKeyFromScancode(e.scancode, e.mod, false);
  if (typed > 32 && typed < 127)
    return std::string(1, char(typed));
  return code;
}
inline void input(JSContext *js, const SDL_Event &e, SDL_Window *window) {
  const auto mods = SDL_GetModState();
  const auto fields = JS_NewObject(js);
  JS_SetPropertyStr(js, fields, "shiftKey", JS_NewBool(js, mods & SDL_KMOD_SHIFT));
  JS_SetPropertyStr(js, fields, "ctrlKey", JS_NewBool(js, mods & SDL_KMOD_CTRL));
  JS_SetPropertyStr(js, fields, "altKey", JS_NewBool(js, mods & SDL_KMOD_ALT));
  JS_SetPropertyStr(js, fields, "metaKey", JS_NewBool(js, mods & SDL_KMOD_GUI));
  const char *type = nullptr;
  const auto place = [&](float x, float y) {
    float px, py;
    const auto held = SDL_GetMouseState(&px, &py);
    JS_SetPropertyStr(js, fields, "clientX", JS_NewFloat64(js, x));
    JS_SetPropertyStr(js, fields, "offsetX", JS_NewFloat64(js, x));
    JS_SetPropertyStr(js, fields, "clientY", JS_NewFloat64(js, y));
    JS_SetPropertyStr(js, fields, "offsetY", JS_NewFloat64(js, y));
    JS_SetPropertyStr(js, fields, "buttons",
                      JS_NewInt32(js, (held & SDL_BUTTON_LMASK ? 1 : 0) |
                                          (held & SDL_BUTTON_RMASK ? 2 : 0) |
                                          (held & SDL_BUTTON_MMASK ? 4 : 0)));
  };
  switch (e.type) {
  case SDL_EVENT_MOUSE_MOTION:
    type = "pointermove";
    place(e.motion.x, e.motion.y);
    JS_SetPropertyStr(js, fields, "button", JS_NewInt32(js, -1));
    JS_SetPropertyStr(js, fields, "movementX", JS_NewFloat64(js, e.motion.xrel));
    JS_SetPropertyStr(js, fields, "movementY", JS_NewFloat64(js, e.motion.yrel));
    break;
  case SDL_EVENT_MOUSE_BUTTON_DOWN:
  case SDL_EVENT_MOUSE_BUTTON_UP:
    type = e.button.down ? "pointerdown" : "pointerup";
    place(e.button.x, e.button.y);
    JS_SetPropertyStr(js, fields, "button", JS_NewInt32(js, e.button.button - 1));
    break;
  case SDL_EVENT_MOUSE_WHEEL:
    type = "wheel";
    place(e.wheel.mouse_x, e.wheel.mouse_y);
    JS_SetPropertyStr(js, fields, "deltaX", JS_NewFloat64(js, e.wheel.x * 10));
    JS_SetPropertyStr(js, fields, "deltaY", JS_NewFloat64(js, e.wheel.y * -10));
    JS_SetPropertyStr(js, fields, "deltaMode", JS_NewInt32(js, 0));
    break;
  case SDL_EVENT_WINDOW_MOUSE_LEAVE:
    type = "pointerleave";
    break;
  case SDL_EVENT_KEY_DOWN:
  case SDL_EVENT_KEY_UP: {
    type = e.key.down ? "keydown" : "keyup";
    const auto code = keyCode(e.key.scancode);
    JS_SetPropertyStr(js, fields, "code", JS_NewStringLen(js, code.data(), code.size()));
    const auto name = keyName(e.key);
    JS_SetPropertyStr(js, fields, "key", JS_NewStringLen(js, name.data(), name.size()));
    JS_SetPropertyStr(js, fields, "repeat", JS_NewBool(js, e.key.repeat));
    break;
  }
  case SDL_EVENT_WINDOW_RESIZED:
  case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED: {
    int w, h;
    SDL_GetWindowSize(window, &w, &h);
    JSValueConst args[] = {JS_NewInt32(js, w), JS_NewInt32(js, h),
                          JS_NewFloat64(js, SDL_GetWindowPixelDensity(window))};
    call(js, "__resized", 3, args);
    JS_FreeValue(js, fields);
    return;
  }
  default:
    JS_FreeValue(js, fields);
    return;
  }
  JSValueConst args[] = {JS_NewString(js, type), fields};
  call(js, "__input", 2, args);
  JS_FreeValue(js, fields);
}
} // namespace host
