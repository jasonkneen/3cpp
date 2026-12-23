// Hands C++ functions to JavaScriptCore the way Emscripten hands them to a
// browser: a pointer is an offset into one block of memory both sides can see,
// so src/native.js serves the Mac app and the browser alike.
#pragma once
#include "arena.hpp"
#include <JavaScriptCore/JavaScriptCore.h>
#include <stdexcept>
#include <string>
#include <type_traits>
namespace shared {
inline std::string text(JSContextRef js, JSValueRef value) {
  JSStringRef s = JSValueToStringCopy(js, value, nullptr);
  if (!s)
    return {};
  std::string out(JSStringGetMaximumUTF8CStringSize(s), 0);
  out.resize(JSStringGetUTF8CString(s, out.data(), out.size()) - 1);
  JSStringRelease(s);
  return out;
}
inline JSValueRef words(JSContextRef js, const char *s) {
  JSStringRef made = JSStringCreateWithUTF8CString(s);
  const auto value = JSValueMakeString(js, made);
  JSStringRelease(made);
  return value;
}
template <class T> T take(JSContextRef js, JSValueRef value) {
  if constexpr (std::is_same_v<T, bool>)
    return JSValueToBoolean(js, value);
  else {
    const double n = JSValueToNumber(js, value, nullptr);
    if constexpr (std::is_pointer_v<T>)
      return n > 0 ? reinterpret_cast<T>(memory() + size_t(n)) : nullptr;
    else if constexpr (std::is_floating_point_v<T>)
      return T(n);
    else // As JavaScript's own bitwise operators do, so -1 becomes all ones.
      return n == n ? T(int64_t(n)) : T(0);
  }
}
template <class T> JSValueRef give(JSContextRef js, T value) {
  if constexpr (std::is_same_v<T, const char *>)
    return words(js, value);
  else if constexpr (std::is_same_v<T, bool>)
    return JSValueMakeBoolean(js, value);
  else
    return JSValueMakeNumber(js, value);
}
template <auto F> struct Call;
template <class R, class... A, R (*F)(A...)> struct Call<F> {
  template <size_t... I>
  static JSValueRef with(JSContextRef js, const JSValueRef *v,
                         std::index_sequence<I...>) {
    if constexpr (std::is_void_v<R>) {
      F(take<A>(js, v[I])...);
      return JSValueMakeUndefined(js);
    } else
      return give<R>(js, F(take<A>(js, v[I])...));
  }
  static JSValueRef call(JSContextRef js, JSObjectRef, JSObjectRef, size_t n,
                         const JSValueRef *v, JSValueRef *error) {
    JSValueRef filled[sizeof...(A) + 1];
    for (size_t i = 0; i < sizeof...(A); ++i)
      filled[i] = i < n ? v[i] : JSValueMakeUndefined(js);
    try {
      return with(js, filled, std::index_sequence_for<A...>());
    } catch (const std::exception &e) {
      const JSValueRef message = words(js, e.what());
      *error = JSObjectMakeError(js, 1, &message, nullptr);
      return JSValueMakeUndefined(js);
    }
  }
};
inline void set(JSContextRef js, JSObjectRef object, const char *name,
                JSValueRef value) {
  JSStringRef key = JSStringCreateWithUTF8CString(name);
  JSObjectSetProperty(js, object, key, value, kJSPropertyAttributeNone,
                      nullptr);
  JSStringRelease(key);
}
template <auto F>
void bind(JSContextRef js, JSObjectRef object, const char *name) {
  JSStringRef key = JSStringCreateWithUTF8CString(name);
  set(js, object, name, JSObjectMakeFunctionWithCallback(js, key, Call<F>::call));
  JSStringRelease(key);
}
// A copy of a string that C++ can read, for the caller to free.
inline JSValueRef keepText(JSContextRef js, JSObjectRef, JSObjectRef, size_t n,
                           const JSValueRef *v, JSValueRef *) {
  const auto s = n ? text(js, v[0]) : std::string();
  const unsigned at = allocate(s.size() + 1);
  if (at)
    std::memcpy(memory() + at, s.c_str(), s.size() + 1);
  return JSValueMakeNumber(js, at);
}
// The object that stands where Emscripten's module does in a browser.
inline JSObjectRef module(JSContextRef js) {
  const auto object = JSObjectMake(js, nullptr, nullptr);
  set(js, object, "HEAPU8",
      JSObjectMakeTypedArrayWithBytesNoCopy(js, kJSTypedArrayTypeUint8Array,
                                            memory(), capacity, nullptr,
                                            nullptr, nullptr));
  bind<allocate>(js, object, "_malloc");
  bind<release>(js, object, "_free");
  JSStringRef key = JSStringCreateWithUTF8CString("stringToNewUTF8");
  set(js, object, "stringToNewUTF8",
      JSObjectMakeFunctionWithCallback(js, key, keepText));
  JSStringRelease(key);
  return object;
}
} // namespace shared
