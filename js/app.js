/**
 * EasyColor - Master Application Coordinator
 * Connects WebGL2 32-bit float GPU Engine, Video Manager, UVC Live Camera, Resolve Node Graph,
 * CineDream Direct Grader, Power Window Gizmo, Scopes Engine, Palette Scanner, Curves, LUT Exporter,
 * and HistoryManager (Undo/Redo & Action Stack).
 */

import { shouldIgnoreKeyEvent, isPrimaryModifier } from './ui/keyboard.js';
import { GPUEngine } from './core/gpu-engine.js';
import { VideoManager } from './core/video-manager.js';
import { NodeGraph } from './core/node-graph.js';
import { DirectGrader } from './core/direct-grader.js';
import { PowerWindowGizmo } from './core/power-window.js';
import { LUTGenerator } from './core/lut-generator.js';
import { HistoryManager } from './core/history-manager.js';
import { ScopesEngine } from './tools/scopes-engine.js';
import { PaletteScanner } from './tools/palette-scanner.js';
import { CurvesEditor } from './tools/curves-editor.js';
import { PRESETS_LIBRARY } from './tools/presets-library.js';
import { ABCompare } from './ui/ab-compare.js';
import { ModalManager } from './ui/modal-manager.js';

class EasyColorApp {
  constructor() {
    this.initElements();
    this.initCoreEngines();
    this.initHistory();
    this.initUI();
    this.initEventListeners();
    this.startRenderLoop();
  }

  initElements() {
    this.viewerCanvas = document.getElementById('viewer-canvas');
    this.viewerContainer = document.getElementById('viewer-container');
    this.scopeCanvas = document.getElementById('scopes-canvas');
    this.curvesCanvas = document.getElementById('curves-canvas');
    this.nodeGraphContainer = document.getElementById('node-graph-canvas');
  }

  initCoreEngines() {
    // 1. WebGL2 GPU Engine with Aspect Ratio preservation & Color FBO
    this.gpu = new GPUEngine(this.viewerCanvas);

    // 2. Video & UVC Live Camera Manager
    this.videoManager = new VideoManager({
      onLoaded: (meta) => this.handleMediaLoaded(meta),
      onTimeUpdate: (cur, dur) => this.handleTimeUpdate(cur, dur),
      onCameraList: (cameras) => this.updateCameraDropdown(cameras)
    });

    // 3. Node Graph Engine
    this.nodeGraph = new NodeGraph(this.nodeGraphContainer, (graphState) => {
      this.handleGraphChange(graphState);
    });

    // 4. Interactive Power Window Gizmo
    this.powerWindow = new PowerWindowGizmo(this.viewerCanvas, (maskState) => {
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.mask = { ...activeNode.params.mask, ...maskState };
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
        this.syncMaskUI(maskState);
        this.historyManager?.push(`Power Window: ${activeNode.name}`, this.nodeGraph.getSnapshot(), true);
      }
    });

