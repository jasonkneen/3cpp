#!/usr/bin/env bash
# Build the original globe against an external private art pack.
set -eu
cd "$(dirname "$0")/../.."
atlas=$(cd "${1:?pass a Battleworld native checkout}" && pwd)
(cd "$atlas" && node native/bake.mjs)
out=dist/globe
mkdir -p "$out"
cp "$atlas/.local/build/"{art.h,art.bin,catalog.json} "$out/"
flags=(-std=c++20 -O3 -I"$out" -isystem "${GLM_DIR:-$atlas/.local/glm}" ports/globe/main.cpp)
if ! command -v em++ >/dev/null; then source .local/emsdk/emsdk_env.sh; fi
em++ "${flags[@]}" -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web -sEXPORTED_RUNTIME_METHODS=HEAPF32 \
  --no-entry --preload-file "$out/art.bin@/art.bin" -o "$out/globe.mjs"
if [[ $(uname) == Darwin ]]; then gl=(-framework OpenGL); else gl=(-lGL -lGLEW); fi
"${CXX:-c++}" "${flags[@]}" $(pkg-config --cflags --libs sdl3 freetype2) "${gl[@]}" -o "$out/battleworld"
