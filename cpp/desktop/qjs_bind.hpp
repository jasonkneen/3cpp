// Hands C++ functions to quickjs-ng the way Emscripten hands them to a
// browser, and the way cpp/bind.hpp hands them to JavaScriptCore: a pointer is
// an offset into the one block of memory both sides can see (cpp/arena.hpp),
// so src/native.js serves this build the same as the Mac app and the browser.
#pragma once
#include "../arena.hpp"
#include <cstdint>
#include <cstring>
#include <quickjs.h>
#include <stdexcept>
#include <string>
#include <type_traits>
namespace shared {
inline std::string text(JSContext *js, JSValueConst value) {
  size_t len = 0;
  const char *s = JS_ToCStringLen(js, &len, value);
  if (!s)
    return {};
  std::string out(s, len);
  JS_FreeCString(js, s);
  return out;
}
template <class T> T take(JSContext *js, JSValueConst value) {
  if constexpr (std::is_same_v<T, bool>)
    return JS_ToBool(js, value) > 0;
  else {
    double n = 0;
    JS_ToFloat64(js, &n, value);
    if constexpr (std::is_pointer_v<T>)
      return n > 0 ? reinterpret_cast<T>(memory() + size_t(n)) : nullptr;
    else if constexpr (std::is_floating_point_v<T>)
      return T(n);
    else // As JavaScript's own bitwise operators do, so -1 becomes all ones.
      return n == n ? T(int64_t(n)) : T(0);
  }
}
template <class T> JSValue give(JSContext *js, T value) {
  if constexpr (std::is_same_v<T, const char *>)
    return JS_NewString(js, value);
  else if constexpr (std::is_same_v<T, bool>)
    return JS_NewBool(js, value);
  else
    return JS_NewFloat64(js, double(value));
}
template <auto F> struct Call;
template <class R, class... A, R (*F)(A...)> struct Call<F> {
  template <size_t... I>
  static JSValue with(JSContext *js, JSValueConst *v,
                      std::index_sequence<I...>) {
    if constexpr (std::is_void_v<R>) {
      F(take<A>(js, v[I])...);
      return JS_UNDEFINED;
    } else
      return give<R>(js, F(take<A>(js, v[I])...));
  }
  static JSValue call(JSContext *js, JSValueConst, int n, JSValueConst *v) {
    JSValueConst filled[sizeof...(A) + 1];
    for (size_t i = 0; i < sizeof...(A); ++i)
      filled[i] = i < size_t(n) ? v[i] : JS_UNDEFINED;
    try {
      return with(js, filled, std::index_sequence_for<A...>());
    } catch (const std::exception &e) {
      return JS_ThrowTypeError(js, "%s", e.what());
    }
  }
};
template <auto F>
void bind(JSContext *js, JSValueConst object, const char *name) {
  // The length given to JS_NewCFunction only sets Function.length, which
  // nothing here reads, so it is left at zero.
  JS_SetPropertyStr(
      js, object, name,
      JS_NewCFunction(js, (JSCFunction *)Call<F>::call, name, 0));
}
// A copy of a string that C++ can read, for the caller to free.
inline JSValue keepText(JSContext *js, JSValueConst, int n, JSValueConst *v) {
  const auto s = n ? text(js, v[0]) : std::string();
  const unsigned at = allocate(s.size() + 1);
  if (at)
    std::memcpy(memory() + at, s.c_str(), s.size() + 1);
  return JS_NewFloat64(js, at);
}
// The object that stands where Emscripten's module does in a browser.
inline JSValue module(JSContext *js) {
  const auto object = JS_NewObject(js);
  // No realloc/free callback at all: this block outlives the JS runtime, and
  // quickjs-ng must never manage it.
  JS_SetPropertyStr(js, object, "HEAPU8",
                    JS_NewUint8Array(js, (uint8_t *)memory(), capacity,
                                     nullptr, nullptr, false));
  bind<allocate>(js, object, "_malloc");
  bind<release>(js, object, "_free");
  JS_SetPropertyStr(js, object, "stringToNewUTF8",
                    JS_NewCFunction(js, (JSCFunction *)keepText,
                                    "stringToNewUTF8", 1));
  return object;
}
} // namespace shared
