/**
 * EasyColor - Undo / Redo & State History Manager
 * Tracks parameter states, node graph DAG topology, masks, and connections with full undo/redo stack & UI history drawer.
 */

export class HistoryManager {
  constructor(options = {}) {
    this.maxHistory = options.maxHistory || 60;
    this.onStateRestore = options.onStateRestore || (() => {});
    this.onHistoryChange = options.onHistoryChange || (() => {});

    this.history = [];
    this.currentIndex = -1;
    this.debounceTimer = null;
    this.isRestoring = false;

    this.setupGlobalKeyboardShortcuts();
  }

  setupGlobalKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

      if (cmdOrCtrl && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        this.undo();
      } else if ((cmdOrCtrl && e.shiftKey && (e.key === 'z' || e.key === 'Z')) || (cmdOrCtrl && (e.key === 'y' || e.key === 'Y'))) {
        e.preventDefault();
        this.redo();
      }
    });
  }

  // Push new state onto history stack
  push(actionName, snapshot, debounce = false) {
    if (this.isRestoring) return;

    if (debounce) {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this._executePush(actionName, snapshot);
      }, 350);
    } else {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this._executePush(actionName, snapshot);
    }
  }

  _executePush(actionName, snapshot) {
    // If we've undone steps, truncate future branch
    if (this.currentIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.currentIndex + 1);
    }

    const entry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      action: actionName,
      time: new Date().toLocaleTimeString(),
      snapshot: JSON.parse(JSON.stringify(snapshot))
    };

    this.history.push(entry);

    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    this.currentIndex = this.history.length - 1;
    this.notifyChange();
  }

  canUndo() {
    return this.currentIndex > 0;
  }

  canRedo() {
    return this.currentIndex < this.history.length - 1;
  }

  undo() {
    if (!this.canUndo()) return null;
    this.currentIndex--;
    const entry = this.history[this.currentIndex];
    this.restoreEntry(entry);
    return entry;
  }

  redo() {
    if (!this.canRedo()) return null;
    this.currentIndex++;
    const entry = this.history[this.currentIndex];
    this.restoreEntry(entry);
    return entry;
  }

  jumpToIndex(index) {
    if (index >= 0 && index < this.history.length) {
      this.currentIndex = index;
      const entry = this.history[index];
      this.restoreEntry(entry);
    }
  }

  restoreEntry(entry) {
    if (!entry) return;
    this.isRestoring = true;
    try {
      this.onStateRestore(JSON.parse(JSON.stringify(entry.snapshot)));
      this.notifyChange();
    } finally {
      this.isRestoring = false;
    }
  }

  notifyChange() {
    this.onHistoryChange({
      history: this.history,
      currentIndex: this.currentIndex,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      currentAction: this.history[this.currentIndex]?.action || 'Initial State'
    });
  }
}
