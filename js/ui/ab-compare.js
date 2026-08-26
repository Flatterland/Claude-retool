/**
 * EasyColor - A/B Comparison & Wipe Splitter
 */

export class ABCompare {
  constructor(container, onCompareChange) {
    this.container = container;
    this.onCompareChange = onCompareChange || (() => {});

    this.mode = 'off'; // 'off' | 'wipe' | 'side-by-side' | 'bypass'
    this.splitPos = 0.5; // 0..1
    this.isDragging = false;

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
    this.wipeBar.style.left = `${this.splitPos * 100}%`;
  }

  setupListeners() {
    this.wipeBar.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this.isDragging = true;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return;
      const rect = this.container.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      this.splitPos = x / rect.width;
      this.updateWipePosition();
      this.onCompareChange({ mode: this.mode, splitPos: this.splitPos });
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
  }
}
