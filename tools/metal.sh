#!/bin/sh
set -eu
mkdir -p dist
cp src/host.js dist/
. tools/draco-objects.sh
compile_draco_objects metal clang++
clang++ -O3 -std=c++20 -ffp-contract=off -fobjc-arc -Icpp cpp/metal.mm $draco_objects -framework Foundation -framework Metal -framework QuartzCore -framework JavaScriptCore -framework Accelerate -framework CoreGraphics -framework ImageIO $(pkg-config --libs --cflags sdl3 shaderc) -lspirv-cross-msl -lspirv-cross-glsl -lspirv-cross-core -o dist/3cpp
