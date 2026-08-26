/**
 * EasyColor - DaVinci Resolve Style Node Graph Engine
 * Visual DAG node editor supporting interactive Wire Linking, Serial, Parallel,
 * Layer Mixer, Qualifier Keyers, Power Windows, CST, LUTs, and complete Node Bypass.
 */

import { shouldIgnoreKeyEvent, isPrimaryModifier } from '../ui/keyboard.js';

export class NodeGraph {
  constructor(containerElement, onGraphChange) {
    // Incremented by touch(); read by the render loop to skip idle frames.
    this.revision = 0;
    this.container = containerElement;
    this.onGraphChange = onGraphChange || (() => {});

    this.nodes = [];
    this.connections = [];
    this.selectedNodeId = null;
    this.activeDragNode = null;
    this.dragOffset = { x: 0, y: 0 };

    // Interactive wire linking state
    this.connectingFrom = null;
    this.currentMouseWire = null;

    this.initDefaultGraph();
    this.render();
    this.setupListeners();
  }

  getDefaultNodeParams() {
    return {
      inputColorSpace: 0, // 0: Rec.709, 1: Sony S-Log3/S-Gamut3.Cine, 2: ARRI Log-C3
      temperature: 0.0,
      tint: 0.0,
      exposure: 0.0,
      contrast: 1.0,
      pivot: 0.435,
      saturation: 1.0,
      vibrance: 0.0,
      hueRotate: 0.0,
      colorBoost: 1.0,
      lift: { r: 0, g: 0, b: 0, master: 0 },
      gamma: { r: 1, g: 1, b: 1, master: 0 },
      gain: { r: 1, g: 1, b: 1, master: 0 },
      offset: { r: 0, g: 0, b: 0, master: 0 },
      shadows: { r: 0, g: 0, b: 0 },
      midtones: { r: 0, g: 0, b: 0 },
      highlights: { r: 0, g: 0, b: 0 },
      shadowsColor: { r: 1, g: 1, b: 1 },
      highlightsColor: { r: 1, g: 1, b: 1 },
      filmGrain: 0.0,
      filmDensity: 0.0,
      halationAmount: 0.0,
      halationThreshold: 0.65,
      halationRadius: 1.0,
      vignetteAmount: 0.0,
      vignetteFeather: 0.4,
      useLUT: false,
      lutIntensity: 1.0,
      qualifier: {
        enabled: false,
        hueCenter: 0.08,
        hueWidth: 0.12,
        hueSoftness: 0.08,
        satMin: 0.05,
        satMax: 0.95,
        satSoftness: 0.08,
        lumMin: 0.05,
        lumMax: 0.95,
        lumSoftness: 0.08,
        feather: 0.35,
        invert: false,
        showMatte: false
      },
      mask: {
        enabled: false,
        type: 1,
        x: 0.5,
        y: 0.5,
        rx: 0.3,
        ry: 0.25,
        rotation: 0.0,
        feather: 0.2,
        invert: false
      }
    };
  }

  // Clamps parameters to safe physical bounds, preventing negative or degenerate values
  clampParams(params) {
    if (!params) return this.getDefaultNodeParams();
    const p = { ...params };

    p.temperature = Math.max(-1.0, Math.min(1.0, p.temperature ?? 0.0));
    p.tint = Math.max(-1.0, Math.min(1.0, p.tint ?? 0.0));
    p.exposure = Math.max(-6.0, Math.min(6.0, p.exposure ?? 0.0));
    p.contrast = Math.max(0.1, Math.min(3.0, p.contrast ?? 1.0));
    p.pivot = Math.max(0.01, Math.min(0.99, p.pivot ?? 0.435));
    p.saturation = Math.max(0.0, Math.min(3.0, p.saturation ?? 1.0));
    p.vibrance = Math.max(-1.0, Math.min(1.0, p.vibrance ?? 0.0));
    p.filmGrain = Math.max(0.0, Math.min(1.0, p.filmGrain ?? 0.0));
    p.vignetteAmount = Math.max(0.0, Math.min(1.0, p.vignetteAmount ?? 0.0));
    p.vignetteFeather = Math.max(0.05, Math.min(1.0, p.vignetteFeather ?? 0.4));

    if (p.gamma) {
      p.gamma.r = Math.max(0.05, Math.min(4.0, p.gamma.r ?? 1.0));
      p.gamma.g = Math.max(0.05, Math.min(4.0, p.gamma.g ?? 1.0));
      p.gamma.b = Math.max(0.05, Math.min(4.0, p.gamma.b ?? 1.0));
    }

    if (p.gain) {
      p.gain.r = Math.max(0.0, Math.min(5.0, p.gain.r ?? 1.0));
      p.gain.g = Math.max(0.0, Math.min(5.0, p.gain.g ?? 1.0));
      p.gain.b = Math.max(0.0, Math.min(5.0, p.gain.b ?? 1.0));
    }

    if (p.mask) {
      p.mask.rx = Math.max(0.02, Math.min(1.0, p.mask.rx ?? 0.3));
      p.mask.ry = Math.max(0.02, Math.min(1.0, p.mask.ry ?? 0.25));
      p.mask.x = Math.max(0.0, Math.min(1.0, p.mask.x ?? 0.5));
      p.mask.y = Math.max(0.0, Math.min(1.0, p.mask.y ?? 0.5));
      p.mask.feather = Math.max(0.01, Math.min(1.0, p.mask.feather ?? 0.2));
    }

    return p;
  }

