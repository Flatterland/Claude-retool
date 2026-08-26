/**
 * EasyColor - CineDream Direct On-Viewer Gesture Engine
 * Point-and-click direct grading on footage: click on shadows, midtones, highlights, skin, or sky
 * and drag to raise, lower, tint, warm/cool, or recolor immediately.
 */

export class DirectGrader {
  constructor(canvas, gpuEngine, onGradeChange) {
    this.canvas = canvas;
    this.gpu = gpuEngine;
    this.onGradeChange = onGradeChange || (() => {});

    this.enabled = true;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.activeZone = null; // 'shadows' | 'midtones' | 'highlights' | 'skin' | 'sky' | 'foliage'
    this.activeMode = 'exposure'; // 'exposure' | 'color-tint' | 'saturation' | 'contrast'
    this.initialParamState = null;

    // HUD overlay canvas
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.className = 'direct-grader-hud';
    this.hudCanvas.style.position = 'absolute';
    this.hudCanvas.style.left = '0';
    this.hudCanvas.style.top = '0';
    this.hudCanvas.style.width = '100%';
    this.hudCanvas.style.height = '100%';
    this.hudCanvas.style.pointerEvents = 'none';
    this.hudCanvas.style.zIndex = '10';
    this.hudCtx = this.hudCanvas.getContext('2d');

    this.currentMousePos = { x: -1, y: -1, u: 0, v: 0 };
    this.hoverPixel = { r: 0, g: 0, b: 0, luma: 0, h: 0, s: 0, v: 0 };

    this.setupListeners();
  }

  attachToContainer(container) {
    container.style.position = 'relative';
    container.appendChild(this.hudCanvas);
    this.resizeHUD();
  }

  resizeHUD() {
    const rect = this.canvas.getBoundingClientRect();
    this.hudCanvas.width = rect.width * (window.devicePixelRatio || 1);
    this.hudCanvas.height = rect.height * (window.devicePixelRatio || 1);
    this.hudCtx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
  }

