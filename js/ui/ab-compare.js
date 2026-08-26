/**
 * EasyColor - A/B Comparison & Wipe Splitter
 */

export class ABCompare {
  constructor(container, onCompareChange) {
    this.container = container;
    this.onCompareChange = onCompareChange || (() => {});

    this.mode = 'off'; // 'off' | 'wipe' | 'bypass'
    this.splitPos = 0.5; // 0..1 (video UV space)
    this.isDragging = false;
    this.viewportRect = { x: 0, y: 0, width: 800, height: 450 };

    this.wipeBar = document.createElement('div');
    this.wipeBar.className = 'ab-wipe-bar';
    this.wipeBar.style.display = 'none';
    this.wipeBar.innerHTML = `
      <div class="wipe-handle">
        <div class="wipe-tag left">BEFORE</div>
        <div class="wipe-line"></div>
        <div class="wipe-tag right">AFTER</div>
      </div>
    `;

    this.container.appendChild(this.wipeBar);
    this.setupListeners();
  }

  setViewportRect(rect) {
    if (rect) {
      this.viewportRect = rect;
      if (this.mode === 'wipe') {
        this.updateWipePosition();
      }
    }
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'wipe') {
      this.wipeBar.style.display = 'block';
      this.updateWipePosition();
    } else {
      this.wipeBar.style.display = 'none';
    }
    this.onCompareChange({ mode: this.mode, splitPos: this.splitPos });
  }

  updateWipePosition() {
    const vr = this.viewportRect;
    const pxX = vr.x + this.splitPos * vr.width;
    this.wipeBar.style.left = `${pxX}px`;
    this.wipeBar.style.top = `${vr.y}px`;
    this.wipeBar.style.height = `${vr.height}px`;
  }

  setupListeners() {
    this.wipeBar.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.isDragging = true;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return;
      const rect = this.container.getBoundingClientRect();
      const vr = this.viewportRect;
      const mouseX = e.clientX - rect.left;
      this.splitPos = Math.max(0.01, Math.min(0.99, (mouseX - vr.x) / vr.width));
      this.updateWipePosition();
      this.onCompareChange({ mode: this.mode, splitPos: this.splitPos });
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
  }
}
