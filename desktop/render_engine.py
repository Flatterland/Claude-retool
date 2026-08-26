#!/usr/bin/env python3
"""
EasyColor Standalone GPU & CUDA Video Master Re-Renderer
Directly re-renders input video files (H.264/H.265/ProRes) to 10-bit 4:2:2 H.265 MP4
with bitrates from 1 to 300 Mbps using NVIDIA NVENC CUDA hardware acceleration or libx265.
"""

import sys
import os
import argparse
import subprocess
import json

def check_cuda_support():
    try:
        res = subprocess.run(['ffmpeg', '-encoders'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        has_nvenc = 'hevc_nvenc' in res.stdout
        return has_nvenc
    except Exception:
        return False

def render_video(input_file, output_file, lut_file=None, bitrate_mbps=50, encoder="nvenc", chroma="yuv422p10le", fps=60):
    if not os.path.exists(input_file):
        print(f"Error: Input file '{input_file}' does not exist.")
        return False

    print("=======================================================")
    print("EasyColor - High Performance H.265 Master Re-Renderer")
    print("=======================================================")
    print(f"Input:        {input_file}")
    print(f"Output:       {output_file}")
    print(f"LUT:          {lut_file or 'None (Native Composite)'}")
    print(f"Target Rate:  {bitrate_mbps} Mbps")
    print(f"Chroma:       {chroma}")
    print(f"Encoder:      {encoder}")
    print("=======================================================")

    has_nvenc = check_cuda_support()
    use_nvenc = (encoder.lower() == "nvenc") and has_nvenc

    if use_nvenc:
        print("[INFO] NVIDIA CUDA NVENC Acceleration DETECTED and ACTIVE.")
        codec = "hevc_nvenc"
        extra_opts = [
            "-preset", "p7",
            "-tune", "hq",
            "-rc", "cbr",
            "-spatial_aq", "1",
            "-temporal_aq", "1"
        ]
        hw_opts = ["-hwaccel", "cuda"]
    else:
        print("[INFO] Using Software libx265 High Quality Encoder.")
        codec = "libx265"
        extra_opts = [
            "-preset", "slow",
            "-x265-params", f"crf=14:qcomp=0.7:aq-mode=3"
        ]
        hw_opts = []

    filters = []
    if lut_file and os.path.exists(lut_file):
        filters.append(f"lut3d='{lut_file}'")

    cmd = [
        "ffmpeg", "-y",
        *hw_opts,
        "-i", input_file,
        *(["-vf", ",".join(filters)] if filters else []),
        "-c:v", codec,
        *extra_opts,
        "-b:v", f"{bitrate_mbps}M",
        "-maxrate", f"{int(bitrate_mbps * 1.2)}M",
        "-bufsize", f"{int(bitrate_mbps * 2)}M",
        "-pix_fmt", chroma,
        "-c:a", "copy",
        output_file
    ]

    print(f"Executing: {' '.join(cmd)}")
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True)
        for line in proc.stdout:
            if "frame=" in line or "time=" in line:
                print(f"\r{line.strip()}", end="", flush=True)
        proc.wait()
        print("\n[SUCCESS] Render finished successfully.")
        return proc.returncode == 0
    except Exception as e:
        print(f"\n[ERROR] Failed to execute render: {e}")
        return False

def main():
    parser = argparse.ArgumentParser(description="EasyColor H.265 Master Video Re-Renderer")
    parser.add_argument("-i", "--input", required=True, help="Input video file path")
    parser.add_argument("-o", "--output", required=True, help="Output MP4 file path")
    parser.add_argument("-l", "--lut", help="Path to 3D LUT (.cube) file to bake in")
    parser.add_argument("-b", "--bitrate", type=int, default=50, help="Bitrate in Mbps (1 to 300, default: 50)")
    parser.add_argument("-e", "--encoder", default="nvenc", choices=["nvenc", "cpu"], help="Encoder engine (nvenc or cpu)")
    parser.add_argument("-c", "--chroma", default="yuv422p10le", choices=["yuv422p10le", "yuv420p10le", "yuv420p"], help="Chroma pixel format")

    args = parser.parse_args()
    success = render_video(
        input_file=args.input,
        output_file=args.output,
        lut_file=args.lut,
        bitrate_mbps=args.bitrate,
        encoder=args.encoder,
        chroma=args.chroma
    )
    sys.exit(0 if success else 1)

if __name__ == "__main__":
    main()
