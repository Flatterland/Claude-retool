# EasyColor Studio 🎨⚡
### 4K 10-Bit GPU Colour Grading — browser, native desktop, and Premiere

> Point-and-click grading in the browser, plus a native Windows desktop app
> and a native Premiere Pro plugin that share one colour pipeline.

**Three front ends, one pipeline.** The browser build, the desktop app and the
Premiere plugin all grade through the same maths, so a look means the same
thing everywhere:

| | What it is | Where |
| :--- | :--- | :--- |
| Browser | WebGL2, drag-and-drop, no install | `index.html`, `js/` |
| Desktop | Native Rust: winit + wgpu + egui. **Not Electron.** | [`native/`](./native/) |
| Premiere | Native effect plugin linking the shared core | [`premiere-plugin/`](./premiere-plugin/) |

---

## 🌟 Key Features

### 1. 🎯 CineDream™ Point-and-Click Direct Grading
- **Interactive On-Screen Grading**: Click anywhere on your footage (shadows, midtones, highlights, sky, or skin tone) and immediately drag to raise, lower, tint, warm/cool, or recolor.
- **Dynamic Loupe & HUD**: Real-time pixel inspector showing RGB readouts, IRE luminance values, Fitzpatrick skin tone reference lines, and tonal zone detection.
- **Intuitive Gestures**:
  - **Vertical Drag**: Adjusts Exposure / Brightness (Lift for Shadows, Gamma for Midtones, Gain for Highlights).
  - **Horizontal / Radial Drag**: Adjusts Saturation and Color Tint.
  - **Shift + Drag**: Shifts White Balance (Temperature & Tint).
  - **Alt + Drag**: Modulates Contrast & Pivot.

### 2. ⚡ 4K H.265 10-Bit Drag & Drop Engine
- **High-precision pipeline**: render targets are allocated `RGBA16F` where the
  GPU supports `EXT_color_buffer_float`, and `RGB10_A2` otherwise. If neither is
  renderable the engine falls back to 8-bit and says so in the console rather
  than banding silently.
- **Hardware-Accelerated Playback**: Full support for local MP4, MOV, WebM, HEVC/H.265 10-bit files and high-res stills.
- **Built-in 4K Cinematic Test Scenes**:
  - *4K Golden Hour Landscape*
  - *4K Fitzpatrick Skin Portrait*
  - *4K Cyberpunk Neon Night*
  - *4K ARRI Log-C RAW Flat Profile*
- **Frame-Accurate Transport**: J-K-L shuttle controls, SMPTE timecode (HH:MM:SS:FF), and timeline scrubber.

### 3. 🔍 Reference Image Color Palette Scanner & 1-Click Look Match
- **3D K-Means Clustering**: Upload any movie still or reference photo to extract dominant color palettes and harmonic color schemes.
- **1-Click Auto Look Match**: Automatically analyzes luminance distributions and chromatic covariance between your reference image and video, generating a matching color grade in one click.

### 4. 🎛️ DaVinci Resolve Node-Based Color Graph
- **Interactive Visual DAG Canvas**: Serial nodes, Parallel splitters/combiners, Layer Mixers with blend modes, HSL Keyers, Power Windows, and LUT nodes.
- **Node Power Bypassing**: Instantly toggle individual node bypasses (`Ctrl+D` / `Cmd+D`) or global grade bypass (`B`).
- **Signal Flow Wires**: Dynamic bezier curves connecting RGB and Key/Matte pins.

### 5. 📊 Real-Time Scopes Engine
- **Waveform Monitor**: 0-100 IRE luminance scale.
- **Vectorscope**: Circular chrominance chart with $75\%$ color targets and calibrated **Skin Tone Reference Line**.
- **RGB Parade**: Independent Red, Green, and Blue channel distribution for precise white balance.
- **RGB & Luma Histogram**: Statistical level distribution with shadow clipping and highlight blowout monitoring.

### 6. 🎬 3D LUT (.CUBE) & Film Stock Emulations
- **LUT Exporter**: Export calibrated 33x33x33 or 65x65x65 `.cube` 3D LUTs compatible with Adobe Premiere Pro, DaVinci Resolve, Final Cut Pro, and OBS.
- **Curated Film Stock Presets**:
  - *Kodak 2383 Film Print*
  - *Teal & Orange Hollywood Blockbuster*
  - *Kodak Vision3 500T (5219)*
  - *Moody Nordic Scandi*
  - *Cyberpunk Neon Glow*
  - *Vintage 70s Kodachrome*
  - *Bleach Bypass*
  - *B&W Silver Nitrate Noir*

