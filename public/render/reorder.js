// Card order by pointer and keyboard. The grip is the only handle; the order itself is owned by the server.
import { el, icon } from '../lib/dom.js';

export const DRAG_SLOP = 4; // px the pointer must travel before a press becomes a drag
export const EDGE_PX = 48; // px from the header's bottom or the viewport's bottom that auto-scrolls
export const SCROLL_STEP = 12; // px per animation frame while auto-scrolling

const GRIP_TITLE = 'Drag, or use ↑ ↓ Home End, to move';
const FILTER_TITLE = 'Clear the filter to move cards';

/**
 * Where a drag at `y` would drop. `items` are the visible cards in DOM order ({id, top, height}).
 * `before` is the first other card whose midpoint is below `y` (null: the end); `mark` is the card showing the
 * indicator, or null when that slot is the dragged card's own place.
 */
export function slotFor(items, y, dragId) {
  const others = items.filter((i) => i.id !== dragId);
  const target = others.find((i) => i.top + i.height / 2 > y);
  const before = target ? target.id : null;
  const at = items.findIndex((i) => i.id === dragId);
  const next = at >= 0 ? items.slice(at + 1).find((i) => i.id !== dragId) : undefined;
  if ((next ? next.id : null) === before) return { before, mark: null };
  if (target) return { before, mark: { id: target.id, side: 'before' } };
  return { before, mark: { id: others[others.length - 1].id, side: 'after' } };
}

/** The `before` value for `key` on card `id` within the full order `ids`; undefined for other keys and no-ops. */
export function keyTarget(ids, id, key) {
  const i = ids.indexOf(id);
  if (i < 0) return undefined;
  const last = i === ids.length - 1;
  if (key === 'ArrowUp') return i > 0 ? ids[i - 1] : undefined;
  if (key === 'ArrowDown') return last ? undefined : (ids[i + 2] ?? null);
  if (key === 'Home') return i > 0 ? ids[0] : undefined;
  if (key === 'End') return last ? undefined : null;
  return undefined;
}

/** Enables or disables every grip under `list`; `filtered` explains why in the tooltip. */
export function syncGrips(list, { movable, filtered }) {
  for (const grip of list.querySelectorAll('[data-move]')) {
    grip.disabled = !movable;
    grip.setAttribute('title', filtered ? FILTER_TITLE : GRIP_TITLE);
  }
}

/**
 * `list` holds the `[data-card]` nodes, `head` is the sticky header (the top auto-scroll edge), `enabled()` says
 * whether a move may start, `move(id, before)` sends one, and `onEnd(sent)` runs after every press ends.
 */
export function createReorder({ list, head, enabled, move, onEnd }) {
  const win = () => document.defaultView;
  let drag = null; // { id, grip, card, startY, y, started, mark, before, raf }

  const cardNodes = () => [...list.querySelectorAll('[data-card]')];
  const idOf = (node) => node.getAttribute('data-card');

  function setMark(next) {
    if (drag.mark) drag.mark.node.removeAttribute('data-drop');
    drag.mark = null;
    if (!next) return;
    const node = cardNodes().find((n) => idOf(n) === next.id);
    if (!node) return;
    node.setAttribute('data-drop', next.side);
    drag.mark = { node };
  }

  function update() {
    const items = cardNodes().filter((n) => !n.hidden).map((n) => {
      const r = n.getBoundingClientRect();
      return { id: idOf(n), top: r.top, height: r.height };
    });
    const slot = slotFor(items, drag.y, drag.id);
    drag.before = slot.before;
    drag.noop = !slot.mark;
    setMark(slot.mark);
  }

  const edge = (y) => {
    if (y < head.getBoundingClientRect().bottom + EDGE_PX) return -1;
    if (y > win().innerHeight - EDGE_PX) return 1;
    return 0;
  };
  function scrollLoop() {
    if (!drag?.started) return;
    const dir = edge(drag.y);
    if (!dir) { drag.raf = 0; return; }
    win().scrollBy(0, dir * SCROLL_STEP);
    update();
    drag.raf = win().requestAnimationFrame(scrollLoop);
  }

  function finish(send) {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.raf) win().cancelAnimationFrame(d.raf);
    d.card?.removeAttribute('data-dragging');
    for (const n of cardNodes()) n.removeAttribute('data-drop');
    const sent = send && d.started && !d.noop;
    if (sent) move(d.id, d.before);
    onEnd(sent);
  }

  function onPointerMove(e) {
    if (!drag || !e.isPrimary) return;
    drag.y = e.clientY;
    if (!drag.started) {
      if (Math.abs(e.clientY - drag.startY) <= DRAG_SLOP) return;
      drag.started = true;
      drag.card?.setAttribute('data-dragging', '');
    }
    update();
    if (!drag.raf && edge(drag.y)) drag.raf = win().requestAnimationFrame(scrollLoop);
  }

  function handle(cardId) {
    const grip = el('button', {
      type: 'button', 'data-move': cardId, class: 'btn btn-ghost btn-icon-sm card-grip', 'aria-label': 'Move card',
      title: GRIP_TITLE, 'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
    }, icon('grip-vertical'));

    grip.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0 || grip.disabled || !enabled()) return;
      e.preventDefault(); // no text selection while dragging
      grip.focus({ preventScroll: true });
      try { grip.setPointerCapture(e.pointerId); } catch { /* the pointer is gone, or capture is unsupported */ }
      drag = { id: cardId, grip, card: grip.closest('[data-card]'), startY: e.clientY, y: e.clientY, started: false, mark: null, before: null, noop: true, raf: 0 };
    });
    grip.addEventListener('pointermove', onPointerMove);
    grip.addEventListener('pointerup', (e) => { if (e.isPrimary) finish(true); });
    grip.addEventListener('pointercancel', () => finish(false));
    grip.addEventListener('lostpointercapture', () => finish(false));

    grip.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drag) { e.preventDefault(); finish(false); return; }
      const ids = cardNodes().map(idOf);
      const before = keyTarget(ids, cardId, e.key);
      if (before === undefined) return;
      e.preventDefault();
      if (enabled()) move(cardId, before);
    });
    return grip;
  }

  return { handle, active: () => !!drag?.started };
}
