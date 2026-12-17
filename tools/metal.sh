#!/bin/sh
set -eu
mkdir -p dist
cp cpp/shaders.metal src/host.js dist/
clang++ -O3 -std=c++20 -fobjc-arc cpp/metal.mm -framework Foundation -framework Metal -framework QuartzCore -framework JavaScriptCore $(pkg-config --libs --cflags sdl3) -o dist/3cpp
