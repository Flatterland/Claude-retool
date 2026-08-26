/**
 * EasyColor - Real-time 60FPS Scopes Engine with CineDream Direct On-Scope Grading
 * High-performance Waveform, Vectorscope with Skin Tone line, RGB Parade, and Histogram.
 */

export class ScopesEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.mode = options.mode || 'waveform'; // 'waveform' | 'vectorscope' | 'parade' | 'histogram'
    this.skinToneLine = true;
    this.intensity = 0.7;
    this.onScopeGrade = options.onScopeGrade || (() => {});

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 160;
    this.sampleCanvas.height = 90;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });

    this.isDragging = false;
    this.lastMouseY = 0;

    this.setupDirectOnScopeGrading();
  }

  setMode(mode) {
    this.mode = mode;
  }

  setupDirectOnScopeGrading() {
    this.canvas.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this.isDragging = true;
      this.lastMouseY = e.clientY;
      this.canvas.style.cursor = 'ns-resize';
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return;
      const deltaY = this.lastMouseY - e.clientY;
      this.lastMouseY = e.clientY;

      const sensitivity = 0.015;
      const expDelta = deltaY * sensitivity;
      this.onScopeGrade({ type: 'exposure', delta: expDelta });
    });

    window.addEventListener('mouseup', () => {
      if (this.isDragging) {
        this.isDragging = false;
        this.canvas.style.cursor = 'crosshair';
      }
    });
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
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillText(`${ire}`, 4, y - 2);
    }

    // Interactive Scope Hint
    ctx.fillStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.font = '9px system-ui, sans-serif';
    ctx.fillText('⚡ Drag Scope: Adjust Exposure', w - 145, 12);

    // Plot waveform pixels
    ctx.fillStyle = 'rgba(34, 197, 94, 0.25)'; // Phosphor green
    const totalPixels = sw * sh;
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      const r = data[idx + 0];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const x = (i % sw) * (w / sw);
      const y = h - (luma / 255) * (h - 20) - 10;

      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  drawVectorscope(ctx, data, sw, sh, w, h) {
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(cx, cy) - 15;

    // Draw Graticule Ring
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    // 75% Target Boxes (R, Mg, B, Cy, G, Yl)
    const targets = [
      { name: 'R', angle: 104 * Math.PI / 180, color: '#ef4444' },
      { name: 'Mg', angle: 161 * Math.PI / 180, color: '#ec4899' },
      { name: 'B', angle: 224 * Math.PI / 180, color: '#3b82f6' },
      { name: 'Cy', angle: 284 * Math.PI / 180, color: '#06b6d4' },
      { name: 'G', angle: 341 * Math.PI / 180, color: '#22c55e' },
      { name: 'Yl', angle: 44 * Math.PI / 180, color: '#eab308' },
    ];

    ctx.font = 'bold 9px monospace';
    for (const t of targets) {
      const tx = cx + Math.cos(t.angle) * radius * 0.75;
      const ty = cy - Math.sin(t.angle) * radius * 0.75;
      ctx.strokeStyle = t.color;
      ctx.strokeRect(tx - 4, ty - 4, 8, 8);
      ctx.fillStyle = t.color;
      ctx.fillText(t.name, tx + 6, ty + 3);
    }

    // Skin Tone Indicator (I-Line) at ~123 degrees
    if (this.skinToneLine) {
      const skinAngle = 123 * Math.PI / 180;
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.75)'; // Rose skin tone guide line
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(skinAngle) * radius, cy - Math.sin(skinAngle) * radius);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#f43f5e';
      ctx.fillText('SKIN TONE', cx + Math.cos(skinAngle) * radius * 0.6 + 6, cy - Math.sin(skinAngle) * radius * 0.6);
    }

    // Plot Chrominance UV points
    ctx.fillStyle = 'rgba(56, 189, 248, 0.3)';
    const totalPixels = sw * sh;
    for (let i = 0; i < totalPixels; i += 2) {
      const idx = i * 4;
      const r = data[idx + 0] / 255;
      const g = data[idx + 1] / 255;
      const b = data[idx + 2] / 255;

      const u = -0.14713 * r - 0.28886 * g + 0.436 * b;
      const v = 0.615 * r - 0.51499 * g - 0.10001 * b;

      const px = cx + u * radius * 2.2;
      const py = cy - v * radius * 2.2;

      ctx.fillRect(px, py, 1.5, 1.5);
    }
  }

  drawParade(ctx, data, sw, sh, w, h) {
    const colW = w / 3;
    const channels = [
      { name: 'RED', color: '#ef4444', off: 0 },
      { name: 'GREEN', color: '#22c55e', off: 1 },
      { name: 'BLUE', color: '#3b82f6', off: 2 }
    ];

    for (let c = 0; c < 3; c++) {
      const ch = channels[c];
      const startX = c * colW;

      ctx.strokeStyle = '#1e293b';
      ctx.strokeRect(startX, 0, colW, h);

      ctx.fillStyle = ch.color;
      ctx.font = 'bold 9px monospace';
      ctx.fillText(ch.name, startX + 6, 14);

      ctx.fillStyle = ch.color + '44';
      const totalPixels = sw * sh;
      for (let i = 0; i < totalPixels; i += 2) {
        const val = data[i * 4 + ch.off];
        const x = startX + (i % sw) * (colW / sw);
        const y = h - (val / 255) * (h - 20) - 10;
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }
  }

  drawHistogram(ctx, data, sw, sh, w, h) {
    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);

    const total = sw * sh;
    for (let i = 0; i < total; i++) {
      histR[data[i * 4 + 0]]++;
      histG[data[i * 4 + 1]]++;
      histB[data[i * 4 + 2]]++;
    }

    let maxCount = 1;
    for (let i = 0; i < 256; i++) {
      if (histR[i] > maxCount) maxCount = histR[i];
      if (histG[i] > maxCount) maxCount = histG[i];
      if (histB[i] > maxCount) maxCount = histB[i];
    }

    const binW = w / 256;
    for (let i = 0; i < 256; i++) {
      const hR = (histR[i] / maxCount) * (h - 20);
      const hG = (histG[i] / maxCount) * (h - 20);
      const hB = (histB[i] / maxCount) * (h - 20);

      ctx.fillStyle = 'rgba(239, 68, 68, 0.4)';
      ctx.fillRect(i * binW, h - hR, binW, hR);

      ctx.fillStyle = 'rgba(34, 197, 94, 0.4)';
      ctx.fillRect(i * binW, h - hG, binW, hG);

      ctx.fillStyle = 'rgba(59, 130, 246, 0.4)';
      ctx.fillRect(i * binW, h - hB, binW, hB);
    }
  }
}
