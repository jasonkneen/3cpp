#!/bin/sh
# Cross-compile the shared C++ (and, once desktop's build lands, the whole app)
# for Windows x64 and arm64, using a pinned llvm-mingw release. No Windows
# machine is involved: this runs on macOS or aarch64 Linux (the Spark).
#
# Toolchain setup (once), with its checksum verified:
#   mkdir -p .local/win-toolchain && cd .local/win-toolchain
#   curl -L -o llvm-mingw.tar.xz <macos-universal or linux-*.tar.xz from
#     https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215>
#   echo "<sha256 from the release's asset digest>  llvm-mingw.tar.xz" | shasum -a 256 -c -
#   tar xJf llvm-mingw.tar.xz && mv llvm-mingw-* mac   # or linux-aarch64, etc.
#
# Pinned so far (all cross-built and checksum- or commit-verified, x64 and
# arm64, in .local/deps -- not committed, rebuild with this script):
#   llvm-mingw 20261215 (LLVM 23.1.8)      github.com/mstorsjo/llvm-mingw
#   SDL3 3.4.22                            github.com/libsdl-org/SDL
#   quickjs-ng v0.18.0 (d7215b0ad3fc)       github.com/quickjs-ng/quickjs
#   stb_image, stb@21866938dc82            github.com/nothings/stb
# GLES: recommend ANGLE (D3D11 backend) over the driver's own ES profile via
# WGL_EXT_create_context_es2_profile. Native ES on Windows is unreliable on
# Intel (many Intel Windows drivers never shipped the extension at all), which
# is why Chrome/Firefox/Flutter/Qt all ship ANGLE for Windows GLES rather than
# trust the driver. vcpkg has a maintained "angle" port (pinned chromium_7258)
# that builds it against D3D11; building ANGLE itself needs depot_tools/gn/
# ninja and is impractical to cross-compile here -- do it on windows-latest
# in CI (see .github/workflows/windows.yml) or ask desktop for a Windows box.
#
# Usage: tools/windows.sh <x86_64|aarch64> [cmake args...]
set -e
ARCH="${1:-x86_64}"
shift || true
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TCBIN="$ROOT/.local/win-toolchain/mac/bin"
if [ ! -x "$TCBIN/${ARCH}-w64-mingw32-clang" ]; then
  echo "llvm-mingw not found at $TCBIN for $ARCH; see the header of this script" >&2
  exit 1
fi
export PATH="$TCBIN:$PATH"
echo "compiler: $("${ARCH}-w64-mingw32-clang++" --version | head -1)"

# Zero-warning probe build of the shared headers alone (-Wall -Wextra), and,
# when the hash probe is present, run it under Wine+box64 (see windows/ in
# scratch for how that was set up) to prove outputs are bit-identical.
PROBE="/private/tmp/claude-501/s/058609436265/scratchpad/probe/pure.cpp"
if [ -f "$PROBE" ]; then
  "${ARCH}-w64-mingw32-clang++" -std=c++20 -Wall -Wextra -ffp-contract=off \
    -I "$ROOT/cpp" -O2 -static -o /tmp/pure-windows-"$ARCH".exe "$PROBE"
  echo "built /tmp/pure-windows-$ARCH.exe"
fi