  initDefaultGraph() {
    this.nodes = [
      {
        id: 'node-1',
        name: 'Input CST / Primaries',
        type: 'serial',
        x: 100,
        y: 60,
        enabled: true,
        params: this.getDefaultNodeParams()
      },
      {
        id: 'node-2',
        name: 'Tonal Contrast & Look',
        type: 'serial',
        x: 320,
        y: 60,
        enabled: true,
        params: this.getDefaultNodeParams()
      },
      {
        id: 'node-3',
        name: 'Skin & Film Emulation',
        type: 'serial',
        x: 540,
        y: 60,
        enabled: true,
        params: this.getDefaultNodeParams()
      }
    ];

    this.connections = [
      { from: 'node-1', to: 'node-2', type: 'rgb' },
      { from: 'node-2', to: 'node-3', type: 'rgb' }
    ];

    this.selectedNodeId = 'node-1';
  }

  getSnapshot() {
    return {
      nodes: JSON.parse(JSON.stringify(this.nodes)),
      connections: JSON.parse(JSON.stringify(this.connections)),
      selectedNodeId: this.selectedNodeId
    };
  }

  restoreSnapshot(snapshot) {
    this.touch();
    if (!snapshot || !snapshot.nodes) return;
    this.nodes = JSON.parse(JSON.stringify(snapshot.nodes));
    this.connections = JSON.parse(JSON.stringify(snapshot.connections || []));
    this.selectedNodeId = snapshot.selectedNodeId || this.nodes[0]?.id || null;
    this.render();
    this.notifyChange();
  }

  addNode(type = 'serial', name = null) {
    this.touch();
    const nextIdx = this.nodes.length + 1;
    const defaultNames = {
      serial: `Serial Node 0${nextIdx}`,
      parallel: `Parallel Node 0${nextIdx}`,
      layer_mixer: `Layer Mixer 0${nextIdx}`,
      qualifier_keyer: `HSL Keyer 0${nextIdx}`,
      power_window: `Power Window 0${nextIdx}`,
      lut: `3D LUT Node 0${nextIdx}`
    };

    const lastNode = this.nodes[this.nodes.length - 1];
    const newX = lastNode ? lastNode.x + 200 : 150;
    const newY = lastNode ? lastNode.y : 60;

    const newNode = {
      id: `node-${Date.now()}`,
      name: name || defaultNames[type] || `Node 0${nextIdx}`,
      type: type,
      x: newX,
      y: newY,
      enabled: true,
      params: this.getDefaultNodeParams()
    };

    if (type === 'qualifier_keyer') {
      newNode.params.qualifier.enabled = true;
    } else if (type === 'power_window') {
      newNode.params.mask.enabled = true;
    }

    this.nodes.push(newNode);

    if (lastNode && (type === 'serial' || type === 'qualifier_keyer' || type === 'power_window' || type === 'lut')) {
      this.connections.push({ from: lastNode.id, to: newNode.id, type: 'rgb' });
    }

    this.selectedNodeId = newNode.id;
    this.render();
    this.notifyChange();
    return newNode;
  }

