/**
 * EasyColor - DaVinci Resolve Style Interactive Power Window Gizmo
 * On-screen visual handles for moving, scaling (Rx/Ry), rotating, and feathering masks.
 */

export class PowerWindowGizmo {
  constructor(canvas, onMaskChange) {
    this.canvas = canvas;
    this.onMaskChange = onMaskChange || (() => {});

    this.enabled = true;
    this.visible = true;
    this.activeHandle = null; // 'center' | 'left' | 'right' | 'top' | 'bottom' | 'rotate' | 'feather'
    this.dragStart = { x: 0, y: 0 };
    this.initialMask = null;

    // Viewport transform mapping
    this.viewRect = { x: 0, y: 0, width: canvas.width, height: canvas.height };

    this.currentMask = {
      enabled: false,
      type: 1, // 1: Ellipse, 2: Rectangle, 3: Vignette
      x: 0.5,
      y: 0.5,
      rx: 0.3,
      ry: 0.25,
      rotation: 0.0, // radians
      feather: 0.2,
      invert: false
    };

    this.setupListeners();
  }

  setViewportRect(rect) {
    this.viewRect = rect;
  }

  setMaskState(maskParams) {
    if (!maskParams) return;
    this.currentMask = { ...this.currentMask, ...maskParams };
  }

  // Convert normalized mask coord [0..1] to canvas screen pixels
  maskToScreen(mx, my) {
    const vr = this.viewRect;
    return {
      x: vr.x + mx * vr.width,
      y: vr.y + my * vr.height
    };
  }

  // Convert canvas screen pixels to normalized mask coord [0..1]
  screenToMask(sx, sy) {
    const vr = this.viewRect;
    return {
      x: (sx - vr.x) / Math.max(1, vr.width),
      y: (sy - vr.y) / Math.max(1, vr.height)
    };
  }

  setupListeners() {
    this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
    window.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    window.addEventListener('mouseup', () => this.handleMouseUp());
  }

  getHitHandle(screenX, screenY) {
    if (!this.currentMask.enabled || !this.visible) return null;

    const m = this.currentMask;
    const center = this.maskToScreen(m.x, m.y);
    const vr = this.viewRect;
    const scaleX = vr.width;
    const scaleY = vr.height;

    const hitRadius = 14;

    // 1. Center Translate handle
    const dc = Math.hypot(screenX - center.x, screenY - center.y);
    if (dc <= hitRadius) return 'center';

    // Rotation transform helper
    const cosA = Math.cos(m.rotation);
    const sinA = Math.sin(m.rotation);

    const getRotatedPt = (localX, localY) => {
      const rx = localX * cosA - localY * sinA;
      const ry = localX * sinA + localY * cosA;
      return { x: center.x + rx * scaleX, y: center.y + ry * scaleY };
    };

    // 2. Rotation handle (at top + 40px)
    const rotHandlePt = getRotatedPt(0, -m.ry - 0.08);
    if (Math.hypot(screenX - rotHandlePt.x, screenY - rotHandlePt.y) <= hitRadius) {
      return 'rotate';
    }

    // 3. Sizing handles (Top, Bottom, Left, Right)
    const topPt = getRotatedPt(0, -m.ry);
    if (Math.hypot(screenX - topPt.x, screenY - topPt.y) <= hitRadius) return 'top';

    const btmPt = getRotatedPt(0, m.ry);
    if (Math.hypot(screenX - btmPt.x, screenY - btmPt.y) <= hitRadius) return 'bottom';

    const leftPt = getRotatedPt(-m.rx, 0);
    if (Math.hypot(screenX - leftPt.x, screenY - leftPt.y) <= hitRadius) return 'left';

    const rightPt = getRotatedPt(m.rx, 0);
    if (Math.hypot(screenX - rightPt.x, screenY - rightPt.y) <= hitRadius) return 'right';

    // 4. Feather handle (Outer Ring)
    const featherPt = getRotatedPt(m.rx * (1.0 + m.feather), 0);
    if (Math.hypot(screenX - featherPt.x, screenY - featherPt.y) <= hitRadius) return 'feather';

    return null;
  }

  handleMouseDown(e) {
    if (!this.currentMask.enabled || !this.visible) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const hit = this.getHitHandle(sx, sy);
    if (hit) {
      e.stopPropagation();
      this.activeHandle = hit;
      this.dragStart = { x: sx, y: sy };
      this.initialMask = { ...this.currentMask };
    }
  }

  handleMouseMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (!this.activeHandle) {
      if (this.currentMask.enabled && this.visible) {
        const hit = this.getHitHandle(sx, sy);
        if (hit === 'center') this.canvas.style.cursor = 'move';
        else if (hit === 'rotate') this.canvas.style.cursor = 'crosshair';
        else if (hit === 'left' || hit === 'right') this.canvas.style.cursor = 'ew-resize';
        else if (hit === 'top' || hit === 'bottom') this.canvas.style.cursor = 'ns-resize';
        else if (hit === 'feather') this.canvas.style.cursor = 'grab';
        else this.canvas.style.cursor = 'default';
      }
      return;
    }

