#!/bin/sh
# Cross-compile the shared C++, and the whole app via cpp/desktop/CMakeLists.txt,
# for Windows x64 and arm64, using a pinned llvm-mingw release. No Windows
# machine is involved: this runs on macOS or aarch64 Linux (the Spark).
#
# Toolchain setup (once), with its checksum verified:
#   mkdir -p .local/win-toolchain && cd .local/win-toolchain
#   curl -L -o llvm-mingw.tar.xz <macos-universal or linux-*.tar.xz from
#     https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215>
#   echo "<sha256 from the release's asset digest>  llvm-mingw.tar.xz" | shasum -a 256 -c -
#   tar xJf llvm-mingw.tar.xz && mv llvm-mingw-* <name>  # any name under win-toolchain/
#
# Prefer the Spark for this (nearly idle; the Mac can be heavily loaded by
# other agents) -- set WINDOWS_TOOLCHAIN_BIN to point straight at its bin/
# dir there, e.g. WINDOWS_TOOLCHAIN_BIN=~/3cpp-port/windows/toolchain/bin.
# Otherwise this looks for the first bin/ it finds under .local/win-toolchain.
#
# To run an x86_64 build under Wine+box64 (no root or system packages: a
# WineHQ x86_64 .deb and a box64 built from source, both extracted into
# your own folder), once WINEPREFIX exists (`wineboot --init` once if not):
#   WINEPREFIX=<your wineprefix> WINEDEBUG=-all \
#   WINESERVER=<wine>/bin/wineserver WINELOADER=<wine>/bin/wine64 \
#   BOX64_LD_LIBRARY_PATH=<box64-x86_64-linux-gnu libs>:<wine>/lib64/wine/x86_64-unix \
#   <box64> $WINELOADER 3cpp.exe [--headless|--test frame.ppm]
# BOX64_LD_LIBRARY_PATH is the one env var that's easy to miss: without it,
# Wine's own ntdll.so fails to even dlopen, with exactly this error:
#   wine: could not load ntdll.so: Cannot dlopen(".../x86_64-unix/ntdll.so"...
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
# ninja and is impractical to cross-compile here -- fetch the prebuilt MSYS2
# package below instead.
#
# Once cpp/desktop/CMakeLists.txt exists (one build description for Linux
# and Windows), this also configures and builds the real app with it, static
# runtime, to .local/dist-windows-<arch>/3cpp.exe -- not just the header-only
# probe. That folder is gitignored (under .local/), same as dist/ itself.
# ANGLE for GLES3 (x64 only; no clangarm64 build exists in MSYS2 as of this
# writing) and its GCC-runtime DLLs ship beside the exe at runtime, never
# linked: see cpp/desktop/compat/egl.hpp. Fetch them once into
# .local/deps/angle-<ver> with:
#   curl -L -o angle.pkg.tar.zst \
#     https://mirror.msys2.org/mingw/mingw64/mingw-w64-x86_64-angleproject-<ver>-any.pkg.tar.zst
#   curl -L -o angle.pkg.tar.zst.sig <same URL>.sig
#   curl -L -o msys2.gpg https://raw.githubusercontent.com/msys2/MSYS2-keyring/master/msys2.gpg
#   gpg --homedir <fresh empty dir> --import msys2.gpg
#   gpg --homedir <that dir> --verify angle.pkg.tar.zst.sig angle.pkg.tar.zst  # expect "Good signature"
#   tar --zstd -xf angle.pkg.tar.zst -C .local/deps/angle-<ver>
# then the same for mingw-w64-x86_64-{libgcc,libstdc++,libwinpthread-git,
# zlib-ng-compat} (same mirror, same keyring) for the four runtime DLLs
# ANGLE itself needs (libgcc_s_seh-1.dll, libstdc++-6.dll, libwinpthread-1.dll,
# zlib1.dll). SwiftShader is not shipped here (ANGLE's default backend is
# D3D11, confirmed starting under Wine with no Vulkan DLL present at all,
# and libGLESv2.dll's own import table names no vulkan-1.dll), so its
# licence is not staged either, and vulkan-1.dll does not need to be in
# this folder or on the target machine: ANGLE's own strings show it only
# probes for vulkan-1.dll and falls back to D3D11 when it's absent. Every
# other DLL named in libGLESv2.dll/libEGL.dll's import table or probed by
# name (checked with llvm-objdump -p and strings on both) is either one of
# the handful staged here, or a component of Windows 10 and later itself:
# ADVAPI32, CFGMGR32, GDI32, KERNEL32, USER32, msvcrt, d3d9, dxgi, ComBase,
# coremessaging, opengl32, api-ms-win-core-synch-l1-2-0, and critically
# d3dcompiler_47 (bundled with Windows 10+; ANGLE's own fallback probes for
# the older d3dcompiler_43/46 are for pre-Windows-10 targets, not relevant
# here).
#
# This folder's own licence requirement, point LICENSE_DIR at one folder
# holding all ten of (fetched from the pinned source for each, not from
# memory -- see the versions pinned above and in cpp/desktop/CMakeLists.txt):
#   SDL3-LICENSE.txt          github.com/libsdl-org/SDL, tag release-3.4.22
#   quickjs-ng-LICENSE.txt    github.com/quickjs-ng/quickjs, tag v0.18.0
#   stb_image-LICENSE.txt     stb_image.h's own trailing comment at the
#                             pinned commit (no separate LICENSE file)
#   llvm-mingw-LICENSE.txt    the toolchain's own LICENSE.TXT (covers LLVM,
#                             libc++, libunwind and compiler-rt as one file)
#   mingw-w64-LICENSE.txt     <toolchain>/x86_64-w64-mingw32/share/mingw32/
#                             {COPYING,COPYING.MinGW-w64-runtime,
#                             COPYING.MinGW-w64,COPYING.winpthreads}.txt
#                             concatenated into one file
#   ANGLE-LICENSE.txt         ships in the ANGLE MSYS2 package itself
#   libgcc-LICENSE.txt        libgcc's COPYING3 + COPYING.RUNTIME (the
#                             Runtime Library Exception) concatenated
#   libstdc++-LICENSE.txt     libstdc++'s COPYING3 + COPYING.RUNTIME,
#                             same reason, concatenated
#   libwinpthread-LICENSE.txt libwinpthread's own COPYING
#   zlib-LICENSE.txt          zlib-ng-compat's own LICENSE.md
# A missing file, or a missing DLL under ANGLE_DIR, stops this script with
# an error rather than shipping a folder silently missing one.
#
# Usage: tools/windows.sh <x86_64|aarch64> [cmake args...]
set -e
ARCH="${1:-x86_64}"
shift || true
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "$WINDOWS_TOOLCHAIN_BIN" ]; then
  TCBIN="$WINDOWS_TOOLCHAIN_BIN"