  addParallelNode() {
    this.touch();
    if (!this.selectedNodeId) return;
    const selected = this.getNode(this.selectedNodeId);
    if (!selected) return;

    const nextIdx = this.nodes.length + 1;
    const parallelNode = {
      id: `node-${Date.now()}`,
      name: `Parallel Look 0${nextIdx}`,
      type: 'parallel',
      x: selected.x,
      y: selected.y + 120,
      enabled: true,
      params: this.getDefaultNodeParams()
    };

    this.nodes.push(parallelNode);

    const incoming = this.connections.find(c => c.to === selected.id);
    if (incoming) {
      this.connections.push({ from: incoming.from, to: parallelNode.id, type: 'rgb' });
    }

    this.selectedNodeId = parallelNode.id;
    this.render();
    this.notifyChange();
  }

  addLayerMixerNode() {
    this.touch();
    const nextIdx = this.nodes.length + 1;
    const mixerNode = {
      id: `node-${Date.now()}`,
      name: `Layer Mixer 0${nextIdx}`,
      type: 'layer_mixer',
      x: (this.nodes[this.nodes.length - 1]?.x || 200) + 180,
      y: 90,
      enabled: true,
      params: this.getDefaultNodeParams()
    };
    this.nodes.push(mixerNode);
    this.selectedNodeId = mixerNode.id;
    this.render();
    this.notifyChange();
  }

  deleteSelectedNode() {
    this.touch();
    if (!this.selectedNodeId || this.nodes.length <= 1) return;
    const id = this.selectedNodeId;
    this.nodes = this.nodes.filter(n => n.id !== id);
    this.connections = this.connections.filter(c => c.from !== id && c.to !== id);
    this.selectedNodeId = this.nodes[0]?.id || null;
    this.render();
    this.notifyChange();
  }

  toggleNodeBypass(nodeId = null) {
    this.touch();
    const targetId = nodeId || this.selectedNodeId;
    const node = this.getNode(targetId);
    if (node) {
      node.enabled = !node.enabled;
      this.render();
      this.notifyChange();
    }
  }

  getNode(nodeId) {
    return this.nodes.find(n => n.id === nodeId);
  }

  getSelectedNode() {
    return this.getNode(this.selectedNodeId);
  }

  selectNode(nodeId) {
    this.touch();
    if (this.getNode(nodeId)) {
      this.selectedNodeId = nodeId;
      this.render();
      this.notifyChange();
    }
  }

  updateNodeParams(nodeId, newParams) {
    this.touch();
    const node = this.getNode(nodeId);
    if (node) {
      node.params = this.clampParams({ ...node.params, ...newParams });
      this.notifyChange();
    }
  }

  connectNodes(fromId, toId, type = 'rgb') {
    this.touch();
    if (fromId === toId) return;
    const exists = this.connections.some(c => c.from === fromId && c.to === toId);
    if (!exists) {
      this.connections.push({ from: fromId, to: toId, type });
      this.render();
      this.notifyChange();
    }
  }

  disconnect(fromId, toId) {
    this.touch();
    this.connections = this.connections.filter(c => !(c.from === fromId && c.to === toId));
    this.render();
    this.notifyChange();
  }