    const vr = this.viewRect;
    const deltaX = (sx - this.dragStart.x) / Math.max(1, vr.width);
    const deltaY = (sy - this.dragStart.y) / Math.max(1, vr.height);
    const im = this.initialMask;

    if (this.activeHandle === 'center') {
      this.currentMask.x = Math.max(0, Math.min(1, im.x + deltaX));
      this.currentMask.y = Math.max(0, Math.min(1, im.y + deltaY));
    } else if (this.activeHandle === 'right') {
      const cosA = Math.cos(im.rotation);
      const sinA = Math.sin(im.rotation);
      const proj = deltaX * cosA + deltaY * sinA;
      this.currentMask.rx = Math.max(0.02, Math.min(0.8, im.rx + proj));
    } else if (this.activeHandle === 'left') {
      const cosA = Math.cos(im.rotation);
      const sinA = Math.sin(im.rotation);
      const proj = deltaX * cosA + deltaY * sinA;
      this.currentMask.rx = Math.max(0.02, Math.min(0.8, im.rx - proj));
    } else if (this.activeHandle === 'top') {
      const cosA = Math.cos(im.rotation);
      const sinA = Math.sin(im.rotation);
      const proj = -deltaX * sinA + deltaY * cosA;
      this.currentMask.ry = Math.max(0.02, Math.min(0.8, im.ry - proj));
    } else if (this.activeHandle === 'bottom') {
      const cosA = Math.cos(im.rotation);
      const sinA = Math.sin(im.rotation);
      const proj = -deltaX * sinA + deltaY * cosA;
      this.currentMask.ry = Math.max(0.02, Math.min(0.8, im.ry + proj));
    } else if (this.activeHandle === 'rotate') {
      const center = this.maskToScreen(im.x, im.y);
      const angle = Math.atan2(sy - center.y, sx - center.x) + Math.PI / 2;
      this.currentMask.rotation = angle;
    } else if (this.activeHandle === 'feather') {
      const cosA = Math.cos(im.rotation);
      const sinA = Math.sin(im.rotation);
      const proj = deltaX * cosA + deltaY * sinA;
      const newOuterRx = im.rx * (1.0 + im.feather) + proj;
      this.currentMask.feather = Math.max(0.01, Math.min(1.0, (newOuterRx - this.currentMask.rx) / this.currentMask.rx));
    }

    this.onMaskChange(this.currentMask);
  }

  handleMouseUp() {
    if (this.activeHandle) {
      this.activeHandle = null;
      this.initialMask = null;
      this.canvas.style.cursor = 'default';
    }
  }

  // Draw On-Screen Resolve Gizmo over the canvas
  renderGizmo(ctx) {
    if (!this.currentMask.enabled || !this.visible) return;

    const m = this.currentMask;
    const vr = this.viewRect;
    const center = this.maskToScreen(m.x, m.y);
    const radiusX = m.rx * vr.width;
    const radiusY = m.ry * vr.height;

    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(m.rotation);

    // 1. Outer Softness Feather Ring (Dashed)
    const featherRx = radiusX * (1.0 + m.feather);
    const featherRy = radiusY * (1.0 + m.feather);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);

    if (m.type === 1 || m.type === 3) {
      // Ellipse / Vignette
      ctx.beginPath();
      ctx.ellipse(0, 0, featherRx, featherRy, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Rectangle
      ctx.strokeRect(-featherRx, -featherRy, featherRx * 2, featherRy * 2);
    }
    ctx.setLineDash([]);

    // 2. Inner Solid Mask Shape
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.0;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 6;

    if (m.type === 1 || m.type === 3) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radiusX, radiusY, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeRect(-radiusX, -radiusY, radiusX * 2, radiusY * 2);
    }

    // 3. Rotation Stem Line
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -radiusY);
    ctx.lineTo(0, -radiusY - 35);
    ctx.stroke();

    // 4. Rotation Top Handle
    ctx.beginPath();
    ctx.arc(0, -radiusY - 35, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 5. Sizing Handles (Top, Bottom, Left, Right)
    const drawHandle = (x, y) => {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    drawHandle(0, -radiusY); // Top
    drawHandle(0, radiusY);  // Bottom
    drawHandle(-radiusX, 0); // Left
    drawHandle(radiusX, 0);  // Right

    // 6. Feather Handle on outer ring
    drawHandle(featherRx, 0);

    // 7. Center Anchor Crosshair
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-10, 0); ctx.lineTo(10, 0);
    ctx.moveTo(0, -10); ctx.lineTo(0, 10);
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.restore();
  }
}
