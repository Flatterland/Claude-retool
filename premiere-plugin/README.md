# EasyColor — Adobe Premiere Pro plugin

A native effect plugin. It grades through the same `easycolor-core` pipeline as
the desktop app and the browser build, linked as a static library through the C
ABI, so a grade means the same thing in all three.

This replaces the CEP panel, which was the browser app running inside
Chromium inside Premiere.

## Layout

| File | What it is | Verified? |
| :--- | :--- | :--- |
| `src/easycolor_frame.{h,cpp}` | Pixel marshalling: BGRA/RGBA float rows to and from the core, honouring stride and preserving alpha. **No Adobe SDK.** | Yes — 19 tests |
| `src/easycolor_premiere.cpp` | The SDK glue: entry point, selectors, parameter reads. | **No — never compiled** |
| `CMakeLists.txt` | Builds both halves; the SDK half only when you point it at the SDK. | Yes |

That split is deliberate. The part that actually touches pixels has no SDK
dependency, so it can be built and tested by anyone on any machine — including
CI, which has no Adobe SDK and never will.

## Building and testing the part that needs no SDK

```bash
cargo build --manifest-path ../native/Cargo.toml -p easycolor-ffi --release
bash tests/run_tests.sh
```

Or through CMake:

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build --output-on-failure
```

The tests cover channel order (BGRA and RGBA), row padding, alpha preservation
across an exposure change, bypass, malformed frame views, mismatched sizes, and
that a clamped extreme grade produces no NaN.

## Building the plugin itself

Needs the [Adobe Premiere Pro SDK](https://developer.adobe.com/premiere-pro/),
which Adobe does not permit redistribution of, so it is not vendored here.

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release -DPREMIERE_SDK_DIR=/path/to/Premiere_Pro_SDK
cmake --build build
```

Output is `EasyColor.prm` on Windows, `EasyColor.bundle` on macOS. Install to:

- **Windows**: `C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\`
- **macOS**: `/Library/Application Support/Adobe/Common/Plug-ins/7.0/MediaCore/`

Then restart Premiere; the effect appears under **Video Effects → Color
Correction → EasyColor**.

## Honest status

**`src/easycolor_premiere.cpp` has never been compiled.** The SDK was not
available where this was written, so the selector constants, suite names and
accessor spellings in that file come from Adobe's published documentation, not
from a successful build. Expect to correct names on the first real compile.

What you should *not* have to touch is `easycolor_frame.cpp` — it is covered by
tests you can run today, and it is where every pixel actually goes.

Nothing here has been run inside Premiere.

## What was here before

`PrGPUFilter_Bridge.cpp` was described as "the exact C++ and CUDA kernel code
implementing the 32-bit floating point color pipeline". It could not have
worked:

- No host entry point and no registration, so Premiere would never have
  instantiated it.
- No build system of any kind.
- Every grade parameter was hardcoded to its neutral value at the call site, so
  the kernel was a no-op by construction — exposure 0, contrast 1, saturation 1,
  lift 0, gamma 1, gain 1.
- `cudaDeviceSynchronize()` on every frame, which would have stalled the
  Mercury Playback Engine even had the rest worked.

It also committed the plugin to CUDA alone, which is NVIDIA-only. Grading on
the CPU through the shared core works everywhere; a GPU path can be added later
behind the same `easycolor_frame` interface without touching the SDK glue.

## Still to do

- Compile the SDK glue against a real SDK and fix whatever the names turn out
  to be.
- Parameter UI: the ordinals in `easycolor_premiere.cpp` are defined but the
  effect's parameter setup is not written yet.
- A GPU path (`PrGPUFilter`) for Mercury Playback. The CPU path should land and
  be correct first — a correct slow grade beats a fast wrong one.
- Round-tripping a grade to and from the companion desktop app, which is how
  CineDream works and the most useful thing this plugin could eventually do.