  getCompositeParameters() {
    const activeNodes = this.nodes.filter(n => n.enabled);
    if (activeNodes.length === 0) {
      return this.getDefaultNodeParams();
    }

    const composite = this.getDefaultNodeParams();
    composite.colorSlices = [];

    for (const node of activeNodes) {
      const p = node.params;
      composite.inputColorSpace = Math.max(composite.inputColorSpace, p.inputColorSpace || 0);

      // If this node is an isolated color qualifier, collect it into colorSlices
      if (p.qualifier?.enabled && p.qualifier.hueCenter !== undefined) {
        composite.colorSlices.push({
          enabled: true,
          hueCenter: p.qualifier.hueCenter,
          hueWidth: p.qualifier.hueWidth || 0.16,
          feather: p.qualifier.feather || 0.40,
          hueRotate: p.hueRotate || 0,
          saturation: p.saturation ?? 1.0,
          exposure: p.exposure || 0
        });
      } else {
        // Global Node Parameters
        composite.temperature += p.temperature || 0;
        composite.tint += p.tint || 0;
        composite.exposure += p.exposure || 0;
        composite.contrast *= (p.contrast || 1.0);
        composite.saturation *= (p.saturation || 1.0);
        composite.vibrance += p.vibrance || 0;
        composite.hueRotate += p.hueRotate || 0;
      }

      composite.lift.r += p.lift?.r || 0;
      composite.lift.g += p.lift?.g || 0;
      composite.lift.b += p.lift?.b || 0;
      composite.lift.master += p.lift?.master || 0;

      composite.gamma.r *= (p.gamma?.r || 1);
      composite.gamma.g *= (p.gamma?.g || 1);
      composite.gamma.b *= (p.gamma?.b || 1);
      composite.gamma.master += p.gamma?.master || 0;

      composite.gain.r *= (p.gain?.r || 1);
      composite.gain.g *= (p.gain?.g || 1);
      composite.gain.b *= (p.gain?.b || 1);
      composite.gain.master += p.gain?.master || 0;

      composite.offset.r += p.offset?.r || 0;
      composite.offset.g += p.offset?.g || 0;
      composite.offset.b += p.offset?.b || 0;
      composite.offset.master += p.offset?.master || 0;

      composite.shadows.r += p.shadows?.r || 0;
      composite.shadows.g += p.shadows?.g || 0;
      composite.shadows.b += p.shadows?.b || 0;
      composite.midtones.r += p.midtones?.r || 0;
      composite.midtones.g += p.midtones?.g || 0;
      composite.midtones.b += p.midtones?.b || 0;
      composite.highlights.r += p.highlights?.r || 0;
      composite.highlights.g += p.highlights?.g || 0;
      composite.highlights.b += p.highlights?.b || 0;

      composite.filmGrain = Math.max(composite.filmGrain, p.filmGrain || 0);
      composite.filmDensity = Math.max(composite.filmDensity, p.filmDensity || 0);
      composite.halationAmount = Math.max(composite.halationAmount, p.halationAmount || 0);
      composite.vignetteAmount = Math.max(composite.vignetteAmount, p.vignetteAmount || 0);

      if (p.mask?.enabled) {
        composite.mask = { ...p.mask };
      }
      if (p.useLUT) {
        composite.useLUT = true;
        composite.lutIntensity = p.lutIntensity ?? 1.0;
      }
    }

    // Safeguard composite against extreme limits
    composite.contrast = Math.max(0.1, Math.min(3.0, composite.contrast));
    composite.saturation = Math.max(0.0, Math.min(3.0, composite.saturation));
    composite.exposure = Math.max(-6.0, Math.min(6.0, composite.exposure));
    composite.temperature = Math.max(-1.0, Math.min(1.0, composite.temperature));
    composite.tint = Math.max(-1.0, Math.min(1.0, composite.tint));

    return composite;
  }

  /**
   * Bumped whenever anything that affects the picture changes.
   *
   * The render loop compares this against the revision it last drew, so a
   * paused viewer with an untouched grade costs nothing. Comparing the
   * composite parameters directly would mean serialising them 60 times a
   * second, which is the cost we are trying to avoid.
   */
  touch() {
    this.revision = (this.revision || 0) + 1;
  }

  notifyChange() {
    this.touch();
    this.onGraphChange({
      nodes: this.nodes,
      selectedNode: this.getSelectedNode(),
      compositeParams: this.getCompositeParameters()
    });
  }

  render() {
    this.container.innerHTML = '';

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'node-graph-wires');
    svg.style.position = 'absolute';
    svg.style.left = '0';
    svg.style.top = '0';
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.style.pointerEvents = 'none';

