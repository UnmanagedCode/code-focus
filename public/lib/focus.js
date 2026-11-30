// Carries keyboard focus across DOM rebuilds. A node's identity is its card (`data-card` of the closest
// card, '' outside one) plus its first data-* attribute and that attribute's value: one session can sit on
// several cards, so the attribute alone is not unique.

const firstDataAttr = (node) => node.getAttributeNames?.().find((n) => n.startsWith('data-')) ?? null;
const cardOf = (node) => node.closest?.('[data-card]')?.getAttribute('data-card') ?? '';
const TEXT_FIELD = /^(INPUT|TEXTAREA)$/;

function identity(node) {
  const attr = firstDataAttr(node);
  return attr ? { card: cardOf(node), attr, value: node.getAttribute(attr) } : null;
}

/** `${cardId}|${attr}=${value}`, or null for a node without a data-* attribute. */
export function focusKey(node) {
  const id = identity(node);
  return id ? `${id.card}|${id.attr}=${id.value}` : null;
}

function selection(node) {
  try { return { start: node.selectionStart ?? null, end: node.selectionEnd ?? null }; } catch { return { start: null, end: null }; }
}

/**
 * The focused node's identity and caret, when it is inside `scope` and the document has focus.
 * A document without focus yields null, so a background rebuild never pulls focus out of cc's own UI.
 */
export function captureFocus(scope) {
  const doc = scope.ownerDocument;
  const active = doc.activeElement;
  if (!doc.hasFocus() || !active || !scope.contains(active)) return null;
  const id = identity(active);
  return id ? { ...id, key: focusKey(active), ...selection(active) } : null;
}

/**
 * The node matching `attr` (and `value`, and `card` when given) inside `scope`; with `field`, that node's
 * descendant named `field`. Null when absent.
 */
export function findTarget(scope, { card, attr, value, field }) {
  const node = [...scope.querySelectorAll(`[${attr}]`)].find((n) =>
    (value === undefined || n.getAttribute(attr) === value) && (card === undefined || cardOf(n) === card));
  if (!node || !field) return node ?? null;
  return [...node.querySelectorAll('[name]')].find((n) => n.getAttribute('name') === field) ?? null;
}

/** Focuses the node `findTarget` names; a text field gets the caret at its end. Returns the node or null. */
export function focusTarget(scope, target) {
  const node = findTarget(scope, target);
  if (!node) return null;
  node.focus();
  if (TEXT_FIELD.test(node.tagName)) {
    const end = node.value.length;
    try { node.setSelectionRange(end, end); } catch { /* a field type without a selection */ }
  }
  return node;
}

/** Puts focus back on the node `captured` names, with its caret, without scrolling. Returns whether it found one. */
export function restoreFocus(scope, captured) {
  if (!captured) return false;
  const node = findTarget(scope, captured);
  if (!node) return false;
  // The node was focused already: scrolling it into view would undo where the user scrolled its box to.
  node.focus({ preventScroll: true });
  if (captured.start != null) try { node.setSelectionRange(captured.start, captured.end); } catch { /* no selection */ }
  return true;
}
