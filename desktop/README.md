# EasyColor Studio — Standalone Windows Executable & CUDA Re-Renderer

High-performance native desktop application with full **NVIDIA CUDA hardware acceleration**, **4:2:2 10-bit H.265 decoding**, and direct **1-300 Mbps H.265 master video re-rendering**.

---

## 🚀 Building the Windows Installer (`.exe`)

To build the setup installer and portable binary:

1. On a Windows machine (or CI pipeline), run:
   ```cmd
   build_windows_installer.bat
   ```
2. The outputs will be generated in `dist/`:
   - `EasyColor Studio Setup 1.0.0.exe` (NSIS Installer with Start Menu / Desktop shortcuts)
   - `EasyColor Studio 1.0.0.exe` (Portable zero-install standalone executable)

---

## ⚡ Direct Video Master Re-Renderer (1 - 300 Mbps)

The standalone engine includes a high-speed GPU rendering pipeline via `render_engine.py` or the in-app `Render H.265` dialog.

### Command Line Usage:
```bash
# Re-render 4K 10-bit 4:2:2 video at 150 Mbps with NVIDIA CUDA NVENC
python render_engine.py -i input_fx3_slog3.mp4 -o graded_master.mp4 -l my_grade.cube -b 150 -e nvenc -c yuv422p10le

# Re-render at 300 Mbps Master Archival Bitrate
python render_engine.py -i input.mov -o master_300mbps.mp4 -b 300 -e nvenc -c yuv422p10le

# CPU Archival Quality (libx265)
python render_engine.py -i input.mp4 -o graded_cpu.mp4 -b 50 -e cpu -c yuv422p10le
```

---

## 🎯 Key Capabilities:
- **Full 10-bit 4:2:2 Decoding**: Decodes Sony FX3/FX6/A7S III and Canon/Panasonic 4:2:2 H.265 clips smoothly.
- **NVIDIA CUDA NVENC GPU Acceleration**: 8x faster than real-time 4K rendering.
- **Bitrate Range**: 1 Mbps to 300 Mbps CBR/VBR.
- **Full Optical Halation & Film Stocks**: Realtime GPU WebGL2 simulation.
