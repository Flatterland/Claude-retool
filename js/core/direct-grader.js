/**
 * EasyColor - Direct On-Screen Grading Engine (Click & Grade™ Parity)
 * Exact continuous color sampling, simultaneous 2D Hue + Sat editing, Shift/Ctrl modifier locking.
 */

import { shouldIgnoreKeyEvent } from '../ui/keyboard.js';

export class DirectGrader {
  constructor(canvas, gpuEngine, onGradeChange) {
    this.canvas = canvas;
    this.gpu = gpuEngine;
    this.onGradeChange = onGradeChange || (() => {});

    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.className = 'direct-grader-hud';
    this.hudCtx = this.hudCanvas.getContext('2d');

    this.enabled = true;
    this.activeTool = 'hsl'; // 'hsl' | 'tonal' | 'temp-tint' | 'contrast' | 'exposure' | 'saturation'
    this.hslSubmode = 'free'; // 'free' (Hue+Sat simultaneous) | 'sat' (Shift) | 'luma' (Ctrl)

    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.lastDeltaX = 0;
    this.lastDeltaY = 0;

    this.currentMousePos = { x: -1, y: -1, u: 0, v: 0, inside: false };
    this.hoverPixel = { r: 0, g: 0, b: 0, luma: 0, hex: '#000000', name: 'None', rawR: 0, rawG: 0, rawB: 0 };
    this.activeZone = null;
    this.targetHSL = { h: 0, s: 0, l: 0, r: 0, g: 0, b: 0, hex: '#000000' };

    this.modifiers = { shift: false, alt: false, ctrl: false, meta: false };
    this.initialParamState = null;
    this.viewRect = { x: 0, y: 0, width: 800, height: 450 };

    this.setupHUD();
    this.setupListeners();
  }

  setPowerWindowRef(powerWindow) {
    this.powerWindow = powerWindow;
  }

  attachToContainer(container) {
    container.appendChild(this.hudCanvas);
    this.resizeHUD();
  }

  setViewportRect(rect) {
    if (rect) this.viewRect = rect;
  }

  setupHUD() {
    this.hudCanvas.style.position = 'absolute';
    this.hudCanvas.style.top = '0';
    this.hudCanvas.style.left = '0';
    this.hudCanvas.style.width = '100%';
    this.hudCanvas.style.height = '100%';
    this.hudCanvas.style.pointerEvents = 'none';
    this.hudCanvas.style.zIndex = '30';
  }

  setTool(tool) {
    this.activeTool = tool;
    this.clearHUD();
    this.drawHoverHUD();
  }

  resizeHUD() {
    const rect = this.canvas.getBoundingClientRect();
    this.hudCanvas.width = rect.width * (window.devicePixelRatio || 1);
    this.hudCanvas.height = rect.height * (window.devicePixelRatio || 1);
    this.hudCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.hudCtx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
  }

