# Builds dist/3cpp for Linux and Windows: SDL3 for the window and input,
# quickjs-ng for the scripts, cpp/web.cpp for GLES3 drawing. Everything
# third-party is fetched here, pinned by tag or commit+hash, into build/_deps
# (git-ignored): nothing third-party is ever committed.
cmake_minimum_required(VERSION 3.21)
project(3cpp_desktop CXX C)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# GCC fuses multiply-adds, which changes earcut.hpp's results; MSVC and clang
# don't need telling.
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
  add_compile_options(-ffp-contract=off)
endif()

include(FetchContent)
include(CheckIncludeFile)
set(SDL_SHARED OFF CACHE BOOL "" FORCE)
set(SDL_STATIC ON CACHE BOOL "" FORCE)
set(SDL_TEST_LIBRARY OFF CACHE BOOL "" FORCE)
# A build host with neither X11 nor Wayland's own headers installed (this
# project's Spark) can still build SDL3 with its dummy/offscreen drivers,
# enough for --headless and --test: real windowed use needs one of them.
if(UNIX AND NOT APPLE)
  check_include_file("X11/Xlib.h" HAVE_X11_HEADER)
  check_include_file("wayland-client.h" HAVE_WAYLAND_HEADER)
  if(NOT HAVE_X11_HEADER AND NOT HAVE_WAYLAND_HEADER)
    set(SDL_UNIX_CONSOLE_BUILD ON CACHE BOOL "" FORCE)
    message(WARNING "No X11 or Wayland headers: building windowless. --headless and --test still work.")
  endif()
endif()
# Pinned to what windows agreed with main: the same versions build identically
# for Linux and Windows (ANGLE's libGLESv2 there, Mesa/NVIDIA's here).
FetchContent_Declare(SDL3
  GIT_REPOSITORY https://github.com/libsdl-org/SDL.git
  GIT_TAG release-3.4.22
  GIT_SHALLOW TRUE)
FetchContent_Declare(quickjs
  GIT_REPOSITORY https://github.com/quickjs-ng/quickjs.git
  GIT_TAG v0.18.0
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(SDL3 quickjs)

# quickjs-ng's own CMake build needs its config headers; if a "qjs" target
# comes out of it, use that, else compile the handful of .c files we need.
if(TARGET qjs)
  set(QUICKJS_LIB qjs)
else()
  file(GLOB QUICKJS_SOURCES ${quickjs_SOURCE_DIR}/*.c)
  list(FILTER QUICKJS_SOURCES EXCLUDE REGEX "/(qjs|qjsc|qjs_api_test|unicode_gen|regexp_fuzz|unicode_test|run-test262)\\.c$")
  add_library(quickjs_lib STATIC ${QUICKJS_SOURCES})
  target_include_directories(quickjs_lib PUBLIC ${quickjs_SOURCE_DIR})
  target_compile_options(quickjs_lib PRIVATE -w -D_GNU_SOURCE)
  set(QUICKJS_LIB quickjs_lib)
endif()

# The Khronos headers that declare GLES3, pinned by commit and checked by
# hash. The functions themselves are resolved at runtime (gl_loader.hpp):
# only the libraries are installed here, never the -dev headers or import
# libs, and nothing here is allowed to apt-get them.
set(KHRONOS_DIR ${CMAKE_BINARY_DIR}/_deps/khronos-src)
set(GL_PIN 6af574a14089ccfee87efe230ebcdd8742859813)
set(EGL_PIN aa39a34729e6d20b0b982e279c351976a5c91075)
function(fetch_khronos path hash)
  file(DOWNLOAD
    https://raw.githubusercontent.com/KhronosGroup/OpenGL-Registry/${GL_PIN}/api/${path}
    ${KHRONOS_DIR}/${path} EXPECTED_HASH SHA256=${hash})
endfunction()
fetch_khronos(GLES3/gl3.h a0e4880142bd059bd4d7446f257920b5020b8bbb0a86eb0149cbd1ea2fcf8cb0)
fetch_khronos(GLES3/gl3platform.h a9e060dae5a2b11c5a889b679692b7089a10a7e03ebfbb6cf28217f6e322fb08)
file(DOWNLOAD
  https://raw.githubusercontent.com/KhronosGroup/EGL-Registry/${EGL_PIN}/api/KHR/khrplatform.h
  ${KHRONOS_DIR}/KHR/khrplatform.h
  EXPECTED_HASH SHA256=7b1e01aaa7ad8f6fc34b5c7bdf79ebf5189bb09e2c4d2e79fc5d350623d11e83)

# stb_image.h decodes pictures (host.hpp): straight, not premultiplied bytes,
# which is what cpp/host.hpp documents for the Mac's own decoder too.
set(STB_PIN 21866938dc8288aec83f31bb02e655a0d3847cd7)
file(DOWNLOAD
  https://raw.githubusercontent.com/nothings/stb/${STB_PIN}/stb_image.h
  ${CMAKE_BINARY_DIR}/_deps/stb-src/stb_image.h
  EXPECTED_HASH SHA256=dfc2aadda6295f67f677587773f25e5bf8c8ad427ed0db7c518525c91e72e020)

# cpp/draco/ is Google's decoder source, vendored whole (see
# cpp/draco.LICENSE), already linked into api.hpp's own build on native
# (draco.hpp, included from there) - tools/wasm.sh and tools/metal.sh glob
# the same three directory depths for their own targets.
file(GLOB DRACO_SOURCES
  ${CMAKE_CURRENT_SOURCE_DIR}/../draco/*/*.cc
  ${CMAKE_CURRENT_SOURCE_DIR}/../draco/*/*/*.cc
  ${CMAKE_CURRENT_SOURCE_DIR}/../draco/*/*/*/*.cc)
# Dequantizing math must not get fused-multiply-add, or results drift from
# the web and Mac builds, which both turn this off for Draco too; unlike
# earcut.hpp (above), this isn't GCC-only, so it is not gated on compiler ID.
# This project's own Windows toolchain is llvm-mingw clang, which accepts
# both flags identically to GCC; a real MSVC cl.exe build would need
# /fp:precise (already cl.exe's default) and /w instead, same as the earcut
# check above gates on CMAKE_CXX_COMPILER_ID -- not done here since nothing
# in this project builds Windows with cl.exe.
set_source_files_properties(${DRACO_SOURCES} PROPERTIES
  COMPILE_OPTIONS "-ffp-contract=off;-w")

add_executable(3cpp main.cpp ${DRACO_SOURCES})
target_include_directories(3cpp PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/compat
  ${KHRONOS_DIR}
  ${CMAKE_BINARY_DIR}/_deps/stb-src
  ${CMAKE_CURRENT_SOURCE_DIR}/..
  ${quickjs_SOURCE_DIR})
target_link_libraries(3cpp PRIVATE SDL3::SDL3 ${QUICKJS_LIB} m)
if(UNIX AND NOT APPLE)
  target_link_libraries(3cpp PRIVATE pthread dl)
endif()
if(WIN32)
  target_link_libraries(3cpp PRIVATE opengl32)
  # windows.h defines near/far/min/max and more as macros by default; EGL's
  # own eglplatform.h pulls windows.h in, so every cpp/*.hpp struct field
  # that could collide (maths.hpp's Aim, world.hpp's Camera) was renamed
  # instead, but there is no reason to leave the macros defined too.
  target_compile_definitions(3cpp PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
endif()
set_target_properties(3cpp PROPERTIES RUNTIME_OUTPUT_DIRECTORY ${CMAKE_SOURCE_DIR}/../../dist)
