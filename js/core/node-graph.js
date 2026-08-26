/**
 * EasyColor - DaVinci Resolve Style Node Graph Engine
 * Visual DAG node editor supporting Serial, Parallel, Layer Mixer, Qualifier Keyers, Power Windows, and LUTs.
 */

export class NodeGraph {
  constructor(containerElement, onGraphChange) {
    this.container = containerElement;
    this.onGraphChange = onGraphChange || (() => {});

    this.nodes = [];
    this.connections = [];
    this.selectedNodeId = null;
    this.activeDragNode = null;
    this.dragOffset = { x: 0, y: 0 };
    this.connectingFromPin = null;

    this.initDefaultGraph();
    this.render();
    this.setupListeners();
  }

  getDefaultNodeParams() {
    return {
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
      vignetteAmount: 0.0,
      vignetteFeather: 0.4,
      useLUT: false,
      lutIntensity: 1.0,
      qualifier: {
        enabled: false,
        hueCenter: 0.08,
        hueWidth: 0.12,
        hueSoftness: 0.05,
        satMin: 0.15,
        satMax: 0.95,
        satSoftness: 0.05,
        lumMin: 0.15,
        lumMax: 0.85,
        lumSoftness: 0.05,
        invert: false,
        showMatte: false
      },
      mask: {
        enabled: false,
        type: 1, // 1: Ellipse, 2: Linear, 3: Vignette
        x: 0.5,
        y: 0.5,
        rx: 0.3,
        ry: 0.3,
        rotation: 0.0,
        feather: 0.2,
        invert: false
      }
    };
  }

