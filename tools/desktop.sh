#!/bin/sh
# Builds dist/3cpp for Linux and Windows (mingw): the GLES3 engine, quickjs-ng
# and SDL3, all through cpp/desktop/CMakeLists.txt. The Mac keeps tools/metal.sh.
set -eu
mkdir -p dist
cp src/host.js dist/
cmake -S cpp/desktop -B cpp/desktop/build -DCMAKE_BUILD_TYPE=Release "$@"
cmake --build cpp/desktop/build -j"$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
