/**
 * EasyColor - Shared keyboard guard.
 *
 * Three separate global `keydown` listeners existed (app.js, node-graph.js,
 * direct-grader.js), each with its own copy of the same guard, and each copy
 * was wrong in the same two ways:
 *
 *   1. It only checked for INPUT and TEXTAREA, so pressing Space while a
 *      <select> had focus toggled video playback instead of opening the
 *      dropdown. The UI has more than twenty selects.
 *   2. It ignored modifiers entirely, so the single-letter tool shortcuts
 *      matched Ctrl+C, Ctrl+S, Ctrl+W, Ctrl+T, Ctrl+E and Ctrl+H and then
 *      called preventDefault() on them. Copy was broken app-wide.
 *
 * The guard now lives here, once, and every listener uses it.
 */

/**
 * True when a keystroke belongs to the page rather than to a shortcut.
 *
 * @param {KeyboardEvent} e
 * @param {{allowModifiers?: boolean}} [options] - Set allowModifiers for
 *   handlers that deliberately bind a modifier combination (undo, redo,
 *   node bypass). Leave it off for bare-letter shortcuts.
 */
export function shouldIgnoreKeyEvent(e, options = {}) {
  const { allowModifiers = false } = options;

  // A shortcut must never fire while the user is typing.
  const target = e.target;
  if (target) {
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
      return true;
    }
    if (target.isContentEditable) {
      return true;
    }
  }

  // A modal owns the keyboard while it is open, so Space does not scrub the
  // clip behind a dialog the user is reading.
  const overlay = document.getElementById('modal-overlay');
  if (overlay && overlay.classList.contains('active')) {
    return true;
  }

  // Leave the browser's and the OS's own combinations alone.
  if (!allowModifiers && (e.ctrlKey || e.metaKey || e.altKey)) {
    return true;
  }

  return false;
}

/**
 * True when the event is the platform's "primary" modifier: Cmd on macOS,
 * Ctrl everywhere else.
 *
 * @param {KeyboardEvent} e
 */
export function isPrimaryModifier(e) {
  return e.ctrlKey || e.metaKey;
}
