/**
 * EasyColor - UI Modal Manager
 * Handles Reference Palette Scanner, 3D LUT Exporter, Shortcuts, and Plugin Info dialogs.
 */

export class ModalManager {
  constructor(options = {}) {
    this.onExportLUT = options.onExportLUT || (() => {});
    this.onApplyAutoMatch = options.onApplyAutoMatch || (() => {});
    this.modalOverlay = document.getElementById('modal-overlay');
  }

  showModal(modalId) {
    if (!this.modalOverlay) return;
    this.modalOverlay.style.display = 'flex';
    document.querySelectorAll('.modal-dialog').forEach(m => m.style.display = 'none');
    const target = document.getElementById(modalId);
    if (target) {
      target.style.display = 'block';
    }
  }

  hideModal() {
    if (this.modalOverlay) {
      this.modalOverlay.style.display = 'none';
      document.querySelectorAll('.modal-dialog').forEach(m => m.style.display = 'none');
    }
  }

  // Populate Palette Scanner Modal
  updatePaletteModal(palette, stats, previewImgSrc) {
    const previewEl = document.getElementById('palette-ref-preview');
    const swatchesEl = document.getElementById('palette-swatches-grid');
    if (previewEl && previewImgSrc) {
      previewEl.src = previewImgSrc;
    }

    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      for (const color of palette) {
        const swatch = document.createElement('div');
        swatch.className = 'palette-swatch-card';
        swatch.innerHTML = `
          <div class="swatch-color" style="background-color: ${color.hex}"></div>
          <div class="swatch-info">
            <span class="swatch-hex">${color.hex.toUpperCase()}</span>
            <span class="swatch-pct">${color.percentage}%</span>
          </div>
        `;
        swatchesEl.appendChild(swatch);
      }
    }
  }
}