### 7. 🔌 Native Adobe Premiere Pro Plugin
- A native effect plugin that links the shared colour core, replacing the old
  CEP panel (which was this browser app running inside Chromium inside
  Premiere).
- The pixel-handling half needs no Adobe SDK and is covered by tests you can
  run today. The SDK glue has not yet been compiled — see
  [`premiere-plugin/README.md`](./premiere-plugin/README.md), which says exactly
  what is and is not verified.

---

## 🚀 Quickstart

### Running Locally:
```bash
# 1. Start the high-performance Python server
python3 server.py 8080

# 2. Open in your browser:
http://localhost:8080
```

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| **Space** | Play / Pause |
| **Left Arrow / J** | Step 1 Frame Backward |
| **Right Arrow / L** | Step 1 Frame Forward |
| **K** | Pause Video |
| **B** | Toggle Grade Bypass |
| **Ctrl + D / Cmd + D** | Bypass Selected Node in Graph |
| **Delete / Backspace** | Remove Selected Node |
| **Ctrl/Cmd + Z** | Undo |
| **Ctrl/Cmd + Shift + Z**, **Ctrl + Y** | Redo |
| **Escape** | Close the open dialog |
| **Double-click a slider** | Reset it to its default |
| **Click + Drag** | CineDream Direct Exposure / Tint Grade |
| **Shift + Drag** | Direct Temperature / Tint Shift |
| **Alt + Drag** | Direct Contrast / Pivot Modulation |

---

## 📁 Repository Structure

```
EasyColor/
├── index.html                   # Main application UI
├── server.py                    # Python HTTP server (Byte range & CORS support)
├── css/
│   ├── main.css                 # Dark theme & studio grid layout
│   ├── nodes.css                # DaVinci Resolve node graph styling
│   ├── wheels.css               # 3-way color wheels & sliders
│   └── scopes.css               # Scopes HUD & A/B wipe bar
├── js/
│   ├── app.js                   # Master application coordinator
│   ├── core/
│   │   ├── gpu-engine.js        # WebGL2 shader engine (RGBA16F / RGB10_A2 targets)
│   │   ├── video-manager.js     # 4K 10-bit playback & frame stepper
│   │   ├── node-graph.js        # Resolve-style DAG node engine
│   │   ├── direct-grader.js     # CineDream on-viewer point-and-click grader
│   │   └── lut-generator.js     # .cube 3D LUT generator & parser
│   ├── tools/
│   │   ├── palette-scanner.js   # K-Means clustering & 1-click look match
│   │   ├── scopes-engine.js     # Real-time Waveform, Vectorscope, Parade, Histogram
│   │   ├── curves-editor.js     # Interactive RGB spline curves
│   │   └── presets-library.js   # Film stock emulation presets
│   └── ui/
│       ├── ab-compare.js        # A/B split-screen wipe comparison
│       ├── keyboard.js          # Shared keyboard guard for every listener
│       └── modal-manager.js     # Palette scanner & LUT export modals
├── native/                      # Native desktop app (Rust) - see native/README.md
│   ├── easycolor-core/          # Colour pipeline, 4:2:2, LUTs, shot matching
│   ├── easycolor-ffi/           # C ABI the Premiere plugin links
│   ├── easycolor-app/           # winit + wgpu + egui desktop application
│   └── tools/render_engine.py   # ffmpeg master re-render (1-300 Mbps)
└── premiere-plugin/             # Native Premiere effect - see its README.md
    ├── src/easycolor_frame.*    # Pixel marshalling, no SDK, tested
    ├── src/easycolor_premiere.* # SDK glue (not yet compiled)
    └── CMakeLists.txt
```

---

## 🔬 What is verified

Stated plainly, because "it builds" and "it works" are different claims.

| | Status |
| :--- | :--- |
| Native core, FFI, app | 123 Rust tests, 27 C ABI checks, clippy and rustfmt clean |
| WGSL grade shader | Parses and passes naga validation in the test suite |
| Premiere pixel marshalling | 19 C++ tests against the real static library |
| Windows build | Type-checked against `x86_64-pc-windows-msvc`; **not linked or run** |
| Any actual rendering | **Not verified** — no GPU was available during development |
| Premiere SDK glue | **Not compiled** — the Adobe SDK was not available |
| Browser app changes | Syntax-checked; **not run in a browser** |

---

## 📄 License
MIT License. Created with ❤️ for colorists, filmmakers, and creators.
