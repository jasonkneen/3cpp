#!/bin/sh
set -eu
mkdir -p dist
cp src/host.js dist/
# cpp/draco/ is Google's decoder source, vendored whole (see cpp/draco.LICENSE);
# -ffp-contract=off keeps its dequantizing math off GCC/clang's fused
# multiply-add, which would otherwise mismatch the web build.
clang++ -O3 -std=c++20 -ffp-contract=off -fobjc-arc -Icpp cpp/metal.mm cpp/draco/*/*.cc cpp/draco/*/*/*.cc cpp/draco/*/*/*/*.cc -framework Foundation -framework Metal -framework QuartzCore -framework JavaScriptCore -framework Accelerate -framework CoreGraphics -framework ImageIO $(pkg-config --libs --cflags sdl3 shaderc) -lspirv-cross-msl -lspirv-cross-glsl -lspirv-cross-core -o dist/3cpp