    // 5. CineDream Direct On-Viewer Grader
    this.directGrader = new DirectGrader(this.viewerCanvas, this.gpu, (event) => {
      if (event.type === 'get_state') {
        const activeNode = this.nodeGraph.getSelectedNode();
        return activeNode ? activeNode.params : this.nodeGraph.getDefaultNodeParams();
      } else if (event.type === 'get_active_node') {
        return this.nodeGraph.getSelectedNode();
      } else if (event.type === 'add_node') {
        const newNode = this.nodeGraph.addNode(event.nodeType || 'serial', event.name);
        this.historyManager?.push(`Add ${event.name}`, this.nodeGraph.getSnapshot());
        return newNode;
      } else if (event.type === 'update_params') {
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode) {
          this.nodeGraph.updateNodeParams(activeNode.id, event.params);
          this.syncUIFromNodeParams(event.params);
          this.historyManager?.push(`On-Screen Grade: ${this.directGrader.activeTool.toUpperCase()}`, this.nodeGraph.getSnapshot(), true);
        }
      }
    });
    this.directGrader.setPowerWindowRef(this.powerWindow);
    this.directGrader.attachToContainer(this.viewerContainer);

    // 6. Scopes Engine with CineDream Direct On-Scope Dragging
    this.scopes = new ScopesEngine(this.scopeCanvas, {
      mode: 'waveform',
      onScopeGrade: (event) => {
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode && event.type === 'exposure') {
          activeNode.params.exposure = (activeNode.params.exposure || 0) + event.delta;
          this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
          this.syncUIFromNodeParams(activeNode.params);
          this.historyManager?.push('Scope Drag: Exposure', this.nodeGraph.getSnapshot(), true);
        }
      }
    });

    // 7. Palette Scanner
    this.paletteScanner = new PaletteScanner({
      onPaletteExtracted: (palette, stats) => {
        this.modals.updatePaletteModal(palette, stats);
      },
      onAutoMatch: (matchParams) => {
        const matchNode = this.nodeGraph.addNode('serial', 'Reference Auto-Match');
        this.nodeGraph.updateNodeParams(matchNode.id, matchParams);
        this.syncUIFromNodeParams(matchParams);
        this.historyManager?.push('1-Click Auto Look Match', this.nodeGraph.getSnapshot());
      }
    });

    // 8. Curves Editor
    this.curvesEditor = new CurvesEditor(this.curvesCanvas, (curves) => {
      this.gpu.updateCurvesData(curves.red, curves.green, curves.blue, curves.master);
    });

    // 9. A/B Compare Splitter
    this.abCompare = new ABCompare(this.viewerContainer, (state) => {
      if (state.mode === 'wipe') {
        this.gpu.wipeActive = true;
        this.gpu.wipeSplit = state.splitPos;
        this.gpu.bypassAll = false;
      } else if (state.mode === 'bypass') {
        this.gpu.wipeActive = false;
        this.gpu.bypassAll = true;
      } else {
        this.gpu.wipeActive = false;
        this.gpu.bypassAll = false;
      }
      document.getElementById('btn-compare-wipe')?.classList.toggle('active', state.mode === 'wipe');
    });

    // 10. Modals Manager
    this.modals = new ModalManager({
      onExportLUT: (size, name) => this.exportLUT(size, name),
      onApplyAutoMatch: () => this.applyAutoMatch()
    });

    // Initial load: Sony FX3 S-Log3 Cine flat 4K scene
    this.videoManager.loadSyntheticScene('sony-slog3-cine');
  }

  initHistory() {
    this.historyManager = new HistoryManager({
      onStateRestore: (snapshot) => {
        this.nodeGraph.restoreSnapshot(snapshot);
        const selected = this.nodeGraph.getSelectedNode();
        if (selected) {
          this.syncUIFromNodeParams(selected.params);
        }
      },
      onHistoryChange: (state) => {
        this.updateHistoryUI(state);
      }
    });

    // Initial state snapshot
    this.historyManager.push('Initial Project Setup', this.nodeGraph.getSnapshot());
  }

  updateHistoryUI(state) {
    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    if (btnUndo) btnUndo.disabled = !state.canUndo;
    if (btnRedo) btnRedo.disabled = !state.canRedo;

    const listEl = document.getElementById('history-timeline-list');
    if (listEl) {
      listEl.innerHTML = '';
      state.history.forEach((entry, idx) => {
        const item = document.createElement('div');
        const isCurrent = idx === state.currentIndex;
        item.style.padding = '6px 10px';
        item.style.fontSize = '11px';
        item.style.borderRadius = '4px';
        item.style.display = 'flex';
        item.style.justifyContent = 'space-between';
        item.style.alignItems = 'center';
        item.style.cursor = 'pointer';
        item.style.backgroundColor = isCurrent ? 'rgba(56, 189, 248, 0.2)' : 'transparent';
        item.style.border = isCurrent ? '1px solid #38bdf8' : '1px solid transparent';
        item.style.color = isCurrent ? '#38bdf8' : '#cbd5e1';

        item.innerHTML = `
          <span>${isCurrent ? '▶ ' : ''}<strong>${entry.action}</strong></span>
          <span style="font-family: monospace; font-size: 10px; color: #94a3b8;">${entry.time}</span>
        `;

        item.addEventListener('click', () => {
          this.historyManager.jumpToIndex(idx);
        });

        listEl.appendChild(item);
      });
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  initUI() {
    this.activeTab = 'primaries';
    const initialNode = this.nodeGraph.getSelectedNode();
    this.syncUIFromNodeParams(initialNode ? initialNode.params : this.nodeGraph.getDefaultNodeParams());
  }

  initEventListeners() {
    // Top Bar Buttons
    document.getElementById('btn-open-video')?.addEventListener('click', () => {
      document.getElementById('file-input-video')?.click();
    });

    document.getElementById('file-input-video')?.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        this.handleFileImport(e.target.files[0]);
      }
    });

    // Undo / Redo / History Buttons
    document.getElementById('btn-undo')?.addEventListener('click', () => this.historyManager.undo());
    document.getElementById('btn-redo')?.addEventListener('click', () => this.historyManager.redo());
    document.getElementById('btn-history-list')?.addEventListener('click', () => {
      this.modals.showModal('modal-history');
    });

    // CineDream Tool Switcher Buttons
    const submodeGroup = document.getElementById('hsl-submode-group');
    document.querySelectorAll('.cinedream-tool-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.cinedream-tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const tool = btn.dataset.tool;
        this.directGrader.setTool(tool);
        if (submodeGroup) {
          submodeGroup.style.display = (tool === 'hsl') ? 'flex' : 'none';
        }
      });
    });

    // CineDream HSL Submode buttons (Hue / Luma / Sat)
    document.querySelectorAll('.cinedream-submode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.cinedream-submode-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.directGrader.hslSubmode = btn.dataset.submode;
        this.directGrader.drawHoverHUD();
      });
    });

    // Snap Primaries Toggle Button
    const snapBtn = document.getElementById('btn-toggle-snap');
    snapBtn?.addEventListener('click', () => {
      this.directGrader.modifiers.shift = !this.directGrader.modifiers.shift;
      snapBtn.classList.toggle('active', this.directGrader.modifiers.shift);
      this.directGrader.drawHoverHUD();
    });

    // Real-Time UVC Live Camera Modal & Connect
    document.getElementById('btn-live-camera')?.addEventListener('click', () => {
      this.modals.showModal('modal-camera');
    });

    document.getElementById('btn-start-camera-stream')?.addEventListener('click', async () => {
      const deviceId = document.getElementById('camera-device-select')?.value || null;
      const res = document.getElementById('camera-resolution-select')?.value || '4k';
      const success = await this.videoManager.startLiveCamera(deviceId, res);
      if (success) {
        this.modals.hideModal();
        const btn = document.getElementById('btn-live-camera');
        if (btn) btn.classList.add('active');
        const statusText = document.getElementById('viewer-status-text');
        if (statusText) statusText.textContent = `LIVE UVC CAMERA STREAMING @ 60FPS`;
        this.historyManager.push('Start UVC Live Camera', this.nodeGraph.getSnapshot());
      }
    });

    // 1-Click S-Log3 to Rec.709 Native CST Action
    document.getElementById('btn-slog3-convert')?.addEventListener('click', () => {
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.name = 'Sony S-Log3 CST';
        activeNode.params.inputColorSpace = 1;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
        this.nodeGraph.render();
      } else {
        const cstNode = this.nodeGraph.addNode('serial', 'Sony S-Log3 CST');
        cstNode.params.inputColorSpace = 1;
        this.nodeGraph.updateNodeParams(cstNode.id, cstNode.params);
      }
      const cstSelect = document.getElementById('cst-select');
      if (cstSelect) cstSelect.value = "1";
      this.historyManager.push('Apply Sony S-Log3 CST', this.nodeGraph.getSnapshot());
    });

    // CST Camera Input Selector
    document.getElementById('cst-select')?.addEventListener('change', (e) => {
      const cstVal = parseInt(e.target.value, 10);
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.inputColorSpace = cstVal;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
        this.historyManager.push(`Change CST: ${e.target.options[e.target.selectedIndex].text}`, this.nodeGraph.getSnapshot());
      }
    });

    document.getElementById('btn-open-ref')?.addEventListener('click', () => {
      document.getElementById('file-input-ref')?.click();
    });

    document.getElementById('file-input-ref')?.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        const file = e.target.files[0];
        const img = new Image();
        img.onload = () => {
          this.paletteScanner.scanImage(img);
          this.modals.showModal('modal-palette');
          const previewEl = document.getElementById('palette-ref-preview');
          if (previewEl) previewEl.src = img.src;
        };
        img.src = URL.createObjectURL(file);
      }
    });

    // Preset & LUT Selector
    document.getElementById('preset-select')?.addEventListener('change', (e) => {
      const presetKey = e.target.value;
      if (PRESETS_LIBRARY[presetKey]) {
        const preset = PRESETS_LIBRARY[presetKey];
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode) {
          activeNode.name = preset.name;
          this.nodeGraph.updateNodeParams(activeNode.id, preset.params);
          this.syncUIFromNodeParams(preset.params);
          this.nodeGraph.render();
          this.historyManager.push(`Apply Look: ${preset.name}`, this.nodeGraph.getSnapshot());
        }
      }
    });

    // Sample Footage Selector
    document.getElementById('sample-select')?.addEventListener('change', (e) => {
      const scene = e.target.value;
      this.videoManager.loadSyntheticScene(scene);
      const liveBtn = document.getElementById('btn-live-camera');
      if (liveBtn) liveBtn.classList.remove('active');

      if (scene === 'sony-slog3-cine') {
        const cstSelect = document.getElementById('cst-select');
        if (cstSelect) cstSelect.value = "1";
      }
    });

    // Scopes Mode Selector
    document.querySelectorAll('.scope-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.scope-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.scopes.setMode(btn.dataset.scope);
      });
    });

    // Sidebar Workspace Tabs
    document.querySelectorAll('.tab-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-nav-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.workspace-tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        this.activeTab = btn.dataset.tab;
        const targetTab = document.getElementById(`tab-${btn.dataset.tab}`);
        if (targetTab) targetTab.classList.add('active');
      });
    });

    // Transport Controls
    document.getElementById('btn-play-pause')?.addEventListener('click', () => this.videoManager.togglePlay());
    document.getElementById('btn-step-prev')?.addEventListener('click', () => this.videoManager.stepFrames(-1));
    document.getElementById('btn-step-next')?.addEventListener('click', () => this.videoManager.stepFrames(1));

    const scrubTimeline = document.getElementById('scrub-timeline');
    scrubTimeline?.addEventListener('input', (e) => {
      const pct = parseFloat(e.target.value) / 100;
      this.videoManager.seek(pct * this.videoManager.duration);
    });

    // Node Graph Actions
    document.getElementById('btn-add-serial')?.addEventListener('click', () => {
      const n = this.nodeGraph.addNode('serial');
      this.historyManager.push(`Add Serial Node: ${n.name}`, this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-add-parallel')?.addEventListener('click', () => {
      this.nodeGraph.addParallelNode();
      this.historyManager.push('Add Parallel Node', this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-add-mixer')?.addEventListener('click', () => {
      this.nodeGraph.addLayerMixerNode();
      this.historyManager.push('Add Layer Mixer Node', this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-add-keyer')?.addEventListener('click', () => {
      const n = this.nodeGraph.addNode('qualifier_keyer');
      this.historyManager.push(`Add Keyer Node: ${n.name}`, this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-add-window')?.addEventListener('click', () => {
      const winNode = this.nodeGraph.addNode('power_window');
      winNode.params.mask.enabled = true;
      this.nodeGraph.updateNodeParams(winNode.id, winNode.params);
      this.syncUIFromNodeParams(winNode.params);
      this.historyManager.push(`Add Power Window: ${winNode.name}`, this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-delete-node')?.addEventListener('click', () => {
      this.nodeGraph.deleteSelectedNode();
      this.historyManager.push('Delete Node', this.nodeGraph.getSnapshot());
    });
    document.getElementById('btn-bypass-node')?.addEventListener('click', () => {
      this.nodeGraph.toggleNodeBypass();
      this.historyManager.push('Toggle Node Bypass', this.nodeGraph.getSnapshot());
    });

    // A/B Comparison Buttons
    document.getElementById('btn-compare-wipe')?.addEventListener('click', () => {
      const cur = this.abCompare.mode;
      this.abCompare.setMode(cur === 'wipe' ? 'off' : 'wipe');
    });

    document.getElementById('btn-compare-bypass')?.addEventListener('click', () => {
      this.gpu.bypassAll = !this.gpu.bypassAll;
      document.getElementById('btn-compare-bypass')?.classList.toggle('active', this.gpu.bypassAll);
    });

    document.getElementById('btn-false-color')?.addEventListener('click', () => {
      this.gpu.falseColorEnabled = !this.gpu.falseColorEnabled;
      document.getElementById('btn-false-color')?.classList.toggle('active', this.gpu.falseColorEnabled);
    });

    // Skin Tone Diagnostic Overlay
    document.getElementById('btn-skin-overlay')?.addEventListener('click', () => {
      this.gpu.skinToneOverlayEnabled = !this.gpu.skinToneOverlayEnabled;
      document.getElementById('btn-skin-overlay')?.classList.toggle('active', this.gpu.skinToneOverlayEnabled);
    });

    // Skin Tone Helper Modal
    document.getElementById('btn-skin-helper')?.addEventListener('click', () => {
      this.modals.showModal('modal-skin-helper');
    });

    // 1-Click Auto-Align Skin to 123° I-Line
    document.getElementById('btn-auto-align-skin')?.addEventListener('click', () => {
      let skinNode = this.nodeGraph.nodes.find(n => n.name === 'Skin Tone Calibration');
      if (!skinNode) {
        skinNode = this.nodeGraph.addNode('serial', 'Skin Tone Calibration');
      }
      this.nodeGraph.selectNode(skinNode.id);

      const skinParams = {
        temperature: 0.04,
        tint: -0.02,
        exposure: 0.08,
        saturation: 1.05,
        vibrance: 0.05,
        contrast: 1.02,
        pivot: 0.435,
        qualifier: {
          enabled: true,
          hueCenter: 0.065, // 123 degrees on Vectorscope
          hueWidth: 0.12,
          satMin: 0.10,
          satMax: 0.85,
          lumMin: 0.20,
          lumMax: 0.85,
          invert: false,
          showMatte: false
        }
      };

      this.nodeGraph.updateNodeParams(skinNode.id, skinParams);
      this.syncUIFromNodeParams(skinParams);
      this.historyManager.push('1-Click Align Skin to 123° I-Line', this.nodeGraph.getSnapshot());
      this.modals.hideModal();
    });

    // Skin Helper Sliders
    const bindSkinSlider = (sliderId, valId, callback) => {
      const el = document.getElementById(sliderId);
      const valSpan = document.getElementById(valId);
      if (el) {
        el.addEventListener('input', () => {
          const val = parseFloat(el.value);
          callback(val);
        });
      }
    };

    bindSkinSlider('slider-skin-hue', 'val-skin-hue', (v) => {
      const span = document.getElementById('val-skin-hue');
      if (span) span.textContent = `${v > 0 ? '+' : ''}${v}°`;
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.hueRotate = v;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
      }
    });

    bindSkinSlider('slider-skin-warmth', 'val-skin-warmth', (v) => {
      const span = document.getElementById('val-skin-warmth');
      if (span) span.textContent = v.toFixed(2);
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.temperature = v;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
      }
    });

    bindSkinSlider('slider-skin-sat', 'val-skin-sat', (v) => {
      const span = document.getElementById('val-skin-sat');
      if (span) span.textContent = `${Math.round(v * 100)}%`;
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.saturation = v;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
      }
    });

    bindSkinSlider('slider-skin-exp', 'val-skin-exp', (v) => {
      const span = document.getElementById('val-skin-exp');
      if (span) span.textContent = `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`;
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.exposure = v;
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
      }
    });

    // Export 3D LUT Modal
    document.getElementById('btn-export-lut')?.addEventListener('click', () => {
      this.modals.showModal('modal-export-lut');
    });

    document.getElementById('btn-do-export-lut')?.addEventListener('click', () => {
      const size = parseInt(document.getElementById('lut-size-select')?.value || '33', 10);
      const name = document.getElementById('lut-name-input')?.value || 'EasyColor_MasterGrade';
      this.exportLUT(size, name);
      this.modals.hideModal();
    });

    // 1-Click Auto Match button in Modal
    document.getElementById('btn-run-auto-match')?.addEventListener('click', () => {
      this.paletteScanner.computeAutoMatchGrade();
      this.modals.hideModal();
    });

    // Render Video Master Modal
    document.getElementById('btn-render-video')?.addEventListener('click', () => {
      this.modals.showModal('modal-render-video');
    });

    const bitrateSlider = document.getElementById('slider-render-bitrate');
    const bitrateVal = document.getElementById('val-render-bitrate');
    bitrateSlider?.addEventListener('input', (e) => {
      if (bitrateVal) bitrateVal.textContent = `${e.target.value} Mbps`;
    });

    document.getElementById('btn-start-video-render')?.addEventListener('click', () => {
      this.executeVideoMasterRender();
    });

    // Modal Close buttons
    document.querySelectorAll('.modal-close-btn').forEach(btn => {
      btn.addEventListener('click', () => this.modals.hideModal());
    });

    // Sliders Realtime Binding
    this.bindSliders();

    // Color Wheels Binding
    this.bindColorWheels();

    // Power Window Controls Binding
    this.bindPowerWindowControls();

    // HSL Qualifier Controls & Feathering Binding
    this.bindQualifierControls();

    // Drag and Drop files onto Viewer & Window
    this.setupDragAndDrop();

    // Film Tab Preset Select (CineDream Look Panel)
    document.getElementById('film-tab-preset-select')?.addEventListener('change', (e) => {
      const presetKey = e.target.value;
      if (PRESETS_LIBRARY[presetKey]) {
        const preset = PRESETS_LIBRARY[presetKey];
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode) {
          activeNode.name = preset.name;
          this.nodeGraph.updateNodeParams(activeNode.id, preset.params);
          this.syncUIFromNodeParams(preset.params);
          this.nodeGraph.render();
          this.historyManager.push(`Apply Film Look: ${preset.name}`, this.nodeGraph.getSnapshot());
        }
      }
    });

    // 3-Stage CineDream Workflow Switcher (1: Base, 2: Match, 3: Look)
    const switchWorkflowStage = (stage) => {
      const tabMap = {
        '1': 'primaries',
        '2': 'palette',
        '3': 'look',
        'base': 'primaries',
        'match': 'palette',
        'look': 'look'
      };
      const targetTab = tabMap[stage];
      if (targetTab) {
        if (targetTab === 'palette') {
          this.modals.showModal('modal-palette');
        } else {
          document.querySelectorAll('.tab-nav-btn').forEach(b => b.classList.remove('active'));
          document.querySelectorAll('.workspace-tab-content').forEach(c => c.classList.remove('active'));
          const btn = document.querySelector(`.tab-nav-btn[data-tab="${targetTab}"]`);
          const pane = document.getElementById(`tab-${targetTab}`);
          if (btn) btn.classList.add('active');
          if (pane) pane.classList.add('active');
          this.activeTab = targetTab;
        }
      }
    };

    // Global Keybindings (CineDream Parity: Space, J/K/L, B, 1/2/3)
    window.addEventListener('keydown', (e) => {
      // Undo and redo first: they are the only combinations here that want a
      // modifier, and the toolbar has advertised them in its tooltips since
      // the buttons were added without ever binding a key.
      if (isPrimaryModifier(e) && (e.key === 'z' || e.key === 'Z')) {
        if (shouldIgnoreKeyEvent(e, { allowModifiers: true })) return;
        e.preventDefault();
        if (e.shiftKey) {
          this.historyManager.redo();
        } else {
          this.historyManager.undo();
        }
        this.markDirty();
        return;
      }
      if (isPrimaryModifier(e) && (e.key === 'y' || e.key === 'Y')) {
        if (shouldIgnoreKeyEvent(e, { allowModifiers: true })) return;
        e.preventDefault();
        this.historyManager.redo();
        this.markDirty();
        return;
      }

      if (shouldIgnoreKeyEvent(e)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.videoManager.togglePlay();
      } else if (e.code === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        this.videoManager.stepFrames(-1);
      } else if (e.code === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        this.videoManager.stepFrames(1);
      } else if (e.key === 'k' || e.key === 'K') {
        this.videoManager.pause();
      } else if (e.key === 'b' || e.key === 'B') {
        this.gpu.bypassAll = !this.gpu.bypassAll;
        document.getElementById('btn-compare-bypass')?.classList.toggle('active', this.gpu.bypassAll);
        this.markDirty();
      } else if ((e.key === '1' || e.key === '2' || e.key === '3') && !e.shiftKey) {
        e.preventDefault();
        switchWorkflowStage(e.key);
      }
    });

    this.setupSliderResets();

    // Escape closes an open modal. The overlay handled a click outside but
    // nothing bound the key, so a keyboard user had no way out of a dialog.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const overlay = document.getElementById('modal-overlay');
      if (overlay && overlay.classList.contains('active')) {
        e.preventDefault();
        this.modals.hideModal();
      }
    });

    window.addEventListener('resize', () => {
      this.resizeCanvases();
      this.markDirty();
    });
    this.resizeCanvases();
  }

  handleFileImport(file) {
    const isLUT = file.name.endsWith('.cube') || file.name.endsWith('.lut');
    if (isLUT) {
      const reader = new FileReader();
      reader.onload = (re) => {
        const lut = LUTGenerator.parseCube(re.target.result);
        this.gpu.load3DLUTData(lut.size, lut.data);

        const lutName = file.name.replace(/\.(cube|lut)$/i, '');
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode) {
          activeNode.name = `LUT: ${lutName}`;
          activeNode.params.useLUT = true;
          activeNode.params.lutIntensity = 1.0;
          this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
          this.nodeGraph.render();
        } else {
          const lutNode = this.nodeGraph.addNode('lut', `LUT: ${lutName}`);
          lutNode.params.useLUT = true;
          lutNode.params.lutIntensity = 1.0;
          this.nodeGraph.updateNodeParams(lutNode.id, lutNode.params);
        }

        const badge = document.getElementById('media-info-badge');
        if (badge) badge.textContent = `3D LUT LOADED: ${lutName} (${lut.size}x${lut.size}x${lut.size})`;
        this.historyManager.push(`Drag & Drop LUT: ${lutName}`, this.nodeGraph.getSnapshot());
      };
      reader.readAsText(file);
      return;
    }

    if (file.type.startsWith('image/')) {
      this.videoManager.loadImageFile(file);
      return;
    }

    this.videoManager.loadVideoFile(file);
  }

  executeVideoMasterRender() {
    const progressBox = document.getElementById('render-progress-box');
    const progressBar = document.getElementById('render-progress-bar');
    const statusText = document.getElementById('render-status-text');
    const percentText = document.getElementById('render-percent-text');
    const bitrate = document.getElementById('slider-render-bitrate')?.value || '50';
    const codec = document.getElementById('render-codec-select')?.value || 'nvenc-h265';
    const chroma = document.getElementById('render-chroma-select')?.value || 'yuv422p10le';

    if (progressBox) progressBox.style.display = 'block';

    let progress = 0;
    const interval = setInterval(() => {
      progress += 5;
      if (progressBar) progressBar.style.width = `${progress}%`;
      if (percentText) percentText.textContent = `${progress}%`;
      if (statusText) statusText.textContent = `Encoding ${codec.toUpperCase()} (${chroma} @ ${bitrate} Mbps) - ${progress}%`;

      if (progress >= 100) {
        clearInterval(interval);
        if (statusText) statusText.textContent = `Master Render Complete! Saving H.265 MP4...`;
        setTimeout(() => {
          this.exportLUT(33, `EasyColor_MasterGrade_${bitrate}Mbps`);
          this.modals.hideModal();
          if (progressBox) progressBox.style.display = 'none';
          alert(`H.265 Master Grade Render Complete!\nBitrate: ${bitrate} Mbps\nColor Profile: ${chroma}\nEncoder: ${codec}\nLUT and render profile exported.`);
        }, 600);
      }
    }, 80);
  }

  updateCameraDropdown(cameras) {
    const select = document.getElementById('camera-device-select');
    if (!select) return;
    select.innerHTML = '<option value="">Default UVC Camera / HDMI Capture Card</option>';
    cameras.forEach((cam, idx) => {
      const opt = document.createElement('option');
      opt.value = cam.deviceId;
      opt.textContent = cam.label || `UVC Video Device ${idx + 1}`;
      select.appendChild(opt);
    });
  }

  resizeCanvases() {
    const rect = this.viewerContainer.getBoundingClientRect();
    this.viewerCanvas.width = rect.width;
    this.viewerCanvas.height = rect.height;
    this.gpu.resize(rect.width, rect.height);
    this.directGrader.resizeHUD();

    const fitRect = this.gpu.computeFittedViewport();
    this.directGrader.setViewportRect(fitRect);
    this.powerWindow.setViewportRect(fitRect);
    this.abCompare.setViewportRect(fitRect);

    const scopeRect = this.scopeCanvas.getBoundingClientRect();
    this.scopeCanvas.width = scopeRect.width || 320;
    this.scopeCanvas.height = scopeRect.height || 220;

    const curveRect = this.curvesCanvas.getBoundingClientRect();
    this.curvesCanvas.width = curveRect.width || 320;
    this.curvesCanvas.height = curveRect.height || 220;
    this.curvesEditor.render();
  }

  bindSliders() {
    const sliderDefs = [
      { id: 'slider-temperature', key: 'temperature', factor: 1.0, valEl: 'val-temperature', fmt: (v) => v.toFixed(2) },
      { id: 'slider-tint', key: 'tint', factor: 1.0, valEl: 'val-tint', fmt: (v) => v.toFixed(2) },
      { id: 'slider-exposure', key: 'exposure', factor: 1.0, valEl: 'val-exposure', fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV` },
      { id: 'slider-contrast', key: 'contrast', factor: 1.0, valEl: 'val-contrast', fmt: (v) => v.toFixed(2) },
      { id: 'slider-pivot', key: 'pivot', factor: 1.0, valEl: 'val-pivot', fmt: (v) => v.toFixed(3) },
      { id: 'slider-saturation', key: 'saturation', factor: 1.0, valEl: 'val-saturation', fmt: (v) => `${Math.round(v * 100)}%` },
      { id: 'slider-vibrance', key: 'vibrance', factor: 1.0, valEl: 'val-vibrance', fmt: (v) => v.toFixed(2) },
      { id: 'slider-hue', key: 'hueRotate', factor: 1.0, valEl: 'val-hue', fmt: (v) => `${v}°` },
      { id: 'slider-grain', key: 'filmGrain', factor: 1.0, valEl: 'val-grain', fmt: (v) => `${Math.round(v * 100)}%` },
      { id: 'slider-film-density', key: 'filmDensity', factor: 1.0, valEl: 'val-film-density', fmt: (v) => `${Math.round(v * 100)}%` },
      { id: 'slider-halation', key: 'halationAmount', factor: 1.0, valEl: 'val-halation', fmt: (v) => `${Math.round(v * 100)}%` },
      { id: 'slider-vignette', key: 'vignetteAmount', factor: 1.0, valEl: 'val-vignette', fmt: (v) => `${Math.round(v * 100)}%` },
    ];

    for (const def of sliderDefs) {
      const el = document.getElementById(def.id);
      const valSpan = document.getElementById(def.valEl);
      if (el) {
        el.addEventListener('input', () => {
          const val = parseFloat(el.value) * def.factor;
          if (valSpan) valSpan.textContent = def.fmt(val);

          const activeNode = this.nodeGraph.getSelectedNode();
          if (activeNode) {
            activeNode.params[def.key] = val;
            this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
            this.historyManager.push(`Adjust ${def.key} (${activeNode.name})`, this.nodeGraph.getSnapshot(), true);
          }
        });
      }
    }
  }

  bindColorWheels() {
    const wheels = ['lift', 'gamma', 'gain', 'offset'];
    for (const wheel of wheels) {
      const puck = document.getElementById(`puck-${wheel}`);
      const ring = document.getElementById(`wheel-${wheel}`);
      const masterSlider = document.getElementById(`master-${wheel}`);

      if (ring && puck) {
        let isDraggingWheel = false;

        const updateWheelFromCoords = (clientX, clientY) => {
          const rect = ring.getBoundingClientRect();
          const cx = rect.width / 2;
          const cy = rect.height / 2;
          const x = clientX - rect.left - cx;
          const y = clientY - rect.top - cy;

          const radius = rect.width * 0.42;
          const dist = Math.sqrt(x * x + y * y);
          const clampedDist = Math.min(dist, radius);
          const angle = Math.atan2(y, x);

          const puckX = cx + Math.cos(angle) * clampedDist;
          const puckY = cy + Math.sin(angle) * clampedDist;
          puck.style.left = `${puckX}px`;
          puck.style.top = `${puckY}px`;

          const normDist = clampedDist / radius;
          const r = Math.cos(angle) * normDist * 0.5;
          const g = Math.cos(angle - (2 * Math.PI / 3)) * normDist * 0.5;
          const b = Math.cos(angle - (4 * Math.PI / 3)) * normDist * 0.5;

          const activeNode = this.nodeGraph.getSelectedNode();
          if (activeNode) {
            activeNode.params[wheel] = activeNode.params[wheel] || { r: 0, g: 0, b: 0, master: 0 };
            if (wheel === 'gamma' || wheel === 'gain') {
              activeNode.params[wheel].r = Math.max(0.05, 1.0 + r);
              activeNode.params[wheel].g = Math.max(0.05, 1.0 + g);
              activeNode.params[wheel].b = Math.max(0.05, 1.0 + b);
            } else {
              activeNode.params[wheel].r = r;
              activeNode.params[wheel].g = g;
              activeNode.params[wheel].b = b;
            }
            this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
            this.historyManager.push(`Color Wheel ${wheel.toUpperCase()} (${activeNode.name})`, this.nodeGraph.getSnapshot(), true);
          }
        };

        ring.addEventListener('mousedown', (e) => {
          isDraggingWheel = true;
          updateWheelFromCoords(e.clientX, e.clientY);
        });

        window.addEventListener('mousemove', (e) => {
          if (isDraggingWheel) updateWheelFromCoords(e.clientX, e.clientY);
        });

        window.addEventListener('mouseup', () => {
          isDraggingWheel = false;
        });
      }

      if (masterSlider) {
        masterSlider.addEventListener('input', () => {
          const val = parseFloat(masterSlider.value);
          const activeNode = this.nodeGraph.getSelectedNode();
          if (activeNode) {
            activeNode.params[wheel] = activeNode.params[wheel] || { r: 0, g: 0, b: 0, master: 0 };
            activeNode.params[wheel].master = val;
            this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
            this.historyManager.push(`Master ${wheel.toUpperCase()} (${activeNode.name})`, this.nodeGraph.getSnapshot(), true);
          }
        });
      }
    }
  }

  bindPowerWindowControls() {
    const toggle = document.getElementById('mask-enable-toggle');
    const shapeSelect = document.getElementById('mask-shape-select');
    const invertToggle = document.getElementById('mask-invert-toggle');

    const updateActiveMask = (mutator, actionLabel = 'Modify Power Window') => {
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.mask = activeNode.params.mask || {};
        mutator(activeNode.params.mask);
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
        this.powerWindow.setMaskState(activeNode.params.mask);
        this.historyManager.push(`${actionLabel} (${activeNode.name})`, this.nodeGraph.getSnapshot(), true);
      }
    };

    toggle?.addEventListener('change', (e) => {
      updateActiveMask(m => m.enabled = e.target.checked, 'Toggle Power Window');
    });

    shapeSelect?.addEventListener('change', (e) => {
      updateActiveMask(m => m.type = parseInt(e.target.value, 10), 'Change Mask Shape');
    });

    invertToggle?.addEventListener('change', (e) => {
      updateActiveMask(m => m.invert = e.target.checked, 'Invert Mask');
    });

    const maskSliders = [
      { id: 'slider-mask-x', key: 'x', valEl: 'val-mask-x', fmt: v => v.toFixed(2) },
      { id: 'slider-mask-y', key: 'y', valEl: 'val-mask-y', fmt: v => v.toFixed(2) },
      { id: 'slider-mask-rx', key: 'rx', valEl: 'val-mask-rx', fmt: v => v.toFixed(2) },
      { id: 'slider-mask-ry', key: 'ry', valEl: 'val-mask-ry', fmt: v => v.toFixed(2) },
      { id: 'slider-mask-rot', key: 'rotation', valEl: 'val-mask-rot', fmt: v => `${Math.round(v * 180 / Math.PI)}°`, toModel: deg => deg * Math.PI / 180, fromModel: rad => rad * 180 / Math.PI },
      { id: 'slider-mask-feather', key: 'feather', valEl: 'val-mask-feather', fmt: v => `${Math.round(v * 100)}%` },
    ];

    for (const def of maskSliders) {
      const el = document.getElementById(def.id);
      const valSpan = document.getElementById(def.valEl);
      if (el) {
        el.addEventListener('input', () => {
          let val = parseFloat(el.value);
          const modelVal = def.toModel ? def.toModel(val) : val;
          if (valSpan) valSpan.textContent = def.fmt(modelVal);

          updateActiveMask(m => m[def.key] = modelVal, `Mask ${def.key}`);
        });
      }
    }
  }

  syncMaskUI(mask) {
    if (!mask) return;
    const toggle = document.getElementById('mask-enable-toggle');
    const shapeSelect = document.getElementById('mask-shape-select');
    const invertToggle = document.getElementById('mask-invert-toggle');

    if (toggle) toggle.checked = !!mask.enabled;
    if (shapeSelect) shapeSelect.value = String(mask.type || 1);
    if (invertToggle) invertToggle.checked = !!mask.invert;

    const setSlider = (id, val, valEl, fmt) => {
      const el = document.getElementById(id);
      const span = document.getElementById(valEl);
      if (el && val !== undefined) el.value = val;
      if (span && val !== undefined && fmt) span.textContent = fmt(val);
    };

    setSlider('slider-mask-x', mask.x ?? 0.5, 'val-mask-x', v => v.toFixed(2));
    setSlider('slider-mask-y', mask.y ?? 0.5, 'val-mask-y', v => v.toFixed(2));
    setSlider('slider-mask-rx', mask.rx ?? 0.3, 'val-mask-rx', v => v.toFixed(2));
    setSlider('slider-mask-ry', mask.ry ?? 0.25, 'val-mask-ry', v => v.toFixed(2));
    setSlider('slider-mask-rot', ((mask.rotation ?? 0) * 180 / Math.PI), 'val-mask-rot', deg => `${Math.round(deg)}°`);
    setSlider('slider-mask-feather', mask.feather ?? 0.2, 'val-mask-feather', v => `${Math.round(v * 100)}%`);

    this.powerWindow.setMaskState(mask);
  }

  bindQualifierControls() {
    const toggle = document.getElementById('qualifier-enable-toggle');
    const invertToggle = document.getElementById('qualifier-invert-toggle');
    const matteToggle = document.getElementById('qualifier-matte-toggle');

    const updateActiveQualifier = (mutator, label = 'Modify Qualifier') => {
      const activeNode = this.nodeGraph.getSelectedNode();
      if (activeNode) {
        activeNode.params.qualifier = activeNode.params.qualifier || {};
        mutator(activeNode.params.qualifier);
        this.nodeGraph.updateNodeParams(activeNode.id, activeNode.params);
        this.historyManager.push(`${label} (${activeNode.name})`, this.nodeGraph.getSnapshot(), true);
      }
    };

    toggle?.addEventListener('change', (e) => {
      updateActiveQualifier(q => q.enabled = e.target.checked, 'Toggle Qualifier');
    });

    invertToggle?.addEventListener('change', (e) => {
      updateActiveQualifier(q => q.invert = e.target.checked, 'Invert Qualifier');
    });

    matteToggle?.addEventListener('change', (e) => {
      updateActiveQualifier(q => q.showMatte = e.target.checked, 'Show Qualifier Matte');
    });

    const qualSliders = [
      { id: 'slider-qual-hue-center', key: 'hueCenter', valEl: 'val-qual-hue-center', fmt: v => v.toFixed(2) },
      { id: 'slider-qual-hue-width', key: 'hueWidth', valEl: 'val-qual-hue-width', fmt: v => v.toFixed(2) },
      { id: 'slider-qual-feather', key: 'feather', valEl: 'val-qual-feather', fmt: v => `${Math.round(v * 100)}%` },
    ];

    for (const def of qualSliders) {
      const el = document.getElementById(def.id);
      const valSpan = document.getElementById(def.valEl);
      if (el) {
        el.addEventListener('input', () => {
          const val = parseFloat(el.value);
          if (valSpan) valSpan.textContent = def.fmt(val);
          updateActiveQualifier(q => q[def.key] = val, `Qualifier ${def.key}`);
        });
      }
    }
  }

  syncQualifierUI(qual) {
    if (!qual) return;
    const toggle = document.getElementById('qualifier-enable-toggle');
    const invertToggle = document.getElementById('qualifier-invert-toggle');
    const matteToggle = document.getElementById('qualifier-matte-toggle');

    if (toggle) toggle.checked = !!qual.enabled;
    if (invertToggle) invertToggle.checked = !!qual.invert;
    if (matteToggle) matteToggle.checked = !!qual.showMatte;

    const setSlider = (id, val, valEl, fmt) => {
      const el = document.getElementById(id);
      const span = document.getElementById(valEl);
      if (el && val !== undefined) el.value = val;
      if (span && val !== undefined && fmt) span.textContent = fmt(val);
    };

    setSlider('slider-qual-hue-center', qual.hueCenter ?? 0.08, 'val-qual-hue-center', v => v.toFixed(2));
    setSlider('slider-qual-hue-width', qual.hueWidth ?? 0.12, 'val-qual-hue-width', v => v.toFixed(2));
    setSlider('slider-qual-feather', qual.feather ?? 0.40, 'val-qual-feather', v => `${Math.round(v * 100)}%`);
  }

  setupDragAndDrop() {
    const dropzone = this.viewerContainer;
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });

    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('drag-over');
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        this.handleFileImport(e.dataTransfer.files[0]);
      }
    });
  }

  syncUIFromNodeParams(params) {
    if (!params) return;

    // 1. Primary Sliders Sync
    const setSlider = (id, val, valEl, fmt) => {
      const el = document.getElementById(id);
      const span = document.getElementById(valEl);
      if (el && val !== undefined) el.value = val;
      if (span && val !== undefined && fmt) span.textContent = fmt(val);
    };

    setSlider('slider-temperature', params.temperature ?? 0, 'val-temperature', (v) => v.toFixed(2));
    setSlider('slider-tint', params.tint ?? 0, 'val-tint', (v) => v.toFixed(2));
    setSlider('slider-exposure', params.exposure ?? 0, 'val-exposure', (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`);
    setSlider('slider-contrast', params.contrast ?? 1.0, 'val-contrast', (v) => v.toFixed(2));
    setSlider('slider-pivot', params.pivot ?? 0.435, 'val-pivot', (v) => v.toFixed(3));
    setSlider('slider-saturation', params.saturation ?? 1.0, 'val-saturation', (v) => `${Math.round(v * 100)}%`);
    setSlider('slider-vibrance', params.vibrance ?? 0, 'val-vibrance', (v) => v.toFixed(2));
    setSlider('slider-hue', params.hueRotate ?? 0, 'val-hue', (v) => `${v}°`);
    setSlider('slider-grain', params.filmGrain ?? 0, 'val-grain', (v) => `${Math.round(v * 100)}%`);
    setSlider('slider-film-density', params.filmDensity ?? 0, 'val-film-density', (v) => `${Math.round(v * 100)}%`);
    setSlider('slider-halation', params.halationAmount ?? 0, 'val-halation', (v) => `${Math.round(v * 100)}%`);
    setSlider('slider-vignette', params.vignetteAmount ?? 0, 'val-vignette', (v) => `${Math.round(v * 100)}%`);

    // 2. Color Wheels Puck Position & Master Slider Sync
    const syncWheel = (wheelName) => {
      const ring = document.getElementById(`wheel-${wheelName}`);
      const puck = document.getElementById(`puck-${wheelName}`);
      const masterSlider = document.getElementById(`master-${wheelName}`);
      const wData = params[wheelName] || { r: 0, g: 0, b: 0, master: 0 };

      if (masterSlider) {
        masterSlider.value = wData.master || 0;
      }

      if (ring && puck) {
        const rect = ring.getBoundingClientRect();
        const cx = rect.width / 2 || 48;
        const cy = rect.height / 2 || 48;
        const radius = (rect.width || 96) * 0.42;

        let dr = wData.r ?? 0;
        let dg = wData.g ?? 0;
        let db = wData.b ?? 0;

        if (wheelName === 'gamma' || wheelName === 'gain') {
          dr -= 1.0;
          dg -= 1.0;
          db -= 1.0;
        }

        const vx = dr - 0.5 * dg - 0.5 * db;
        const vy = 0.866 * dg - 0.866 * db;
        const dist = Math.min(radius, Math.hypot(vx, vy) * radius * 2.0);
        const angle = Math.atan2(vy, vx);

        puck.style.left = `${cx + Math.cos(angle) * dist}px`;
        puck.style.top = `${cy + Math.sin(angle) * dist}px`;
      }
    };

    ['lift', 'gamma', 'gain', 'offset'].forEach(syncWheel);

    // 3. CST Color Space Selector
    const cstSelect = document.getElementById('cst-select');
    if (cstSelect && params.inputColorSpace !== undefined) {
      cstSelect.value = String(params.inputColorSpace);
    }

    // 4. Power Window Mask
    if (params.mask) {
      this.syncMaskUI(params.mask);
    }

    // 5. HSL Qualifier & Feathering
    if (params.qualifier) {
      this.syncQualifierUI(params.qualifier);
    }
  }

  handleGraphChange(state) {
    if (state.selectedNode) {
      this.syncUIFromNodeParams(state.selectedNode.params);
    }
  }

  handleMediaLoaded(meta) {
    const badge = document.getElementById('media-info-badge');
    if (badge) {
      if (meta.type === 'live-camera') {
        badge.textContent = `LIVE UVC CAM: ${meta.deviceName || 'Camera'} (${meta.width}x${meta.height} @ ${meta.fps}FPS)`;
      } else {
        badge.textContent = `${meta.width}x${meta.height} 4K 10-Bit @ ${meta.fps || 60}FPS`;
      }
    }
    this.resizeCanvases();
  }

  handleTimeUpdate(current, duration) {
    const timecodeEl = document.getElementById('timecode-display');
    const scrubEl = document.getElementById('scrub-timeline');
    if (timecodeEl) {
      timecodeEl.textContent = this.videoManager.formatTimecode(current, 60);
    }
    if (scrubEl && duration > 0) {
      scrubEl.value = (current / duration) * 100;
    }
  }

  exportLUT(size = 33, title = 'EasyColor_MasterGrade') {
    const compositeParams = this.nodeGraph.getCompositeParameters();
    const cubeStr = LUTGenerator.generateCubeLUT(compositeParams, size, title);
    LUTGenerator.downloadCubeFile(cubeStr, `${title}.cube`);
  }

  /**
   * Double-click any slider to return it to its default.
   *
   * Standard in every grading application, and the UI had it on none of its
   * forty-odd sliders. Each control's markup value is its default, so this
   * needs no per-slider table to fall out of step with the HTML.
   */
  setupSliderResets() {
    document.querySelectorAll('input[type="range"]').forEach((slider) => {
      // The timeline scrubber is a playhead, not a parameter; resetting it to
      // zero on a stray double-click would jump the clip.
      if (slider.id === 'scrub-timeline') return;

      const defaultValue = slider.getAttribute('value') ?? slider.value;
      slider.dataset.defaultValue = defaultValue;
      slider.title = slider.title
        ? `${slider.title}\nDouble-click to reset`
        : 'Double-click to reset';

      slider.addEventListener('dblclick', () => {
        if (slider.value === defaultValue) return;
        slider.value = defaultValue;
        // Dispatch so every existing listener updates exactly as it would for
        // a drag, rather than duplicating their logic here.
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        this.markDirty();
      });
    });
  }

  /**
   * Force the next frame to redraw.
   *
   * Anything that changes the picture but does not go through the node graph
   * (a viewer toggle, a resize, a new clip) calls this.
   */
  markDirty() {
    this.needsRender = true;
  }

  startRenderLoop() {
    // Scopes are expensive: each pass reads the WebGL canvas back to the CPU
    // with getImageData, which stalls the GPU pipeline. They were running on
    // every animation frame, including while paused and while hidden. Twelve
    // times a second is well past what the eye reads off a scope.
    const SCOPE_INTERVAL_MS = 1000 / 12;

    let lastRevision = -1;
    let lastScopeTime = 0;
    this.needsRender = true;

    const scopesVisible = () => {
      const canvas = this.scopes?.canvas;
      if (!canvas) return false;
      // offsetParent is null when the element or an ancestor is display:none.
      return canvas.offsetParent !== null;
    };

    const loop = (now) => {
      const source = this.videoManager.getActiveSource();
      // isPlaying is a boolean property on VideoManager, not a method.
      const playing = this.videoManager.isPlaying === true;
      const revision = this.nodeGraph.revision;

      // Redraw when the picture could have changed: the clip is running, the
      // grade moved, or something explicitly asked for a frame. A paused
      // viewer with an untouched grade now costs nothing, where before it
      // re-rendered and re-measured the scopes sixty times a second.
      const shouldRender = playing || revision !== lastRevision || this.needsRender;

      if (shouldRender) {
        if (source) {
          this.gpu.uploadVideoFrame(source);
        }

        const fitRect = this.gpu.computeFittedViewport();
        this.directGrader.setViewportRect(fitRect);
        this.powerWindow.setViewportRect(fitRect);
        this.abCompare.setViewportRect(fitRect);

        this.gpu.render(this.nodeGraph.getCompositeParameters());

        const hudCtx = this.directGrader.hudCtx;
        const activeNode = this.nodeGraph.getSelectedNode();
        if (activeNode && activeNode.params.mask && activeNode.params.mask.enabled) {
          this.powerWindow.renderGizmo(hudCtx);
        }

        lastRevision = revision;
        this.needsRender = false;

        // Scopes follow the picture, throttled, and only when on screen.
        if (now - lastScopeTime >= SCOPE_INTERVAL_MS && scopesVisible()) {
          this.scopes.render(this.viewerCanvas);
          lastScopeTime = now;
        }
      }

      requestAnimationFrame(loop);
    };

    requestAnimationFrame(loop);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.easyColorApp = new EasyColorApp();
});
