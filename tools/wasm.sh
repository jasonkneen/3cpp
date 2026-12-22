#!/usr/bin/env bash
set -eu
mkdir -p dist
if ! command -v em++ >/dev/null; then source .local/emsdk/emsdk_env.sh; fi
em++ cpp/web.cpp -std=c++20 -O3 --no-entry -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sALLOW_MEMORY_GROWTH -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8,specialHTMLTargets,GL -o dist/engine.mjs
