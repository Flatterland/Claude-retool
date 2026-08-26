/**
 * EasyColor - Modal Dialogs Manager
 */

export class ModalManager {
  constructor(options = {}) {
    this.overlay = document.getElementById('modal-overlay');
    this.onExportLUT = options.onExportLUT || (() => {});
    this.onApplyAutoMatch = options.onApplyAutoMatch || (() => {});

    this.overlay?.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.hideModal();
      }
    });
  }

  showModal(modalId) {
    if (!this.overlay) return;
    this.overlay.classList.add('active');
    document.querySelectorAll('.modal-dialog').forEach(m => m.classList.remove('active'));
    const target = document.getElementById(modalId);
    if (target) target.classList.add('active');
  }

  hideModal() {
    if (!this.overlay) return;
    this.overlay.classList.remove('active');
    document.querySelectorAll('.modal-dialog').forEach(m => m.classList.remove('active'));
  }

  updatePaletteModal(palette, stats) {
    const grid = document.getElementById('palette-swatches-grid');
    if (!grid) return;
    grid.innerHTML = '';

    palette.forEach((swatch) => {
      const card = document.createElement('div');
      card.className = 'palette-swatch-card';

      const colorBox = document.createElement('div');
      colorBox.className = 'palette-swatch-color';
      colorBox.style.backgroundColor = swatch.hex;

      const label = document.createElement('span');
      label.className = 'palette-swatch-label';
      label.textContent = swatch.hex.toUpperCase();

      const pct = document.createElement('span');
      pct.className = 'palette-swatch-pct';
      pct.textContent = `${Math.round(swatch.weight * 100)}%`;

      card.appendChild(colorBox);
      card.appendChild(label);
      card.appendChild(pct);
      grid.appendChild(card);
    });
  }
}
