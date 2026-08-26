/**
 * EasyColor - Real-time 60FPS Scopes Engine
 * High-performance Waveform, Vectorscope with Skin Tone line, RGB Parade, and Histogram.
 */

export class ScopesEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.mode = options.mode || 'waveform'; // 'waveform' | 'vectorscope' | 'parade' | 'histogram'
    this.skinToneLine = true;
    this.intensity = 0.7;

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 160;
    this.sampleCanvas.height = 90;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  setMode(mode) {
    this.mode = mode;
  }

  render(sourceCanvas) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, w, h);

    // Downsample source image for ultra-fast 60FPS scope calculations
    const sw = this.sampleCanvas.width;
    const sh = this.sampleCanvas.height;
    this.sampleCtx.drawImage(sourceCanvas, 0, 0, sw, sh);
    const imgData = this.sampleCtx.getImageData(0, 0, sw, sh);
    const data = imgData.data;

    if (this.mode === 'waveform') {
      this.drawWaveform(ctx, data, sw, sh, w, h);
    } else if (this.mode === 'vectorscope') {
      this.drawVectorscope(ctx, data, sw, sh, w, h);
    } else if (this.mode === 'parade') {
      this.drawParade(ctx, data, sw, sh, w, h);
    } else if (this.mode === 'histogram') {
      this.drawHistogram(ctx, data, sw, sh, w, h);
    }
  }

  drawWaveform(ctx, data, sw, sh, w, h) {
    // Draw IRE grid lines
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.font = '10px monospace';
    ctx.fillStyle = '#64748b';

    const ireMarks = [0, 20, 40, 60, 80, 100];
    for (const ire of ireMarks) {
      const y = h - (ire / 100) * (h - 20) - 10;
      ctx.beginPath();
      ctx.moveTo(30, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillText(`${ire}`, 5, y + 3);
    }

    // Draw Luma Waveform trace
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    const xStep = (w - 30) / sw;
    const yMax = h - 20;

    for (let x = 0; x < sw; x++) {
      const screenX = 30 + x * xStep;
      for (let y = 0; y < sh; y++) {
        const idx = (y * sw + x) * 4;
        const r = data[idx] / 255;
        const g = data[idx + 1] / 255;
        const b = data[idx + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        const screenY = h - lum * yMax - 10;
        ctx.fillRect(screenX, screenY, 1.5, 1.5);
      }
    }
  }

  drawVectorscope(ctx, data, sw, sh, w, h) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = Math.min(w, h) * 0.42;

    // Draw outer graticule ring
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.75, 0, Math.PI * 2);
    ctx.strokeStyle = '#151c28';
    ctx.stroke();

    // Center Cross
    ctx.strokeStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy); ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx, cy - 10); ctx.lineTo(cx, cy + 10);
    ctx.stroke();

    // Color Targets (R, G, B, Cy, Mg, Yl at 75% saturation)
    const targets = [
      { label: 'R', angle: 103, color: '#ef4444' },
      { label: 'Mg', angle: 60, color: '#ec4899' },
      { label: 'B', angle: 347, color: '#3b82f6' },
      { label: 'Cy', angle: 283, color: '#06b6d4' },
      { label: 'G', angle: 240, color: '#22c55e' },
      { label: 'Yl', angle: 167, color: '#eab308' }
    ];

    ctx.font = '10px sans-serif';
    for (const t of targets) {
      const rad = (t.angle * Math.PI) / 180;
      const tx = cx + Math.cos(rad) * (radius * 0.75);
      const ty = cy - Math.sin(rad) * (radius * 0.75);

      ctx.strokeStyle = t.color;
      ctx.strokeRect(tx - 4, ty - 4, 8, 8);
      ctx.fillStyle = t.color;
      ctx.fillText(t.label, tx + 6, ty + 3);
    }

    // Skin Tone Line ("I-Line" at 123 degrees)
    if (this.skinToneLine) {
      const skinRad = (123 * Math.PI) / 180;
      const sx = cx + Math.cos(skinRad) * radius;
      const sy = cy - Math.sin(skinRad) * radius;

      ctx.strokeStyle = 'rgba(244, 114, 182, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#f472b6';
      ctx.fillText('SKIN TONE', sx - 40, sy - 6);
    }

    // Vectorscope Chrominance Data Trace (Cb/Cr or U/V)
    ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      // YUV / Rec.709 Chroma calculation
      const u = -0.14713 * r - 0.28886 * g + 0.436 * b;
      const v = 0.615 * r - 0.51499 * g - 0.10001 * b;

      const px = cx + u * (radius * 0.015);
      const py = cy - v * (radius * 0.015);

      ctx.fillRect(px, py, 1.2, 1.2);
    }
  }

  drawParade(ctx, data, sw, sh, w, h) {
    const colW = w / 3;
    const yMax = h - 20;

    // Draw grid columns
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(colW, 0); ctx.lineTo(colW, h);
    ctx.moveTo(colW * 2, 0); ctx.lineTo(colW * 2, h);
    ctx.stroke();

    // Channel Titles
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#ef4444';
    ctx.fillText('RED', 10, 16);
    ctx.fillStyle = '#22c55e';
    ctx.fillText('GREEN', colW + 10, 16);
    ctx.fillStyle = '#3b82f6';
    ctx.fillText('BLUE', colW * 2 + 10, 16);

    const xStep = colW / sw;

    for (let x = 0; x < sw; x++) {
      for (let y = 0; y < sh; y++) {
        const idx = (y * sw + x) * 4;
        const r = data[idx] / 255;
        const g = data[idx + 1] / 255;
        const b = data[idx + 2] / 255;

        // Red channel
        ctx.fillStyle = 'rgba(239, 68, 68, 0.15)';
        ctx.fillRect(x * xStep, h - r * yMax - 10, 1.5, 1.5);

        // Green channel
        ctx.fillStyle = 'rgba(34, 197, 94, 0.15)';
        ctx.fillRect(colW + x * xStep, h - g * yMax - 10, 1.5, 1.5);

        // Blue channel
        ctx.fillStyle = 'rgba(59, 130, 246, 0.15)';
        ctx.fillRect(colW * 2 + x * xStep, h - b * yMax - 10, 1.5, 1.5);
      }
    }
  }

  drawHistogram(ctx, data, sw, sh, w, h) {
    const binsR = new Uint32Array(256);
    const binsG = new Uint32Array(256);
    const binsB = new Uint32Array(256);

    for (let i = 0; i < data.length; i += 4) {
      binsR[data[i]]++;
      binsG[data[i + 1]]++;
      binsB[data[i + 2]]++;
    }

    let maxBin = 1;
    for (let i = 0; i < 256; i++) {
      maxBin = Math.max(maxBin, binsR[i], binsG[i], binsB[i]);
    }

    const binW = w / 256;
    const chartH = h - 20;

    // Draw R, G, B bins
    ctx.globalCompositeOperation = 'screen';

    // Red
    ctx.fillStyle = 'rgba(239, 68, 68, 0.7)';
    for (let i = 0; i < 256; i++) {
      const bh = (binsR[i] / maxBin) * chartH;
      ctx.fillRect(i * binW, h - bh - 10, binW, bh);
    }

    // Green
    ctx.fillStyle = 'rgba(34, 197, 94, 0.7)';
    for (let i = 0; i < 256; i++) {
      const bh = (binsG[i] / maxBin) * chartH;
      ctx.fillRect(i * binW, h - bh - 10, binW, bh);
    }

    // Blue
    ctx.fillStyle = 'rgba(59, 130, 246, 0.7)';
    for (let i = 0; i < 256; i++) {
      const bh = (binsB[i] / maxBin) * chartH;
      ctx.fillRect(i * binW, h - bh - 10, binW, bh);
    }

    ctx.globalCompositeOperation = 'source-over';
  }
}