    // 1. Render Established Connection Wires
    for (const conn of this.connections) {
      const fromNode = this.getNode(conn.from);
      const toNode = this.getNode(conn.to);
      if (!fromNode || !toNode) continue;

      const x1 = fromNode.x + 130;
      const y1 = fromNode.y + 35;
      const x2 = toNode.x;
      const y2 = toNode.y + 35;

      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      path.setAttribute('d', d);
      path.setAttribute('stroke', conn.type === 'key' ? '#38bdf8' : '#22c55e');
      path.setAttribute('stroke-width', '2.5');
      path.setAttribute('fill', 'none');
      path.style.pointerEvents = 'auto';
      path.style.cursor = 'pointer';

      // Double-click wire to delete connection
      path.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.disconnect(conn.from, conn.to);
      });

      svg.appendChild(path);
    }

    // 2. Render Live Dragging Wire
    if (this.connectingFrom && this.currentMouseWire) {
      const x1 = this.connectingFrom.x;
      const y1 = this.connectingFrom.y;
      const x2 = this.currentMouseWire.x;
      const y2 = this.currentMouseWire.y;

      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
      const tempPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      tempPath.setAttribute('d', d);
      tempPath.setAttribute('stroke', '#38bdf8');
      tempPath.setAttribute('stroke-width', '2.5');
      tempPath.setAttribute('stroke-dasharray', '5,5');
      tempPath.setAttribute('fill', 'none');
      svg.appendChild(tempPath);
    }

    this.container.appendChild(svg);

    // 3. Render Nodes and Interactive Connection Pins
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      const isSelected = node.id === this.selectedNodeId;
      const isEnabled = node.enabled;

      const el = document.createElement('div');
      el.className = `resolve-node ${node.type} ${isSelected ? 'selected' : ''} ${!isEnabled ? 'bypassed' : ''}`;
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      el.dataset.id = node.id;

      el.innerHTML = `
        <div class="node-header">
          <span class="node-badge" style="background-color: ${isEnabled ? '#38bdf8' : '#64748b'};">${i + 1}</span>
          <span class="node-title">${node.name}</span>
          <button class="node-power-btn ${!isEnabled ? 'power-off' : ''}" title="${isEnabled ? 'Bypass Node (Ctrl+D)' : 'Enable Node (Ctrl+D)'}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${isEnabled ? '#22c55e' : '#ef4444'}" stroke-width="3">
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path>
              <line x1="12" y1="2" x2="12" y2="12"></line>
            </svg>
          </button>
        </div>
        <div class="node-body">
          <div class="node-type-tag">${isEnabled ? node.type.toUpperCase().replace('_', ' ') : 'BYPASSED'}</div>
        </div>
        <div class="node-pin pin-input-rgb" data-node-id="${node.id}" data-pin-type="input-rgb" title="RGB Input (Drop Wire Here)"></div>
        <div class="node-pin pin-output-rgb" data-node-id="${node.id}" data-pin-type="output-rgb" title="RGB Output (Drag Wire to Connect)"></div>
      `;

      // Power Button: Dedicated Click & Mousedown Listener
      const powerBtn = el.querySelector('.node-power-btn');
      powerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.toggleNodeBypass(node.id);
      });
      powerBtn.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });

      // Select & Drag Node Header/Body
      el.addEventListener('mousedown', (e) => {
        if (e.target.closest('.node-power-btn') || e.target.closest('.node-pin')) return;

        this.selectNode(node.id);
        this.activeDragNode = node;
        this.dragOffset = {
          x: e.clientX - node.x,
          y: e.clientY - node.y
        };
      });

      // Output Pin - Start Wire Dragging
      const outPin = el.querySelector('.pin-output-rgb');
      outPin.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const rect = this.container.getBoundingClientRect();
        this.connectingFrom = {
          nodeId: node.id,
          pinType: 'output-rgb',
          x: node.x + 130,
          y: node.y + 35
        };
        this.currentMouseWire = {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top
        };
        this.render();
      });

      // Input Pin - End Wire Dragging & Connect
      const inPin = el.querySelector('.pin-input-rgb');
      inPin.addEventListener('mouseup', (e) => {
        if (this.connectingFrom && this.connectingFrom.nodeId !== node.id) {
          e.stopPropagation();
          this.connectNodes(this.connectingFrom.nodeId, node.id, 'rgb');
          this.connectingFrom = null;
          this.currentMouseWire = null;
          this.render();
        }
      });

      this.container.appendChild(el);
    }
  }

  setupListeners() {
    window.addEventListener('mousemove', (e) => {
      const rect = this.container.getBoundingClientRect();

      // Node Repositioning
      if (this.activeDragNode) {
        this.activeDragNode.x = Math.max(10, e.clientX - this.dragOffset.x);
        this.activeDragNode.y = Math.max(10, e.clientY - this.dragOffset.y);
        this.render();
      }

      // Live Connection Wire Drawing
      if (this.connectingFrom) {
        this.currentMouseWire = {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top
        };
        this.render();
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.activeDragNode) {
        this.activeDragNode = null;
      }
      if (this.connectingFrom) {
        this.connectingFrom = null;
        this.currentMouseWire = null;
        this.render();
      }
    });

    window.addEventListener('keydown', (e) => {
      // allowModifiers: Ctrl/Cmd+D is a deliberate combination.
      if (shouldIgnoreKeyEvent(e, { allowModifiers: true })) return;
      if ((e.key === 'd' || e.key === 'D') && isPrimaryModifier(e)) {
        e.preventDefault();
        this.toggleNodeBypass();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isPrimaryModifier(e) && !e.altKey) {
        if (this.selectedNodeId) {
          this.deleteSelectedNode();
        }
      }
    });
  }
}