  initDefaultGraph() {
    this.nodes = [
      {
        id: 'node-1',
        name: 'Primary Balance',
        type: 'serial',
        x: 120,
        y: 80,
        enabled: true,
        params: this.getDefaultNodeParams()
      },
      {
        id: 'node-2',
        name: 'Tonal Contrast & Look',
        type: 'serial',
        x: 340,
        y: 80,
        enabled: true,
        params: this.getDefaultNodeParams()
      },
      {
        id: 'node-3',
        name: 'Skin & Film Emulation',
        type: 'serial',
        x: 560,
        y: 80,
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

  addNode(type = 'serial', name = null) {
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
    const newY = lastNode ? lastNode.y : 80;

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

    // Automatically wire serial nodes
    if (lastNode && (type === 'serial' || type === 'qualifier_keyer' || type === 'power_window' || type === 'lut')) {
      this.connections.push({ from: lastNode.id, to: newNode.id, type: 'rgb' });
    }

    this.selectedNodeId = newNode.id;
    this.render();
    this.notifyChange();
    return newNode;
  }

  addParallelNode() {
    if (!this.selectedNodeId) return;
    const selected = this.getNode(this.selectedNodeId);
    if (!selected) return;

    const nextIdx = this.nodes.length + 1;
    const parallelNode = {
      id: `node-${Date.now()}`,
      name: `Parallel Look 0${nextIdx}`,
      type: 'parallel',
      x: selected.x,
      y: selected.y + 130,
      enabled: true,
      params: this.getDefaultNodeParams()
    };

    this.nodes.push(parallelNode);

    // Find incoming connection of selected node
    const incoming = this.connections.find(c => c.to === selected.id);
    if (incoming) {
      this.connections.push({ from: incoming.from, to: parallelNode.id, type: 'rgb' });
    }

    this.selectedNodeId = parallelNode.id;
    this.render();
    this.notifyChange();
  }

  addLayerMixerNode() {
    const nextIdx = this.nodes.length + 1;
    const mixerNode = {
      id: `node-${Date.now()}`,
      name: `Layer Mixer 0${nextIdx}`,
      type: 'layer_mixer',
      x: (this.nodes[this.nodes.length - 1]?.x || 200) + 180,
      y: 120,
      enabled: true,
      params: this.getDefaultNodeParams()
    };
    this.nodes.push(mixerNode);
    this.selectedNodeId = mixerNode.id;
    this.render();
    this.notifyChange();
  }

  deleteSelectedNode() {
    if (!this.selectedNodeId || this.nodes.length <= 1) return;
    const id = this.selectedNodeId;
    this.nodes = this.nodes.filter(n => n.id !== id);
    this.connections = this.connections.filter(c => c.from !== id && c.to !== id);
    this.selectedNodeId = this.nodes[0]?.id || null;
    this.render();
    this.notifyChange();
  }

  toggleNodeBypass(nodeId = null) {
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

  updateNodeParams(nodeId, newParams) {
    const node = this.getNode(nodeId);
    if (node) {
      node.params = { ...node.params, ...newParams };
      this.notifyChange();
    }
  }

  // Composite active grading parameter state across active nodes
  getCompositeParameters() {
    const activeNodes = this.nodes.filter(n => n.enabled);
    if (activeNodes.length === 0) {
      return this.getDefaultNodeParams();
    }

    // Accumulate grading operations sequentially
    const composite = this.getDefaultNodeParams();

    for (const node of activeNodes) {
      const p = node.params;
      composite.temperature += p.temperature || 0;
      composite.tint += p.tint || 0;
      composite.exposure += p.exposure || 0;
      composite.contrast *= (p.contrast || 1.0);
      composite.saturation *= (p.saturation || 1.0);
      composite.vibrance += p.vibrance || 0;
      composite.hueRotate += p.hueRotate || 0;

      // Lift, Gamma, Gain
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

      // Tonal Zones
      composite.shadows.r += p.shadows?.r || 0;
      composite.shadows.g += p.shadows?.g || 0;
      composite.shadows.b += p.shadows?.b || 0;
      composite.midtones.r += p.midtones?.r || 0;
      composite.midtones.g += p.midtones?.g || 0;
      composite.midtones.b += p.midtones?.b || 0;
      composite.highlights.r += p.highlights?.r || 0;
      composite.highlights.g += p.highlights?.g || 0;
      composite.highlights.b += p.highlights?.b || 0;

      // Film effects
      composite.filmGrain = Math.max(composite.filmGrain, p.filmGrain || 0);
      composite.vignetteAmount = Math.max(composite.vignetteAmount, p.vignetteAmount || 0);

      // Qualifiers & Masks (from active node)
      if (p.qualifier?.enabled) {
        composite.qualifier = { ...p.qualifier };
      }
      if (p.mask?.enabled) {
        composite.mask = { ...p.mask };
      }
      if (p.useLUT) {
        composite.useLUT = true;
        composite.lutIntensity = p.lutIntensity ?? 1.0;
      }
    }

    return composite;
  }

  notifyChange() {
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

    // Draw connection wires
    for (const conn of this.connections) {
      const fromNode = this.getNode(conn.from);
      const toNode = this.getNode(conn.to);
      if (!fromNode || !toNode) continue;

      const x1 = fromNode.x + 140;
      const y1 = fromNode.y + 40;
      const x2 = toNode.x;
      const y2 = toNode.y + 40;

      const dx = Math.max(50, Math.abs(x2 - x1) * 0.5);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      path.setAttribute('d', d);
      path.setAttribute('class', conn.type === 'key' ? 'wire-key' : 'wire-rgb');
      path.setAttribute('stroke', conn.type === 'key' ? '#38bdf8' : '#22c55e');
      path.setAttribute('stroke-width', '2.5');
      path.setAttribute('fill', 'none');
      svg.appendChild(path);
    }
    this.container.appendChild(svg);

    // Render node blocks
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      const isSelected = node.id === this.selectedNodeId;

      const el = document.createElement('div');
      el.className = `resolve-node ${node.type} ${isSelected ? 'selected' : ''} ${!node.enabled ? 'bypassed' : ''}`;
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      el.dataset.id = node.id;

      el.innerHTML = `
        <div class="node-header">
          <span class="node-badge">${i + 1}</span>
          <span class="node-title">${node.name}</span>
          <button class="node-power-btn" title="Bypass Node (Ctrl+D)">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path>
              <line x1="12" y1="2" x2="12" y2="12"></line>
            </svg>
          </button>
        </div>
        <div class="node-body">
          <div class="node-type-tag">${node.type.toUpperCase().replace('_', ' ')}</div>
        </div>
        <div class="node-pin pin-input-rgb" title="RGB Input"></div>
        <div class="node-pin pin-output-rgb" title="RGB Output"></div>
      `;

      // Event listeners for node
      el.addEventListener('mousedown', (e) => {
        if (e.target.closest('.node-power-btn')) {
          e.stopPropagation();
          this.toggleNodeBypass(node.id);
          return;
        }

        this.selectedNodeId = node.id;
        this.activeDragNode = node;
        this.dragOffset = {
          x: e.clientX - node.x,
          y: e.clientY - node.y
        };
        this.render();
        this.notifyChange();
      });

      this.container.appendChild(el);
    }
  }

  setupListeners() {
    window.addEventListener('mousemove', (e) => {
      if (this.activeDragNode) {
        this.activeDragNode.x = Math.max(20, e.clientX - this.dragOffset.x);
        this.activeDragNode.y = Math.max(20, e.clientY - this.dragOffset.y);
        this.render();
      }
    });

    window.addEventListener('mouseup', () => {
      if (this.activeDragNode) {
        this.activeDragNode = null;
      }
    });

    // Keyboard shortcuts: Ctrl+D for Bypass, Delete/Backspace to remove
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'd' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.toggleNodeBypass();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selectedNodeId) {
          this.deleteSelectedNode();
        }
      }
    });
  }
}
