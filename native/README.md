# EasyColor native

The native replacement for the Electron desktop app and the CEP panel. Four
crates, no Chromium anywhere:

| Crate | What it is |
| :--- | :--- |
| `easycolor-core` | The colour pipeline, the 4:2:2 pixel path, `.cube` LUTs and shot matching. No OS, GPU or UI dependencies. `#![forbid(unsafe_code)]`. |
| `easycolor-ffi` | The C ABI the Premiere Pro plugin links. The only crate holding `unsafe`. |
| `easycolor-app` | The desktop application: winit, wgpu, egui. |
| *(the Premiere plugin)* | Lives in `../premiere-plugin/`, links `easycolor-ffi`. |

## Why not Electron

The previous desktop app was Electron wrapping the browser build, and the CEP
panel was Chromium wrapping the same code again. Three consequences:

1. **The picture was 8-bit.** Every WebGL framebuffer was allocated `RGBA8`
   (`js/core/gpu-engine.js:89`, `:688`, `:819`, `:1151`), so the grade was
   computed and stored at eight bits per channel regardless of what the source
   held. That is what produced banding in skies and gradients.
2. **"4:2:2 support" destroyed 4:2:2.** The Electron handler shelled out to
   ffmpeg with `libx264 -pix_fmt yuv420p` — 8-bit 4:2:0 — and returned the
   result as a 4:2:2 decode.
3. **The render loop never idled.** An unconditional `requestAnimationFrame`
   re-rendered and re-measured the scopes every tick, paused or not.

All three are structural, and all three are fixed here: `Rgba16Float`
throughout, a real planar 4:2:2 path, and a dirty-flag render loop that draws
only when something changed.

## Building

Needs a stable Rust toolchain (1.80 or newer).

```bash
cd native

cargo test --workspace          # unit tests
cargo clippy --all-targets      # lints
cargo run -p easycolor-app      # run the app
cargo build --release -p easycolor-app
```

### Windows

The release binary needs the MSVC toolchain (Visual Studio Build Tools with
the "Desktop development with C++" workload), then:

```cmd
rustup target add x86_64-pc-windows-msvc
cargo build --release -p easycolor-app --target x86_64-pc-windows-msvc
```

The result is `target\x86_64-pc-windows-msvc\release\easycolor-app.exe`, a
single native binary. It renders through D3D12, falling back to Vulkan; set
`WGPU_BACKEND=vulkan` to force one for debugging.

### The C ABI

```bash
cargo build --release -p easycolor-ffi
bash easycolor-ffi/tests/run_abi_smoke.sh
```

That script compiles `tests/abi_smoke.c` against `include/easycolor.h`, links
the real staticlib and runs it. It asserts every struct size and field offset
at compile time, so the header cannot drift away from the Rust without the
build failing. Run it after any change to `EcGradeParams`, `EcFrameFormat` or
`EcImageStats`.

## What is verified, and what is not

Being precise about this, because "it compiles" and "it works" are different
claims.

**Verified**, on `x86_64-unknown-linux-gnu` in CI and in development:

- 123 Rust unit tests across the three crates.
- 27 C-level checks through the real ABI, against the linked staticlib.
- The WGSL shader parses and passes naga validation — a broken shader fails the
  test suite on a machine with no GPU.
- `cargo clippy --all-targets` is clean; `cargo fmt --check` passes.

**Type-checked but not run**: the whole workspace under
`--target x86_64-pc-windows-msvc`. Cross-checking proves the code compiles for
Windows; it does not prove the app runs there, because linking an `.exe` needs
the MSVC linker and running it needs Windows and a GPU. Neither exists in the
container this was developed in.

**Not verified at all**:

- Any actual rendering. There is no GPU here, so no frame has been drawn. The
  pipeline, bind group layout and shader agree with each other by construction
  and by naga validation, but the first real run on Windows may still surface
  a validation error wgpu only raises at device level.
- The Premiere plugin, which needs the Adobe SDK to compile.

## Still to do

- **Media import.** `FrameSource` takes planar 4:2:2, RGB float and RGBA8, and
  the UI's "Open image…" says plainly that it is not wired up rather than
  failing silently. Decoding containers is the next piece of work.
- **Scopes.** Waveform, vectorscope, parade and histogram. These must be
  computed on the GPU, or on a worker off the render path — the WebGL version's
  synchronous `getImageData` readback per frame is the single largest frame-time
  cost in the old app and must not be reproduced.
- **The batch side of Batch & Match.** Single-clip matching works; matching a
  whole group in one pass needs media import first so there is more than one
  clip to match.
- **macOS.** wgpu targets Metal with no code change; the work is packaging and
  a second CI runner.
