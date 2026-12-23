#!/bin/sh
set -eu
mkdir -p dist
cp src/host.js dist/
# cpp/draco/ is Google's decoder source, vendored whole (see cpp/draco.LICENSE);
# -ffp-contract=off keeps its dequantizing math off GCC/clang's fused
# multiply-add, which would otherwise mismatch the web build. Cached as
# object files, rebuilt only when their own source changed, one file at a
# time in parallel, and with -w: Google's code prints pages of warnings
# that would otherwise bury 3cpp's own.
draco=$(echo cpp/draco/*/*.cc cpp/draco/*/*/*.cc cpp/draco/*/*/*/*.cc)
# Native .o objects, kept apart from wasm.sh's own .o of the same source
# files, so one tree building both in a row never mixes the two up.
objdir=.local/draco-obj/metal
objs=""
pids=""
for f in $draco; do
  o="$objdir/$(echo "$f" | tr '/' '_').o"
  objs="$objs $o"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
    mkdir -p "$objdir"
    clang++ -c -O3 -std=c++20 -ffp-contract=off -w -Icpp "$f" -o "$o" &
    pids="$pids $!"
  fi
done
for p in $pids; do wait "$p"; done
clang++ -O3 -std=c++20 -ffp-contract=off -fobjc-arc -Icpp cpp/metal.mm $objs -framework Foundation -framework Metal -framework QuartzCore -framework JavaScriptCore -framework Accelerate -framework CoreGraphics -framework ImageIO $(pkg-config --libs --cflags sdl3 shaderc) -lspirv-cross-msl -lspirv-cross-glsl -lspirv-cross-core -o dist/3cpp
