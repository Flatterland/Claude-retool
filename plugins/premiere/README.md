# EasyColor Studio — Adobe Premiere Pro Plugin

Professional in-app GPU color grading studio extension for **Adobe Premiere Pro** (supports CC 2020 through Premiere Pro 2024 / 2025 / 2026).

---

## ⚡ 1-Click Automated Installation

### On Windows:
1. Double-click **`install_premiere_plugin.bat`**.
2. Done! The installer automatically enables Adobe CEP player debug flags in the Windows registry and copies `com.flatterland.easycolor` into `%APPDATA%\Adobe\CEP\extensions\`.

### On macOS:
1. Open Terminal and run:
   ```bash
   bash install_premiere_plugin.sh
   ```

---

## 🚀 How to Use in Premiere Pro

1. Launch or restart **Adobe Premiere Pro**.
2. In the top menu bar, navigate to:
   **`Window` → `Extensions` → `EasyColor Studio`**.
3. A dockable studio panel will open. You can dock it beside your *Program Monitor* or *Lumetri Color* workspace.
4. Select any clip on your Premiere timeline.
5. Click **`🔄 Sync Timeline`** to read the sequence information.
6. Use the on-screen grading loupe, node graph, halation, and film stock emulations to grade your shot.
7. Click **`✨ Apply Grade to Selected Clip`** — the calibrated 33x33x33 3D LUT is baked and applied directly to your clip's Lumetri Color effect in real time!

---

## 🛠️ Features Included:
- **Optical Halation & Emulsion Bloom**: True film highlight diffusion.
- **Iconic Film Stocks**: Fuji Eterna 500T, Kodak Kodachrome 64, CineStill 800T, Portra 400, Vision3 500T, Ilford HP5, Technicolor 3-Strip.
- **Native Sony S-Log3 CST**: 1-click camera log normalization.
- **DaVinci Resolve Node Graph**: Serial, Parallel, and Layer Mixer nodes.
- **1-300 Mbps H.265 Master Video Export**: GPU NVENC CUDA re-rendering.
