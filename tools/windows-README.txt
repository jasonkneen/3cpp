3cpp for Windows (x64)
=======================

What this is
-------------
A native Windows build of 3cpp, the project replacing Three.js's whole
runtime with C++. This folder has everything needed to run it: no install,
no other download.

1. See the demo
-----------------
Double-click demo.bat (not 3cpp.exe directly -- see "A driver note" below).
A window titled "3cpp / GLES3" should open and show the demo scene. Close
the window when you're done.

If nothing appears, or it crashes immediately: that is exactly the useful
information -- see "What to send back" below.

2. Get the parity picture
---------------------------
Open a Command Prompt in this folder and run:

    parity.bat

This renders one frame without a window, writes it to frame.ppm (a simple,
uncompressed image format -- most image viewers can open it, or it can be
converted with any tool that reads PPM), prints a "GLES3 ..." line, and
saves everything printed to result.txt as well, in case the window closes
before you can read it.

3. What to send back
-----------------------
Please send back:
  - frame.ppm (the picture from step 2)
  - result.txt (the console output, including the "GLES3 ..." line and any
    error text, which is useful even if step 2 didn't fully succeed)

That's enough to compare this machine's real GPU output against the
reference picture on other platforms.

A driver note
---------------
3cpp uses GLES3 through ANGLE (libEGL.dll/libGLESv2.dll beside the exe),
not the graphics driver's own GLES support, for consistent results across
different GPUs. demo.bat and parity.bat set SDL_OPENGL_ES_DRIVER=1 before
running 3cpp.exe to make sure ANGLE is actually used rather than skipped;
without it, some drivers' own (less consistent) GLES3 path may be used
instead. If you run 3cpp.exe directly without this variable set, it may
still work -- it just isn't guaranteed to use the same GLES3 path this
project standardizes on.

Licences
----------
3cpp.exe is this project's own code. It statically links three other
projects, and dynamically loads two more (the DLLs beside it) -- those
five are not 3cpp's own code, and their licence texts are included here:
  SDL3-LICENSE.txt          (statically linked -- Zlib)
  quickjs-ng-LICENSE.txt    (statically linked -- MIT)
  stb_image-LICENSE.txt     (statically linked -- MIT or public domain,
                              the author's choice)
  ANGLE-LICENSE.txt         (libEGL.dll, libGLESv2.dll -- BSD-3-Clause)
  libgcc-LICENSE.txt        (libgcc_s_seh-1.dll -- GPL-3.0-or-later WITH
                              GCC-exception-3.1, the GCC Runtime Library
                              Exception)
  libstdc++-LICENSE.txt     (libstdc++-6.dll -- same as libgcc above)
  libwinpthread-LICENSE.txt (libwinpthread-1.dll -- MIT AND BSD-3-Clause-Clear)
  zlib-LICENSE.txt          (zlib1.dll -- Zlib)
SwiftShader is not shipped in this folder (ANGLE's own D3D11 backend needs
no Vulkan component), so there is no licence file for it here.
