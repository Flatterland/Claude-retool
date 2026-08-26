/**
 * EasyColor - CineDream Direct On-Screen Grading Engine
 * Replicates the full CineDream direct-on-screen grading toolkit (docs.cinedream.io/direct-on-screen-grading)
 * Supports: Tonal Range (Shift+E), HSL Target Color (H), White Balance (T), Contrast (C), Global Exposure (E).
 */

export class DirectGrader {
  constructor(canvas, gpuEngine, onGradeChange) {
    this.canvas = canvas;
    this.gpu = gpuEngine;
    this.onGradeChange = onGradeChange || (() => {});
    this.powerWindow = null; // Injected reference to avoid color shifts during mask interaction

    this.enabled = true;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;

    // CineDream Tool Modes: 'tonal' | 'hsl' | 'temp-tint' | 'contrast' | 'exposure' | 'tonal-sat'
    this.activeTool = 'tonal';
    this.activeZone = null;
    this.targetHSL = { h: 0, s: 0, l: 0, r: 0, g: 0, b: 0 };
    this.initialParamState = null;
    this.viewRect = { x: 0, y: 0, width: canvas.width, height: canvas.height };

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

    this.currentMousePos = { x: -1, y: -1, u: 0, v: 0, inside: false };
    this.hoverPixel = { r: 0, g: 0, b: 0, luma: 0, h: 0, s: 0, v: 0 };

    this.setupListeners();
  }

  attachToContainer(container) {
    container.style.position = 'relative';
    container.appendChild(this.hudCanvas);
    this.resizeHUD();
  }

  setPowerWindowRef(pw) {
    this.powerWindow = pw;
  }

  setTool(toolName) {
    this.activeTool = toolName;
    this.drawHoverHUD();
  }

  setViewportRect(rect) {
    this.viewRect = rect;
  }

  resizeHUD() {
    const rect = this.canvas.getBoundingClientRect();
    this.hudCanvas.width = rect.width * (window.devicePixelRatio || 1);
    this.hudCanvas.height = rect.height * (window.devicePixelRatio || 1);
    this.hudCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.hudCtx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
  }

  setupListeners() {
    this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
    window.addEventListener('mousemove', (e) => {
      if (this.isDragging) this.handleMouseDrag(e);
    });
    window.addEventListener('mouseup', () => {
      if (this.isDragging) this.handleMouseUp();
    });
    this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());

