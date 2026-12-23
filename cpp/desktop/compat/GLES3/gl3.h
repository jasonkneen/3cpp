// Shadows the vendored Khronos header (found later on the include path, via
// #include_next) to turn off its linkable declarations: Linux has no -dev
// package for libGLESv2 installed, only the library, so cpp/web.cpp's gl*
// calls must go through function-pointer variables instead (gl_loader.hpp).
#pragma once
#define GL_GLES_PROTOTYPES 0
#include_next <GLES3/gl3.h>
#include "../gl_loader.hpp"
