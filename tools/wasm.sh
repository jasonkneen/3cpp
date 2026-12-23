#!/usr/bin/env bash
# Builds the engine twice: for WebGL 2, and for WebGPU.
set -eu
mkdir -p dist
if ! command -v em++ >/dev/null; then source .local/emsdk/emsdk_env.sh; fi
flags="-std=c++20 -O3 --no-entry -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker -sALLOW_MEMORY_GROWTH -sEXPORTED_FUNCTIONS=_malloc,_free"
# Inside its script, and compiled without waiting, so that a page's own code can
# still run before the "load" event it may be listening for.
em++ cpp/web.cpp $flags -sWASM_ASYNC_COMPILATION=0 -sSINGLE_FILE -sSINGLE_FILE_BINARY_ENCODE=0 -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8,specialHTMLTargets,GL -o dist/engine.mjs &
gl=$!
# The WebGPU headers are fetched and built once, and kept with the project.
EM_CACHE="${EM_CACHE:-$PWD/.local/emcache}" em++ cpp/webgpu.cpp $flags --use-port=emdawnwebgpu -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8,WebGPU -o dist/webgpu.mjs
wait $gl
node tools/pack-engine.mjs dist/engine.mjs