    // CineDream Direct Tool Hotkeys
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      if (e.shiftKey && (e.key === 'E' || e.key === 'e')) {
        e.preventDefault();
        this.setTool('tonal');
        this.updateToolUI('tonal');
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        this.setTool('hsl');
        this.updateToolUI('hsl');
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        this.setTool('temp-tint');
        this.updateToolUI('temp-tint');
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        this.setTool('contrast');
        this.updateToolUI('contrast');
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        this.setTool('exposure');
        this.updateToolUI('exposure');
      }
    });
  }

  updateToolUI(tool) {
    document.querySelectorAll('.cinedream-tool-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
  }

  getNormalizedCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const vr = this.viewRect;
    const inside = (sx >= vr.x && sx <= vr.x + vr.width && sy >= vr.y && sy <= vr.y + vr.height);
    const u = Math.max(0, Math.min(1, (sx - vr.x) / Math.max(1, vr.width)));
    const v = Math.max(0, Math.min(1, (sy - vr.y) / Math.max(1, vr.height)));

    return { x: sx, y: sy, u, v, width: rect.width, height: rect.height, inside };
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

  detectColorClassification(r, g, b) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const { h, s, v } = this.rgb2hsv(r, g, b);

    let name = 'COLOR';
    let colorTag = '#38bdf8';

    if (h >= 0.02 && h <= 0.11 && s >= 0.12 && luma >= 0.15 && luma <= 0.85) {
      name = 'SKIN TONE';
      colorTag = '#f472b6';
    } else if (h >= 0.50 && h <= 0.68 && s >= 0.15) {
      name = 'SKY / BLUE';
      colorTag = '#60a5fa';
    } else if (h >= 0.20 && h <= 0.45 && s >= 0.15) {
      name = 'FOLIAGE / GREEN';
      colorTag = '#4ade80';
    } else if ((h >= 0.95 || h <= 0.02) && s >= 0.25) {
      name = 'RED VECTOR';
      colorTag = '#ef4444';
    } else if (h >= 0.11 && h <= 0.18 && s >= 0.25) {
      name = 'YELLOW VECTOR';
      colorTag = '#eab308';
    } else if (h >= 0.75 && h <= 0.94 && s >= 0.2) {
      name = 'MAGENTA VECTOR';
      colorTag = '#ec4899';
    } else if (luma < 0.22) {
      name = 'SHADOWS';
      colorTag = '#818cf8';
    } else if (luma > 0.72) {
      name = 'HIGHLIGHTS';
      colorTag = '#fbbf24';
    } else {
      name = 'MIDTONES';
      colorTag = '#38bdf8';
    }

    return { name, colorTag, luma, h, s, v };
  }

  handleMouseMove(e) {
    if (!this.enabled || this.isDragging) return;

    // If power window is active / hovered, do not show direct grading loupe
    if (this.powerWindow && (this.powerWindow.activeHandle || this.powerWindow.getHitHandle(e.clientX - this.canvas.getBoundingClientRect().left, e.clientY - this.canvas.getBoundingClientRect().top))) {
      this.clearHUD();
      return;
    }

    const coords = this.getNormalizedCoords(e);
    this.currentMousePos = coords;

    if (!coords.inside) {
      this.clearHUD();
      return;
    }

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    this.hoverPixel = {
      ...pixel,
      ...this.detectColorClassification(pixel.r, pixel.g, pixel.b)
    };

    this.drawHoverHUD();
  }

  handleMouseDown(e) {
    if (!this.enabled || e.button !== 0) return;

    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // CRITICAL: If clicking on Power Window handle or gizmo, ignore direct color grading!
    if (this.powerWindow) {
      const hitPw = this.powerWindow.getHitHandle(sx, sy);
      if (hitPw || this.powerWindow.activeHandle) {
        return; // Halt direct grader to prevent color changes when moving mask!
      }
    }

    const coords = this.getNormalizedCoords(e);
    if (!coords.inside) return;

    this.isDragging = true;
    this.dragStartX = coords.x;
    this.dragStartY = coords.y;

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    const detection = this.detectColorClassification(pixel.r, pixel.g, pixel.b);
    this.activeZone = detection.name;
    this.targetHSL = {
      h: detection.h,
      s: detection.s,
      l: detection.luma,
      r: pixel.r,
      g: pixel.g,
      b: pixel.b
    };

    this.initialParamState = this.onGradeChange({ type: 'get_state' });
    this.drawDragHUD(0, 0, e);
  }

  handleMouseDrag(e) {
    if (!this.isDragging) return;
    const rect = this.canvas.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;

    const deltaX = currentX - this.dragStartX;
    const deltaY = this.dragStartY - currentY;

    this.applyCineDreamGesture(deltaX, deltaY, e);
    this.drawDragHUD(deltaX, deltaY, e);
  }

  applyCineDreamGesture(deltaX, deltaY, e) {
    if (!this.initialParamState) return;
    const sensitivity = 0.005;
    const newParams = JSON.parse(JSON.stringify(this.initialParamState));

    // 1. Tonal Tool (Shift+E): Shadows (Lift), Midtones (Gamma), Highlights (Gain)
    if (this.activeTool === 'tonal') {
      const delta = deltaY * sensitivity;

      if (this.hoverPixel.luma < 0.30) {
        // Shadows -> Lift
        newParams.lift = newParams.lift || { r: 0, g: 0, b: 0, master: 0 };
        newParams.lift.master = (this.initialParamState.lift?.master || 0) + delta * 0.4;
      } else if (this.hoverPixel.luma > 0.65) {
        // Highlights -> Gain
        newParams.gain = newParams.gain || { r: 1, g: 1, b: 1, master: 0 };
        newParams.gain.master = (this.initialParamState.gain?.master || 0) + delta * 0.5;
      } else {
        // Midtones -> Gamma
        newParams.gamma = newParams.gamma || { r: 1, g: 1, b: 1, master: 0 };
        newParams.gamma.master = (this.initialParamState.gamma?.master || 0) + delta * 0.4;
      }

    // 2. HSL Vector Tool (H): Isolate ANY targeted color in the frame
    } else if (this.activeTool === 'hsl') {
      newParams.qualifier = newParams.qualifier || {};
      newParams.qualifier.enabled = true;
      newParams.qualifier.hueCenter = this.targetHSL.h;
      newParams.qualifier.hueWidth = 0.15;
      newParams.qualifier.satMin = Math.max(0, this.targetHSL.s - 0.35);
      newParams.qualifier.satMax = Math.min(1, this.targetHSL.s + 0.35);
      newParams.qualifier.lumMin = Math.max(0, this.targetHSL.l - 0.35);
      newParams.qualifier.lumMax = Math.min(1, this.targetHSL.l + 0.35);

      if (e.altKey) {
        // Option/Alt -> Modifies Luma of isolated color
        const lumDelta = deltaY * sensitivity;
        newParams.exposure = (this.initialParamState.exposure || 0) + lumDelta;
      } else if (e.ctrlKey || e.metaKey) {
        // Ctrl/Cmd -> Modifies Saturation of isolated color
        const satDelta = deltaY * sensitivity;
        newParams.saturation = Math.max(0, (this.initialParamState.saturation ?? 1.0) + satDelta);
      } else {
        // Default -> Modifies Hue of isolated color
        const hueDelta = deltaY * 0.8;
        newParams.hueRotate = (this.initialParamState.hueRotate || 0) + hueDelta;
      }

    // 3. White Balance / Temp & Tint (T)
    } else if (this.activeTool === 'temp-tint') {
      const tempDelta = deltaX * sensitivity * 0.5;
      const tintDelta = deltaY * sensitivity * 0.5;
      newParams.temperature = Math.max(-1, Math.min(1, (this.initialParamState.temperature || 0) + tempDelta));
      newParams.tint = Math.max(-1, Math.min(1, (this.initialParamState.tint || 0) + tintDelta));

    // 4. Contrast & Pivot (C)
    } else if (this.activeTool === 'contrast') {
      const contrastDelta = deltaY * sensitivity * 0.8;
      const pivotDelta = deltaX * sensitivity * 0.3;
      newParams.contrast = Math.max(0.1, (this.initialParamState.contrast ?? 1.0) + contrastDelta);
      newParams.pivot = Math.max(0.1, Math.min(0.9, (this.initialParamState.pivot ?? 0.435) + pivotDelta));

    // 5. Global Exposure (E)
    } else if (this.activeTool === 'exposure') {
      const expDelta = deltaY * sensitivity;
      newParams.exposure = (this.initialParamState.exposure || 0) + expDelta;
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
    const { x, y, width, height, inside } = this.currentMousePos;
    if (x < 0 || y < 0 || !this.enabled || !inside) return;

    this.clearHUD();

    const p = this.hoverPixel;
    const loupeRadius = 24;

    // 1. Crosshair Loupe
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, loupeRadius, 0, Math.PI * 2);
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 8;
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y);
    ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
    ctx.stroke();

    // 2. Info Badge
    const badgeX = Math.min(width - 170, Math.max(10, x + 32));
    const badgeY = Math.min(height - 75, Math.max(20, y - 20));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, badgeX, badgeY, 160, 58, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = p.colorTag || '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(`${p.name} [${this.activeTool.toUpperCase()}]`, badgeX + 10, badgeY + 18);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    const ire = Math.round(p.luma * 100);
    ctx.fillText(`IRE: ${ire}  RGB: ${p.rawR},${p.rawG},${p.rawB}`, badgeX + 10, badgeY + 34);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '9px system-ui, sans-serif';
    ctx.fillText('Drag to Grade On-Screen', badgeX + 10, badgeY + 48);

    // 3. CineDream Bottom-Left Modifier Hints HUD
    this.drawModifierHints(ctx, height);

    ctx.restore();
  }

  drawModifierHints(ctx, height) {
    const hintY = height - 26;
    let hintText = '';

    if (this.activeTool === 'hsl') {
      hintText = '💡 [HSL Tool] Drag = Hue | Option/Alt = Luma | Ctrl/Cmd = Saturation';
    } else if (this.activeTool === 'tonal') {
      hintText = '💡 [Tonal Tool (Shift+E)] Shadows: Lift | Midtones: Gamma | Highlights: Gain';
    } else if (this.activeTool === 'temp-tint') {
      hintText = '💡 [White Balance (T)] Horizontal = Temperature | Vertical = Tint';
    } else if (this.activeTool === 'contrast') {
      hintText = '💡 [Contrast (C)] Vertical = Contrast | Horizontal = Pivot';
    } else {
      hintText = '💡 [Exposure (E)] Drag Vertical = Master Exposure EV';
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    this.drawRoundedRect(ctx, 12, hintY - 16, 440, 26, 6);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.fillText(hintText, 20, hintY + 2);
  }

  drawDragHUD(deltaX, deltaY, e) {
    const ctx = this.hudCtx;
    this.clearHUD();

    const startX = this.dragStartX;
    const startY = this.dragStartY;
    const curX = startX + deltaX;
    const curY = startY - deltaY;

    ctx.save();

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(startX, startY, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(curX, curY, 20, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.fill();
    ctx.stroke();

    const readoutX = curX + 28;
    const readoutY = curY - 10;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, readoutX, readoutY, 140, 46, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(`${this.activeTool.toUpperCase()} (${this.activeZone})`, readoutX + 10, readoutY + 16);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px monospace';
    const signY = deltaY >= 0 ? '+' : '';
    const signX = deltaX >= 0 ? '+' : '';

    if (this.activeTool === 'hsl') {
      if (e.altKey) ctx.fillText(`Luma: ${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
      else if (e.ctrlKey || e.metaKey) ctx.fillText(`Sat: ${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
      else ctx.fillText(`Hue: ${signY}${Math.round(deltaY * 0.8)}°`, readoutX + 10, readoutY + 34);
    } else if (this.activeTool === 'temp-tint') {
      ctx.fillText(`T:${signX}${(deltaX * 0.01).toFixed(2)} Tint:${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
    } else {
      ctx.fillText(`ΔVal: ${signY}${(deltaY * 0.01).toFixed(2)}`, readoutX + 10, readoutY + 34);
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