else
  TCBIN="$(dirname "$(find "$ROOT/.local/win-toolchain" -maxdepth 2 -type d -name bin 2>/dev/null | head -1)")/bin" 2>/dev/null
fi
if [ -z "$TCBIN" ] || [ ! -x "$TCBIN/${ARCH}-w64-mingw32-clang" ]; then
  echo "llvm-mingw not found for $ARCH; see the header of this script (or set WINDOWS_TOOLCHAIN_BIN)" >&2
  exit 1
fi
export PATH="$TCBIN:$PATH"
echo "compiler: $("${ARCH}-w64-mingw32-clang++" --version | head -1)"

# Zero-warning probe build of the shared headers alone (-Wall -Wextra),
# statically linked so it needs no libc++.dll/libunwind.dll from Wine. Run it
# under Wine+box64 (set up once, no root or system packages: extract Wine's
# x86_64 .deb from a WineHQ release and box64 built from source, both into
# your own folder; see this file's header for the exact run command) against
# tools/windows-ci/outlines.txt: expect "1 cases, hash 75d2128f968d93b4".
"${ARCH}-w64-mingw32-clang++" -std=c++20 -Wall -Wextra -ffp-contract=off \
  -I "$ROOT/cpp" -O2 -static -o /tmp/windows-ci-probe-"$ARCH".exe "$ROOT/tools/windows-ci/probe.cpp"
echo "built /tmp/windows-ci-probe-$ARCH.exe"

