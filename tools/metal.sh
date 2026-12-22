#!/bin/sh
set -eu
mkdir -p dist
cp src/host.js dist/
clang++ -O3 -std=c++20 -fobjc-arc cpp/metal.mm -framework Foundation -framework Metal -framework QuartzCore -framework JavaScriptCore -framework Accelerate -framework CoreGraphics -framework ImageIO $(pkg-config --libs --cflags sdl3 shaderc) -lspirv-cross-msl -lspirv-cross-glsl -lspirv-cross-core -o dist/3cpp
