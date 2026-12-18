#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
args=()
if [[ -d .local/treegen-native/.git && "$(git -C .local/treegen-native rev-parse HEAD)" == dfaaea67db2bad0f83940de74732bba616b3e582 && -z "$(git -C .local/treegen-native status --porcelain)" ]]; then
  args+=("-DFETCHCONTENT_SOURCE_DIR_TREEGEN=$PWD/.local/treegen-native")
fi
config() { cmake -S cpp/treegen -B "$1" -DCMAKE_BUILD_TYPE=Release "${args[@]}" "${@:2}"; }
if [[ "${1:-}" == native ]]; then
  config .local/treegen-native-build
  cmake --build .local/treegen-native-build --target grow3cpp -j 6
else
  if ! command -v em++ >/dev/null; then source .local/emsdk/emsdk_env.sh; fi
  config .local/treegen-web "-DCMAKE_TOOLCHAIN_FILE=$(dirname "$(command -v em++)")/cmake/Modules/Platform/Emscripten.cmake"
  cmake --build .local/treegen-web --target grow3cpp -j 6
  mkdir -p dist
  cp .local/treegen-web/treegen.{mjs,wasm,LICENSE} dist/
fi