if [ -f "$ROOT/cpp/desktop/CMakeLists.txt" ]; then
  BUILD="$ROOT/.local/build-windows-$ARCH"
  # Baked into 3cpp.exe (see main.cpp's BUILD_COMMIT) so a result sent back
  # from a real PC -- frame.ppm, result.txt, even just a crash -- can always
  # be matched to the exact source it was built from. BUILD_COMMIT_OVERRIDE
  # lets this still work when $ROOT has no .git, e.g. a git-archive'd copy.
  COMMIT="${BUILD_COMMIT_OVERRIDE:-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)}"
  cmake -S "$ROOT/cpp/desktop" -B "$BUILD" -G "Unix Makefiles" \
    -DCMAKE_TOOLCHAIN_FILE="$ROOT/tools/windows-toolchain.cmake.in" \
    -DWINDOWS_ARCH="$ARCH" -DWINDOWS_TOOLCHAIN_BIN="$TCBIN" \
    -DCMAKE_EXE_LINKER_FLAGS=-static \
    -DCMAKE_CXX_FLAGS='-DBUILD_COMMIT=\"'"$COMMIT"'\"' "$@"
  # dist/3cpp.exe is the shared, arch-independent RUNTIME_OUTPUT_DIRECTORY
  # target for both arches' own build dirs. Removing it first forces a real
  # relink every time: without this, building x64 then arm64 (or the other
  # order) can leave it newer than an unchanged arch's object files, so make
  # calls the link up to date and skips it -- silently staging the wrong
  # arch's binary under a different arch's name. The `file` check below is
  # a second, independent check of the same thing.
  rm -f "$ROOT/dist/3cpp.exe"
  cmake --build "$BUILD" --target 3cpp -j8
  case "$ARCH" in
    x86_64) WANT="x86-64" ;;
    aarch64) WANT="Aarch64" ;;
  esac
  file "$ROOT/dist/3cpp.exe" | grep -q "$WANT" || {
    echo "dist/3cpp.exe is not $ARCH after building it ($(file -b "$ROOT/dist/3cpp.exe")); the relink was skipped or failed" >&2
    exit 1
  }
  DIST="$ROOT/.local/dist-windows-$ARCH"
  rm -rf "$DIST"
  mkdir -p "$DIST"
  cp "$ROOT/dist/3cpp.exe" "$DIST/3cpp.exe"
  cp "$ROOT/dist/host.js" "$ROOT/dist/scene.js" "$DIST/"
  cp "$ROOT/dist/THREE-LICENSE" "$DIST/three-LICENSE.txt"
  cp "$ROOT/tools/licenses/ltc.LICENSE" "$DIST/ltc-LICENSE.txt"
  cp "$ROOT/dist/gl-matrix.LICENSE" "$DIST/gl-matrix-LICENSE.txt"
  cp "$ROOT/dist/earcut.LICENSE" "$DIST/earcut-LICENSE.txt"
  [ -d "$ROOT/dist/assets" ] && cp -r "$ROOT/dist/assets" "$DIST/"
  # Every licence this folder needs, named exactly as LICENSE_DIR must hold
  # them (see this script's header for where each comes from). A name
  # missing from LICENSE_DIR stops the build: a folder going out without
  # one is worse than this script failing loudly first.
  if [ -z "$LICENSE_DIR" ]; then
    echo "LICENSE_DIR not set; see this script's header for what it must contain" >&2
    exit 1
  fi
  for name in SDL3-LICENSE.txt quickjs-ng-LICENSE.txt stb_image-LICENSE.txt \
      llvm-mingw-LICENSE.txt mingw-w64-LICENSE.txt; do
    if [ ! -f "$LICENSE_DIR/$name" ]; then
      echo "LICENSE_DIR is missing $name" >&2
      exit 1
    fi
    cp "$LICENSE_DIR/$name" "$DIST/$name"
  done
  if [ "$ARCH" = "x86_64" ]; then
    if [ -z "$ANGLE_DIR" ]; then
      echo "ANGLE_DIR not set; see this script's header to fetch and verify it" >&2
      exit 1
    fi
    for dll in libEGL.dll libGLESv2.dll libgcc_s_seh-1.dll libstdc++-6.dll libwinpthread-1.dll zlib1.dll; do
      if [ ! -f "$ANGLE_DIR/mingw64/bin/$dll" ]; then
        echo "ANGLE_DIR is missing $dll" >&2
        exit 1
      fi
      cp "$ANGLE_DIR/mingw64/bin/$dll" "$DIST/$dll"
    done
    for name in ANGLE-LICENSE.txt libgcc-LICENSE.txt libstdc++-LICENSE.txt \
        libwinpthread-LICENSE.txt zlib-LICENSE.txt; do
      if [ ! -f "$LICENSE_DIR/$name" ]; then
        echo "LICENSE_DIR is missing $name" >&2
        exit 1
      fi
      cp "$LICENSE_DIR/$name" "$DIST/$name"
    done
    cp "$ROOT/tools/windows-README.txt" "$DIST/README.txt"
    # @@BUILD_COMMIT@@ matches BUILD_COMMIT above: same hash, so parity.bat's
    # own first line names the build even if 3cpp.exe never gets to print
    # its own. sed -i needs a real backup suffix on macOS's BSD sed; GNU
    # sed on the Spark accepts the same form.
    sed "s/@@BUILD_COMMIT@@/$COMMIT/" "$ROOT/tools/windows-parity.bat" \
      > "$DIST/parity.bat"
  else
    echo "note: no ANGLE build exists for $ARCH in MSYS2; $ARCH stays compile-only for GLES3" >&2
  fi
  echo "built $DIST/3cpp.exe"
fi
