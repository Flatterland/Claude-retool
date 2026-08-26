/**
 * EasyColor - Interactive RGB & Master Spline Curves Editor
 * Multi-channel curve editor with draggable control points and smooth monotonic cubic interpolation.
 */

export class CurvesEditor {
  constructor(canvas, onCurveChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onCurveChange = onCurveChange || (() => {});

    this.activeChannel = 'master'; // 'master' | 'red' | 'green' | 'blue'
    this.points = {
      master: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      red: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      green: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      blue: [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    };

    this.draggedPoint = null;
    this.hoverPoint = null;

    this.setupListeners();
    this.render();
  }

  setChannel(channel) {
    this.activeChannel = channel;
    this.render();
  }

  resetCurves() {
    this.points = {
      master: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      red: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      green: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      blue: [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    };
    this.render();
    this.emitChange();
  }

  getChannelColor(channel) {
    switch (channel) {
      case 'red': return '#ef4444';
      case 'green': return '#22c55e';
      case 'blue': return '#3b82f6';
      default: return '#f8fafc';
    }
  }

  setupListeners() {
    this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
    window.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    window.addEventListener('mouseup', () => this.handleMouseUp());
    this.canvas.addEventListener('dblclick', (e) => this.handleDoubleClick(e));
  }

  getCanvasCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1.0 - (e.clientY - rect.top) / rect.height));
    return { x, y };
  }

  handleMouseDown(e) {
    const { x, y } = this.getCanvasCoords(e);
    const channelPoints = this.points[this.activeChannel];

    // Check if clicked an existing point (radius ~ 0.06)
    let found = null;
    for (let i = 0; i < channelPoints.length; i++) {
      const p = channelPoints[i];
      const dx = p.x - x;
      const dy = p.y - y;
      if (Math.sqrt(dx * dx + dy * dy) < 0.06) {
        found = { point: p, index: i };
        break;
      }
    }

    if (found) {
      this.draggedPoint = found;
    } else {
      // Add new point
      const newPt = { x, y };
      channelPoints.push(newPt);
      channelPoints.sort((a, b) => a.x - b.x);
      this.draggedPoint = { point: newPt, index: channelPoints.indexOf(newPt) };
      this.render();
      this.emitChange();
    }
  }

  handleMouseMove(e) {
    if (!this.draggedPoint) return;
    const { x, y } = this.getCanvasCoords(e);
    const pt = this.draggedPoint.point;
    const idx = this.draggedPoint.index;
    const pts = this.points[this.activeChannel];

    // Constrain endpoints
    if (idx === 0) {
      pt.x = 0;
      pt.y = y;
    } else if (idx === pts.length - 1) {
      pt.x = 1;
      pt.y = y;
    } else {
      const minX = (pts[idx - 1]?.x || 0) + 0.02;
      const maxX = (pts[idx + 1]?.x || 1) - 0.02;
      pt.x = Math.max(minX, Math.min(maxX, x));
      pt.y = y;
    }

    this.render();
    this.emitChange();
  }

  handleMouseUp() {
    this.draggedPoint = null;
  }

  handleDoubleClick(e) {
    // Remove point if double-clicked
    const { x, y } = this.getCanvasCoords(e);
    const pts = this.points[this.activeChannel];
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
      const dx = p.x - x;
      const dy = p.y - y;
      if (Math.sqrt(dx * dx + dy * dy) < 0.06) {
        pts.splice(i, 1);
        this.render();
        this.emitChange();
        break;
      }
    }
  }

  // Monotone cubic spline interpolation
  getSplineFunction(channel) {
    const pts = this.points[channel];
    return (t) => {
      if (t <= pts[0].x) return pts[0].y;
      if (t >= pts[pts.length - 1].x) return pts[pts.length - 1].y;

      // Find segment
      let i = 0;
      while (i < pts.length - 1 && pts[i + 1].x < t) i++;

      const p0 = pts[i];
      const p1 = pts[i + 1];
      const segT = (t - p0.x) / (p1.x - p0.x);

      // Smoothstep Hermite
      const smooth = segT * segT * (3 - 2 * segT);
      return p0.y + (p1.y - p0.y) * smooth;
    };
  }

  emitChange() {
    const masterSpline = this.getSplineFunction('master');
    const redSpline = this.getSplineFunction('red');
    const greenSpline = this.getSplineFunction('green');
    const blueSpline = this.getSplineFunction('blue');

    this.onCurveChange({
      master: masterSpline,
      red: redSpline,
      green: greenSpline,
      blue: blueSpline
    });
  }

  render() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, w, h);

    // Grid lines (4x4)
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = (i / 4) * w;
      const y = (i / 4) * h;
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x, h);
      ctx.moveTo(0, y); ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Diagonal reference
    ctx.strokeStyle = '#1e293b';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw all channels in background
    const channels = ['red', 'green', 'blue', 'master'];
    for (const ch of channels) {
      if (ch === this.activeChannel) continue;
      this.drawChannelCurve(ctx, ch, 1.0, 0.35);
    }

    // Draw active channel curve
    this.drawChannelCurve(ctx, this.activeChannel, 2.5, 1.0);

    // Draw control points for active channel
    const activePts = this.points[this.activeChannel];
    for (const p of activePts) {
      const px = p.x * w;
      const py = (1.0 - p.y) * h;

      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      ctx.strokeStyle = this.getChannelColor(this.activeChannel);
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  drawChannelCurve(ctx, channel, lineWidth, alpha) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const spline = this.getSplineFunction(channel);
    const color = this.getChannelColor(channel);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();

    for (let x = 0; x <= w; x += 2) {
      const t = x / w;
      const yVal = spline(t);
      const py = (1.0 - Math.max(0, Math.min(1, yVal))) * h;
      if (x === 0) {
        ctx.moveTo(x, py);
      } else {
        ctx.lineTo(x, py);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}