  setupListeners() {
    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.isDragging) e.preventDefault();
    });

    this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));

    window.addEventListener('mousemove', (e) => {
      if (this.isDragging) {
        this.updateModifiersFromEvent(e);
        this.handleMouseDrag(e);
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.isDragging) this.handleMouseUp();
    });

    this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());

    // Modifier Key Tracking & CineDream Shortcuts
    window.addEventListener('keydown', (e) => {
      this.updateModifiersFromEvent(e);

      if (shouldIgnoreKeyEvent(e)) return;

      if (e.shiftKey && (e.key === 'E' || e.key === 'e')) {
        e.preventDefault();
        this.setTool('tonal');
        this.updateToolUI('tonal');
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        this.setTool('hsl');
        this.updateToolUI('hsl');
      } else if (e.key === 'w' || e.key === 'W' || e.key === 't' || e.key === 'T') {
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
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this.setTool('saturation');
        this.updateToolUI('saturation');
      }

      if (this.isDragging) {
        this.applyCineDreamGesture(this.lastDeltaX, this.lastDeltaY);
        this.drawDragHUD(this.lastDeltaX, this.lastDeltaY);
      } else {
        this.drawHoverHUD();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.updateModifiersFromEvent(e);
      if (this.isDragging) {
        this.applyCineDreamGesture(this.lastDeltaX, this.lastDeltaY);
        this.drawDragHUD(this.lastDeltaX, this.lastDeltaY);
      } else {
        this.drawHoverHUD();
      }
    });
  }

  updateModifiersFromEvent(e) {
    this.modifiers.shift = e.shiftKey;
    this.modifiers.alt = e.altKey;
    this.modifiers.ctrl = e.ctrlKey;
    this.modifiers.meta = e.metaKey;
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

  rgbToHex(r, g, b) {
    const toHex = (n) => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  // 100% Continuous Exact Color Detection (No Discrete Vector Snapping)
  detectColorDetails(r, g, b) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const { h, s, v } = this.rgb2hsv(r, g, b);
    const hex = this.rgbToHex(r, g, b);

    const name = `COLOR (${hex.toUpperCase()})`;
    const colorTag = hex;
    const targetHue = h;

    let tonalRange = 'MIDTONES';
    if (luma < 0.25) tonalRange = 'SHADOWS';
    else if (luma > 0.70) tonalRange = 'HIGHLIGHTS';

    return {
      name,
      tonalRange,
      colorTag,
      targetHue,
      exactHue: h,
      exactSat: s,
      exactLum: luma,
      hex,
      luma,
      h,
      s,
      v
    };
  }

  handleMouseMove(e) {
    if (!this.enabled || this.isDragging) return;

    if (this.powerWindow && (this.powerWindow.activeHandle || this.powerWindow.getHitHandle(e.clientX - this.canvas.getBoundingClientRect().left, e.clientY - this.canvas.getBoundingClientRect().top))) {
      this.clearHUD();
      return;
    }

    this.updateModifiersFromEvent(e);
    const coords = this.getNormalizedCoords(e);
    this.currentMousePos = coords;

    if (!coords.inside) {
      this.clearHUD();
      return;
    }

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    this.hoverPixel = {
      ...pixel,
      ...this.detectColorDetails(pixel.r, pixel.g, pixel.b)
    };

    this.drawHoverHUD();
  }

  handleMouseDown(e) {
    if (!this.enabled || e.button !== 0) return;

    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (this.powerWindow) {
      const hitPw = this.powerWindow.getHitHandle(sx, sy);
      if (hitPw || this.powerWindow.activeHandle) {
        return;
      }
    }

    this.updateModifiersFromEvent(e);
    const coords = this.getNormalizedCoords(e);
    if (!coords.inside) return;

    this.isDragging = true;
    this.dragStartX = coords.x;
    this.dragStartY = coords.y;
    this.lastDeltaX = 0;
    this.lastDeltaY = 0;

    const pixel = this.gpu.readPixel(coords.u, coords.v);
    const det = this.detectColorDetails(pixel.r, pixel.g, pixel.b);

    this.activeZone = det.name;
    this.targetHSL = {
      h: det.targetHue,
      s: det.exactSat,
      l: det.exactLum,
      r: pixel.r,
      g: pixel.g,
      b: pixel.b,
      hex: det.hex
    };

    // Multi-Color Node Management: If currently on an already graded color, auto-create a new node
    if (this.activeTool === 'hsl') {
      const activeNode = this.onGradeChange({ type: 'get_active_node' });
      if (activeNode) {
        const hasExistingGrade = (activeNode.params.hueRotate !== 0 || activeNode.params.saturation !== 1.0 || activeNode.params.exposure !== 0 || activeNode.params.qualifier?.enabled);
        const existingHue = activeNode.params.qualifier?.hueCenter;
        const isDifferentColor = existingHue !== undefined && (Math.min(Math.abs(existingHue - det.targetHue), 1.0 - Math.abs(existingHue - det.targetHue)) > 0.05);

        if (hasExistingGrade && isDifferentColor) {
          this.onGradeChange({
            type: 'add_node',
            nodeType: 'qualifier_keyer',
            name: `HSL: ${det.name}`
          });
        }
      }
    }

    this.initialParamState = this.onGradeChange({ type: 'get_state' });
    this.drawDragHUD(0, 0);
  }

  handleMouseDrag(e) {
    if (!this.isDragging) return;
    const rect = this.canvas.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;

    const deltaX = currentX - this.dragStartX;
    const deltaY = this.dragStartY - currentY;
    this.lastDeltaX = deltaX;
    this.lastDeltaY = deltaY;

    this.applyCineDreamGesture(deltaX, deltaY);
    this.drawDragHUD(deltaX, deltaY);
  }

  applyCineDreamGesture(deltaX, deltaY) {
    if (!this.initialParamState) return;
    const sensitivity = 0.005;
    const newParams = JSON.parse(JSON.stringify(this.initialParamState));

    // 1. Tonal Range Tool (Shift+E): Shadows (Lift), Midtones (Gamma), Highlights (Gain)
    if (this.activeTool === 'tonal') {
      const delta = deltaY * sensitivity;

      if (this.hoverPixel.luma < 0.30) {
        newParams.lift = newParams.lift || { r: 0, g: 0, b: 0, master: 0 };
        newParams.lift.master = (this.initialParamState.lift?.master || 0) + delta * 0.4;
      } else if (this.hoverPixel.luma > 0.65) {
        newParams.gain = newParams.gain || { r: 1, g: 1, b: 1, master: 0 };
        newParams.gain.master = (this.initialParamState.gain?.master || 0) + delta * 0.5;
      } else {
        newParams.gamma = newParams.gamma || { r: 1, g: 1, b: 1, master: 0 };
        newParams.gamma.master = (this.initialParamState.gamma?.master || 0) + delta * 0.4;
      }

    // 2. HSL Vector Tool (H): Exact Continuous Color Grading (Simultaneous 2D Hue + Sat with Feathering)
    } else if (this.activeTool === 'hsl') {
      newParams.qualifier = newParams.qualifier || {};
      newParams.qualifier.enabled = true;
      newParams.qualifier.hueCenter = this.targetHSL.h;
      newParams.qualifier.hueWidth = 0.16;
      newParams.qualifier.hueSoftness = 0.12;
      newParams.qualifier.satMin = Math.max(0, this.targetHSL.s - 0.40);
      newParams.qualifier.satMax = Math.min(1, this.targetHSL.s + 0.40);
      newParams.qualifier.lumMin = Math.max(0, this.targetHSL.l - 0.40);
      newParams.qualifier.lumMax = Math.min(1, this.targetHSL.l + 0.40);
      newParams.qualifier.feather = 0.40; // Silky smooth gradient boundary feathering

      const isShift = this.modifiers.shift;
      const isCtrl = this.modifiers.ctrl || this.modifiers.meta || this.modifiers.alt;

      const prevHueCenter = this.initialParamState.qualifier?.hueCenter;
      const isSameColorTarget = prevHueCenter !== undefined && Math.abs(prevHueCenter - this.targetHSL.h) < 0.04;

      const baseHue = isSameColorTarget ? (this.initialParamState.hueRotate || 0) : 0;
      const baseSat = isSameColorTarget ? (this.initialParamState.saturation ?? 1.0) : 1.0;
      const baseExp = isSameColorTarget ? (this.initialParamState.exposure || 0) : 0;

      if (isCtrl) {
        // Ctrl/Cmd / Alt -> Snap to Luminance / Exposure only
        const lumDelta = deltaY * sensitivity;
        newParams.exposure = baseExp + lumDelta;
        newParams.saturation = baseSat;
        newParams.hueRotate = baseHue;
      } else if (isShift) {
        // Shift -> Snap to Saturation only
        const satDelta = deltaY * sensitivity;
        newParams.saturation = Math.max(0, baseSat + satDelta);
        newParams.exposure = baseExp;
        newParams.hueRotate = baseHue;
      } else {
        // Free 2D Drag -> Horizontal (X) smoothly edits Hue, Vertical (Y) smoothly edits Saturation simultaneously
        const hueDelta = deltaX * 0.5;
        const satDelta = deltaY * sensitivity;
        newParams.hueRotate = baseHue + hueDelta;
        newParams.saturation = Math.max(0, baseSat + satDelta);
        newParams.exposure = baseExp;
      }

    // 3. White Balance / Temp & Tint (T / W)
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

    // 6. Global Saturation (S)
    } else if (this.activeTool === 'saturation') {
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
    const { x, y, width, height, inside } = this.currentMousePos;
    if (x < 0 || y < 0 || !this.enabled || !inside) return;

    this.clearHUD();

    const p = this.hoverPixel;
    const loupeRadius = 24;

    // 1. Crosshair Loupe with live sampled color preview
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, loupeRadius, 0, Math.PI * 2);
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 8;
    ctx.stroke();

    // Sampled color center dot
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = p.hex;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 8, y); ctx.lineTo(x - 4, y);
    ctx.moveTo(x + 4, y); ctx.lineTo(x + 8, y);
    ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 4);
    ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 8);
    ctx.stroke();

    // 2. Info Badge
    const isFalseColor = this.gpu.falseColorEnabled;
    const badgeHeight = isFalseColor ? 76 : 60;
    const badgeX = Math.min(width - 200, Math.max(10, x + 32));
    const badgeY = Math.min(height - (badgeHeight + 20), Math.max(20, y - 20));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.strokeStyle = p.colorTag || '#38bdf8';
    ctx.lineWidth = 1.5;
    this.drawRoundedRect(ctx, badgeX, badgeY, 190, badgeHeight, 8);
    ctx.fill();
    ctx.stroke();

    // Swatch block
    ctx.fillStyle = p.hex;
    this.drawRoundedRect(ctx, badgeX + 8, badgeY + 8, 14, 14, 3);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(p.name, badgeX + 28, badgeY + 19);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    const ire = Math.round(p.luma * 100);
    ctx.fillText(`IRE: ${ire}  RGB: ${p.rawR},${p.rawG},${p.rawB}`, badgeX + 10, badgeY + 38);

    if (isFalseColor) {
      let fcText = `FALSE COLOR: ${ire} IRE`;
      if (ire >= 98) fcText = '🔴 98+ IRE (CLIPPING)';
      else if (ire >= 92) fcText = '🟠 92-98 IRE (NEAR CLIP)';
      else if (ire >= 68 && ire <= 72) fcText = '🟡 70 IRE (WHITE 90%)';
      else if (ire >= 52 && ire <= 58) fcText = '🌸 55 IRE (SKIN TONE)';
      else if (ire >= 42 && ire <= 48) fcText = '🟢 45 IRE (18% GREY)';
      else if (ire >= 20 && ire <= 26) fcText = '🔵 22 IRE (SHADOW DETAIL)';
      else if (ire <= 4) fcText = '🟣 0-4 IRE (CRUSHED BLACK)';

      ctx.fillStyle = '#a855f7';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.fillText(fcText, badgeX + 10, badgeY + 52);
    } else {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.fillText('🎯 EXACT CONTINUOUS PIXEL COLOR', badgeX + 10, badgeY + 52);
    }

    // 3. Modifier Hints HUD
    this.drawModifierHints(ctx, height);

    ctx.restore();
  }

  drawModifierHints(ctx, height) {
    const hintY = height - 28;
    let hintText = '';

    const shiftActive = this.modifiers.shift;
    const ctrlActive = this.modifiers.ctrl || this.modifiers.meta || this.modifiers.alt;

    if (this.activeTool === 'hsl') {
      const mode = ctrlActive ? 'LUMA ONLY (CTRL/ALT)' : (shiftActive ? 'SAT ONLY (SHIFT)' : 'FREE 2D (HUE:X + SAT:Y)');
      hintText = `💡 [HSL Tool: ${mode}] Drag: Free 2D (Hue+Sat) | Shift: Sat Only | Ctrl/Cmd: Luma Only`;
    } else if (this.activeTool === 'tonal') {
      hintText = '💡 [Tonal Range (Shift+E)] Shadows: Lift | Midtones: Gamma | Highlights: Gain';
    } else if (this.activeTool === 'temp-tint') {
      hintText = '💡 [White Balance (W/T)] Drag X: Temperature | Drag Y: Tint';
    } else if (this.activeTool === 'contrast') {
      hintText = '💡 [Contrast (C)] Drag Y: Contrast | Drag X: Pivot';
    } else if (this.activeTool === 'saturation') {
      hintText = '💡 [Saturation (S)] Drag Vertical: Master Saturation';
    } else {
      hintText = '💡 [Exposure (E)] Drag Vertical: Master Exposure EV';
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
    this.drawRoundedRect(ctx, 12, hintY - 18, 540, 30, 6);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = shiftActive || ctrlActive ? '#38bdf8' : '#e2e8f0';
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.fillText(hintText, 20, hintY + 2);
  }

  drawDragHUD(deltaX, deltaY) {
    const ctx = this.hudCtx;
    this.clearHUD();

    const startX = this.dragStartX;
    const startY = this.dragStartY;
    const curX = startX + deltaX;
    const curY = startY - deltaY;

    ctx.save();

    // Origin Target Anchor
    ctx.beginPath();
    ctx.arc(startX, startY, 6, 0, Math.PI * 2);
    ctx.fillStyle = this.targetHSL?.hex || 'rgba(56, 189, 248, 0.5)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Pull Vector Line
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draggable Handle
    ctx.beginPath();
    ctx.arc(curX, curY, 12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = this.targetHSL?.hex || '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.fill();
    ctx.stroke();

    const isShift = this.modifiers.shift;
    const isCtrl = this.modifiers.ctrl || this.modifiers.meta || this.modifiers.alt;

    const readoutX = curX + 24;
    const readoutY = curY - 10;
    const readoutWidth = (this.activeTool === 'hsl' && !isShift && !isCtrl) ? 200 : 170;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    this.drawRoundedRect(ctx, readoutX, readoutY, readoutWidth, 52, 6);
    ctx.fill();
    ctx.stroke();

    let modeLabel = 'FREE 2D (HUE+SAT)';
    if (isCtrl) modeLabel = 'LUMA ONLY (CTRL)';
    else if (isShift) modeLabel = 'SAT ONLY (SHIFT)';

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(`${this.activeTool.toUpperCase()} [${modeLabel}]`, readoutX + 10, readoutY + 18);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px monospace';
    const signY = deltaY >= 0 ? '+' : '';
    const signX = deltaX >= 0 ? '+' : '';

    if (this.activeTool === 'hsl') {
      if (isCtrl) {
        ctx.fillText(`ΔLuma: ${signY}${(deltaY * 0.005).toFixed(2)} EV`, readoutX + 10, readoutY + 38);
      } else if (isShift) {
        ctx.fillText(`ΔSat: ${signY}${Math.round(deltaY * 0.5)}%`, readoutX + 10, readoutY + 38);
      } else {
        ctx.fillText(`ΔHue: ${signX}${Math.round(deltaX * 0.5)}°  ΔSat: ${signY}${Math.round(deltaY * 0.5)}%`, readoutX + 10, readoutY + 38);
      }
    } else if (this.activeTool === 'temp-tint') {
      ctx.fillText(`Temp: ${signX}${(deltaX * 0.005).toFixed(2)}  Tint: ${signY}${(deltaY * 0.005).toFixed(2)}`, readoutX + 10, readoutY + 38);
    } else if (this.activeTool === 'contrast') {
      ctx.fillText(`Contr: ${signY}${(deltaY * 0.005).toFixed(2)}  Piv: ${signX}${(deltaX * 0.003).toFixed(2)}`, readoutX + 10, readoutY + 38);
    } else {
      ctx.fillText(`ΔVal: ${signY}${(deltaY * 0.005).toFixed(2)}`, readoutX + 10, readoutY + 38);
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