  setupListeners() {
    this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
    window.addEventListener('mousemove', (e) => {
      if (this.isDragging) this.handleMouseDrag(e);
    });
    window.addEventListener('mouseup', (e) => {
      if (this.isDragging) this.handleMouseUp(e);
    });
    this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());
  }

  getNormalizedCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const u = Math.max(0, Math.min(1, x / rect.width));
    const v = Math.max(0, Math.min(1, y / rect.height));
    return { x, y, u, v, width: rect.width, height: rect.height };
  }

  rgb2hsv(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    const s = max === 0 ? 0 : d / max;
    const v = max;

    if (max !== min) {
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return { h, s, v };
  }

  detectZoneAndVector(r, g, b) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const { h, s, v } = this.rgb2hsv(r, g, b);

    let zoneName = 'MIDTONES';
    let zoneType = 'midtones';
    let colorTag = '#38bdf8';

    // Vector recognition
    // Skin Tone vector: Hue ~ 15° to 35° (0.04 to 0.10) with moderate saturation
    if (h >= 0.02 && h <= 0.11 && s >= 0.12 && luma >= 0.15 && luma <= 0.85) {
      zoneName = 'SKIN TONE';
      zoneType = 'skin';
      colorTag = '#f472b6';
    } else if (h >= 0.50 && h <= 0.68 && s >= 0.15) {
      // Sky / Blue
      zoneName = 'SKY / BLUE';
      zoneType = 'sky';
      colorTag = '#60a5fa';
    } else if (h >= 0.20 && h <= 0.45 && s >= 0.15) {
      // Foliage / Green
      zoneName = 'FOLIAGE / GREEN';
      zoneType = 'foliage';
      colorTag = '#4ade80';
    } else if (luma < 0.25) {
      zoneName = 'SHADOWS / LIFT';
      zoneType = 'shadows';
      colorTag = '#818cf8';
    } else if (luma > 0.70) {
      zoneName = 'HIGHLIGHTS / GAIN';
      zoneType = 'highlights';
      colorTag = '#fbbf24';
    } else {
      zoneName = 'MIDTONES / GAMMA';
      zoneType = 'midtones';
      colorTag = '#38bdf8';
    }

    return { zoneName, zoneType, colorTag, luma, h, s, v };
  }

  handleMouseMove(e) {
    if (!this.enabled || this.isDragging) return;
    const coords = this.getNormalizedCoords(e);
    this.currentMousePos = coords;

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    this.hoverPixel = {
      ...pixel,
      ...this.detectZoneAndVector(pixel.r, pixel.g, pixel.b)
    };

    this.drawHoverHUD();
  }

  handleMouseDown(e) {
    if (!this.enabled || e.button !== 0) return;
    const coords = this.getNormalizedCoords(e);
    this.isDragging = true;
    this.dragStartX = coords.x;
    this.dragStartY = coords.y;

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    const detection = this.detectZoneAndVector(pixel.r, pixel.g, pixel.b);
    this.activeZone = detection.zoneType;

    // Detect modifier key
    if (e.shiftKey) {
      this.activeMode = 'color-tint';
    } else if (e.altKey) {
      this.activeMode = 'contrast';
    } else if (e.ctrlKey || e.metaKey) {
      this.activeMode = 'saturation';
    } else {
      this.activeMode = 'exposure';
    }

    // Capture initial state from host app
    this.initialParamState = this.onGradeChange({ type: 'get_state' });
    this.drawDragHUD(0, 0);
  }

  handleMouseDrag(e) {
    if (!this.isDragging) return;
    const rect = this.canvas.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;

    const deltaX = currentX - this.dragStartX;
    const deltaY = this.dragStartY - currentY; // Invert Y so up is positive

    this.applyGestureDelta(deltaX, deltaY);
    this.drawDragHUD(deltaX, deltaY);
  }

  applyGestureDelta(deltaX, deltaY) {
    if (!this.initialParamState) return;
    const sensitivity = 0.005;
    const colorSensitivity = 0.003;

    const newParams = JSON.parse(JSON.stringify(this.initialParamState));

    if (this.activeMode === 'exposure') {
      const expDelta = deltaY * sensitivity;

      if (this.activeZone === 'shadows') {
        // Raise/lower Lift
        newParams.lift = newParams.lift || { r: 0, g: 0, b: 0, master: 0 };
        newParams.lift.master = (this.initialParamState.lift?.master || 0) + expDelta * 0.4;
      } else if (this.activeZone === 'highlights') {
        // Raise/lower Gain
        newParams.gain = newParams.gain || { r: 1, g: 1, b: 1, master: 0 };
        newParams.gain.master = (this.initialParamState.gain?.master || 0) + expDelta * 0.5;
      } else if (this.activeZone === 'skin') {
        // Adjust exposure specifically in midtone/skin warmth
        newParams.midtones = newParams.midtones || { r: 0, g: 0, b: 0 };
        newParams.midtones.r = (this.initialParamState.midtones?.r || 0) + expDelta * 0.2;
        newParams.midtones.g = (this.initialParamState.midtones?.g || 0) + expDelta * 0.15;
      } else {
        // Midtones / Gamma exposure
        newParams.exposure = (this.initialParamState.exposure || 0) + expDelta;
      }

      // Horizontal adjusts saturation concurrently
      if (Math.abs(deltaX) > 5) {
        const satDelta = deltaX * sensitivity;
        newParams.saturation = Math.max(0, (this.initialParamState.saturation ?? 1.0) + satDelta);
      }

    } else if (this.activeMode === 'color-tint') {
      // Shift Temperature (X) and Tint (Y)
      const tempDelta = deltaX * colorSensitivity;
      const tintDelta = deltaY * colorSensitivity;
      newParams.temperature = Math.max(-1, Math.min(1, (this.initialParamState.temperature || 0) + tempDelta));
      newParams.tint = Math.max(-1, Math.min(1, (this.initialParamState.tint || 0) + tintDelta));

    } else if (this.activeMode === 'contrast') {
      const contrastDelta = deltaY * sensitivity * 0.8;
      newParams.contrast = Math.max(0.1, (this.initialParamState.contrast ?? 1.0) + contrastDelta);

    } else if (this.activeMode === 'saturation') {
      const satDelta = deltaY * sensitivity;
      newParams.saturation = Math.max(0, (this.initialParamState.saturation ?? 1.0) + satDelta);
    }

    this.onGradeChange({ type: 'update_params', params: newParams });
  }

  handleMouseUp() {
    this.isDragging = false;
    this.initialParamState = null;
    this.clearHUD();
    this.drawHoverHUD();
  }

  handleMouseLeave() {
    if (!this.isDragging) {
      this.clearHUD();
    }
  }

  clearHUD() {
    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, this.hudCanvas.width, this.hudCanvas.height);
  }

  drawHoverHUD() {
    const ctx = this.hudCtx;
    const { x, y, width, height } = this.currentMousePos;
    if (x < 0 || y < 0 || !this.enabled) return;

    this.clearHUD();

    const p = this.hoverPixel;
    const loupeRadius = 24;

    // Loupe ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, loupeRadius, 0, Math.PI * 2);
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 8;
    ctx.stroke();

    // Crosshair center
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y);
    ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
    ctx.stroke();

    // Floating Badge with Zone Name & RGB/IRE readout
    const badgeX = Math.min(width - 160, Math.max(10, x + 32));
    const badgeY = Math.min(height - 70, Math.max(20, y - 20));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, badgeX, badgeY, 150, 56, 8);
    ctx.fill();
    ctx.stroke();

    // Text details
    ctx.fillStyle = p.colorTag || '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(p.zoneName || 'TARGET', badgeX + 10, badgeY + 18);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    const ire = Math.round(p.luma * 100);
    ctx.fillText(`IRE: ${ire}  RGB: ${p.rawR},${p.rawG},${p.rawB}`, badgeX + 10, badgeY + 34);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '9px system-ui, sans-serif';
    ctx.fillText('Click + Drag to Grade', badgeX + 10, badgeY + 48);

    ctx.restore();
  }

  drawDragHUD(deltaX, deltaY) {
    const ctx = this.hudCtx;
    this.clearHUD();

    const startX = this.dragStartX;
    const startY = this.dragStartY;
    const curX = startX + deltaX;
    const curY = startY - deltaY;

    ctx.save();

    // Connecting motion vector
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Anchor origin ring
    ctx.beginPath();
    ctx.arc(startX, startY, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    // Dynamic drag ring
    ctx.beginPath();
    ctx.arc(curX, curY, 20, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.fill();
    ctx.stroke();

    // Status readout overlay
    const readoutX = curX + 28;
    const readoutY = curY - 10;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, readoutX, readoutY, 130, 44, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(this.activeMode.toUpperCase(), readoutX + 10, readoutY + 16);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px monospace';
    const signY = deltaY >= 0 ? '+' : '';
    const signX = deltaX >= 0 ? '+' : '';
    if (this.activeMode === 'exposure') {
      ctx.fillText(`ΔEV: ${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
    } else if (this.activeMode === 'color-tint') {
      ctx.fillText(`T:${signX}${(deltaX * 0.01).toFixed(2)} Tint:${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
    } else {
      ctx.fillText(`Val: ${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
    }

    ctx.restore();
  }

  drawRoundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}
