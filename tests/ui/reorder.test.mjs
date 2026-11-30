import test from 'node:test';
import assert from 'node:assert/strict';
import { EVIL } from '../helpers/fixtures.mjs';
import { row, card, view, flush, boot, q, qa } from '../helpers/ui.mjs';
import { slotFor, keyTarget, DRAG_SLOP } from '../../public/render/reorder.js';

const cardsOf = (...ids) => ids.map((id) => card({ id, title: `Title ${id}` }));
const order = (s) => qa(s, '[data-card]').map((n) => n.getAttribute('data-card'));
const grip = (s, id) => q(s, `[data-card="${id}"] [data-move]`);
const holdViews = (s) => { let open; s.state.gate = new Promise((r) => { open = r; }); return () => { s.state.gate = null; open(); }; };

// A fake server: a move permutes `state.view.cards` the way POST …/move does.
function moveOn(s, status = 204) {
  return (method, path, body) => {
    const id = path.match(/^api\/cards\/([^/]+)\/move$/)?.[1];
    if (!id) return { ok: true, status: 200, body: {} };
    if (status !== 204) return { ok: false, status, body: { error: 'That card is gone', code: 'ANCHOR_UNKNOWN' } };
    const list = s.state.view.cards;
    const [moved] = list.splice(list.findIndex((c) => c.id === id), 1);
    list.splice(body.before === null ? list.length : list.findIndex((c) => c.id === body.before), 0, moved);
    return { ok: true, status: 204, body: null };
  };
}
async function bootCards(ids, { status } = {}) {
  let s;
  const send = (...a) => moveOn(s, status)(...a);
  s = await boot({ view: view(cardsOf(...ids)), send });
  return s;
}
const key = (s, id, k) => {
  const e = new s.win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  grip(s, id).dispatchEvent(e);
  return e;
};
const pointer = (s, target, type, clientY, extra = {}) =>
  target.dispatchEvent(new s.win.PointerEvent(type, { isPrimary: true, button: 0, pointerId: 1, clientY, bubbles: true, cancelable: true, ...extra }));
// Cards 100px tall with 100px of gap-free layout: card i spans [i*100, i*100+100).
function layout(s) {
  qa(s, '[data-card]').forEach((n, i) => { n.getBoundingClientRect = () => ({ top: i * 100 + 100, height: 100, bottom: i * 100 + 200 }); });
}

test('slotFor picks the first card whose midpoint is below the pointer, skips the dragged card, and marks no slot at the card\'s own place', () => {
  const items = [{ id: 'a', top: 0, height: 100 }, { id: 'b', top: 100, height: 100 }, { id: 'c', top: 200, height: 100 }];
  assert.deepEqual(slotFor(items, 10, 'c'), { before: 'a', mark: { id: 'a', side: 'before' } });
  assert.deepEqual(slotFor(items, 140, 'c'), { before: 'b', mark: { id: 'b', side: 'before' } });
  assert.deepEqual(slotFor(items, 160, 'a'), { before: 'c', mark: { id: 'c', side: 'before' } }, 'b midpoint 150 < 160: skip it');
  assert.deepEqual(slotFor(items, 290, 'a'), { before: null, mark: { id: 'c', side: 'after' } }, 'past every midpoint: the end');
  assert.deepEqual(slotFor(items, 120, 'b'), { before: 'c', mark: null }, 'the dragged card\'s own place');
  assert.deepEqual(slotFor(items, 10, 'a'), { before: 'b', mark: null });
  assert.deepEqual(slotFor(items, 290, 'c'), { before: null, mark: null }, 'last card dragged to the end');
});

test('keyTarget maps ArrowUp/ArrowDown/Home/End to the right anchor and gives nothing at the ends or for other keys', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.equal(keyTarget(ids, 'c', 'ArrowUp'), 'b');
  assert.equal(keyTarget(ids, 'a', 'ArrowDown'), 'c');
  assert.equal(keyTarget(ids, 'c', 'ArrowDown'), null, 'to the very end');
  assert.equal(keyTarget(ids, 'c', 'Home'), 'a');
  assert.equal(keyTarget(ids, 'b', 'End'), null);
  assert.equal(keyTarget(ids, 'a', 'ArrowUp'), undefined);
  assert.equal(keyTarget(ids, 'a', 'Home'), undefined);
  assert.equal(keyTarget(ids, 'd', 'ArrowDown'), undefined);
  assert.equal(keyTarget(ids, 'd', 'End'), undefined);
  assert.equal(keyTarget(ids, 'b', 'Enter'), undefined);
  assert.equal(keyTarget(ids, 'zzz', 'ArrowUp'), undefined);
});

test('each card head has a move grip; it is disabled while the filter has text or with a single card, and enabled when the filter clears', async () => {
  const s = await bootCards(['A', 'B']);
  assert.deepEqual(qa(s, '[data-card]').map((n) => n.querySelectorAll('.card-head [data-move]').length), [1, 1]);
  assert.equal(grip(s, 'A').disabled, false);
  const filter = q(s, '[data-filter]');
  filter.value = 'Title A';
  filter.dispatchEvent(new s.win.Event('input'));
  assert.deepEqual(qa(s, '[data-move]').map((g) => g.disabled), [true, true]);
  await s.tick();
  assert.deepEqual(qa(s, '[data-move]').map((g) => g.disabled), [true, true], 'still disabled after a rebuild');
  filter.value = '';
  filter.dispatchEvent(new s.win.Event('input'));
  assert.deepEqual(qa(s, '[data-move]').map((g) => g.disabled), [false, false]);
  const one = await bootCards(['A']);
  assert.equal(grip(one, 'A').disabled, true);
});

test('ArrowDown on a grip sends POST …/move with the next-but-one card as before, reorders the list before the view read returns, and leaves focus on that card\'s grip after the change lands and through a poll tick', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const release = holdViews(s);
  grip(s, 'A').focus();
  const e = key(s, 'A', 'ArrowDown');
  assert.equal(e.defaultPrevented, true);
  await flush();
  assert.deepEqual(s.sent, [{ method: 'POST', path: 'api/cards/A/move', body: { before: 'C' } }]);
  assert.deepEqual(order(s), ['B', 'A', 'C'], 'moved before the view read returned');
  assert.equal(s.win.document.activeElement, grip(s, 'A'));
  release();
  await flush();
  assert.deepEqual(order(s), ['B', 'A', 'C']);
  assert.equal(s.win.document.activeElement, grip(s, 'A'), 'focus stays on the moved card\'s grip');
  await s.tick();
  assert.equal(s.win.document.activeElement, grip(s, 'A'), 'and through a poll tick');
});

test('ArrowUp, Home and End send their anchors; ArrowUp on the first card and End on the last send nothing', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  key(s, 'C', 'ArrowUp');
  await flush();
  assert.deepEqual(s.sent.pop(), { method: 'POST', path: 'api/cards/C/move', body: { before: 'B' } });
  assert.deepEqual(order(s), ['A', 'C', 'B']);
  key(s, 'B', 'Home');
  await flush();
  assert.deepEqual(s.sent.pop(), { method: 'POST', path: 'api/cards/B/move', body: { before: 'A' } });
  key(s, 'B', 'End');
  await flush();
  assert.deepEqual(s.sent.pop().body, { before: null });
  s.sent.length = 0;
  const first = order(s)[0];
  const last = order(s)[2];
  assert.equal(key(s, first, 'ArrowUp').defaultPrevented, false, 'the key keeps its default at an end');
  key(s, last, 'End');
  key(s, last, 'ArrowDown');
  key(s, first, 'Home');
  await flush();
  assert.deepEqual(s.sent, []);
});

test('a key press while a change is in flight sends nothing and leaves the order', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const release = holdViews(s);
  key(s, 'A', 'ArrowDown');
  await flush();
  const shown = order(s);
  key(s, 'C', 'Home');
  key(s, 'B', 'End');
  await flush();
  assert.equal(s.sent.length, 1);
  assert.deepEqual(order(s), shown);
  release();
  await flush();
  assert.deepEqual(order(s), ['B', 'A', 'C']);
});

test('a refused move (409) shows the error and puts the server\'s order back', async () => {
  const s = await bootCards(['A', 'B', 'C'], { status: 409 });
  key(s, 'A', 'ArrowDown');
  await flush();
  assert.deepEqual(order(s), ['A', 'B', 'C'], 'the optimistic move is undone');
  assert.match(q(s, '[data-banner]').textContent, /gone/);
  assert.equal(q(s, '[data-banner]').getAttribute('data-tone'), 'error');
  assert.equal(s.win.document.activeElement, grip(s, 'A'));
  key(s, 'B', 'End');
  await flush();
  assert.equal(s.sent.length, 2, 'the lock was released');
});

test('a pointer drag past a card\'s midpoint marks the drop slot, a drop sends the move, and the indicator and dimming clear', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  layout(s);
  const g = grip(s, 'C');
  pointer(s, g, 'pointerdown', 350);
  pointer(s, g, 'pointermove', 250);
  assert.equal(q(s, '[data-card="C"]').hasAttribute('data-dragging'), true);
  pointer(s, g, 'pointermove', 140); // above B's midpoint (250), below A's (150)? A spans 100-200: midpoint 150
  assert.equal(q(s, '[data-card="A"]').getAttribute('data-drop'), 'before');
  assert.equal(qa(s, '[data-drop]').length, 1);
  assert.deepEqual(s.sent, [], 'nothing is sent until the drop');
  pointer(s, g, 'pointerup', 140);
  await flush();
  assert.deepEqual(s.sent, [{ method: 'POST', path: 'api/cards/C/move', body: { before: 'A' } }]);
  assert.deepEqual(order(s), ['C', 'A', 'B']);
  assert.equal(qa(s, '[data-drop], [data-dragging]').length, 0);
});

test('a pointer that moves less than the drag threshold starts no drag; a drag back to its own slot, pointercancel and Esc send nothing', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  layout(s);
  const g = grip(s, 'B');
  pointer(s, g, 'pointerdown', 250);
  pointer(s, g, 'pointermove', 250 - DRAG_SLOP);
  assert.equal(qa(s, '[data-dragging], [data-drop]').length, 0, 'within the slop');
  pointer(s, g, 'pointerup', 250 - DRAG_SLOP);

  pointer(s, g, 'pointerdown', 250);
  pointer(s, g, 'pointermove', 350);
  pointer(s, g, 'pointermove', 250); // B's own slot
  assert.equal(qa(s, '[data-drop]').length, 0);
  pointer(s, g, 'pointerup', 250);

  pointer(s, g, 'pointerdown', 250);
  pointer(s, g, 'pointermove', 120);
  assert.equal(qa(s, '[data-drop]').length, 1);
  pointer(s, g, 'pointercancel', 120);
  assert.equal(qa(s, '[data-drop], [data-dragging]').length, 0);
  pointer(s, g, 'pointerup', 120);

  pointer(s, g, 'pointerdown', 250);
  pointer(s, g, 'pointermove', 120);
  g.dispatchEvent(new s.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(qa(s, '[data-drop], [data-dragging]').length, 0);
  pointer(s, g, 'pointerup', 120);
  await flush();
  assert.deepEqual(s.sent, []);
  assert.deepEqual(order(s), ['A', 'B', 'C']);
});

test('a poll that changes card data during a drag defers the card rebuild until the drag ends; session sections still refresh', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  layout(s);
  const g = grip(s, 'C');
  const nodeA = q(s, '[data-card="A"]');
  pointer(s, g, 'pointerdown', 350);
  pointer(s, g, 'pointermove', 250);
  s.state.view = view([card({ id: 'A', title: 'Renamed' }), ...cardsOf('B', 'C')]);
  s.state.view.cards[0].groups = [{ key: 'running', heading: 'Running', rows: [row('x', 'Fresh')] }];
  await s.tick();
  assert.equal(q(s, '[data-card="A"]'), nodeA, 'the card nodes survived');
  assert.equal(q(s, '[data-card="A"] h2').textContent, 'Title A', 'card data not rebuilt mid-drag');
  assert.ok(q(s, '[data-session-row="x"]'), 'the sessions section refreshed');
  assert.equal(q(s, '[data-card="C"]').hasAttribute('data-dragging'), true);
  pointer(s, g, 'pointercancel', 250);
  await flush();
  assert.equal(q(s, '[data-card="A"] h2').textContent, 'Renamed', 'rebuilt when the drag ended');
});

test('a move keeps collapsed cards, folded groups, a strip\'s scroll and a draft typed in another card\'s edit form', async () => {
  const groups = [{ key: 'running', heading: 'Running', rows: [row('x', 'X')] }];
  let s;
  s = await boot({ view: view([card({ id: 'A', groups }), card({ id: 'B', groups }), card({ id: 'C' })]), send: (...a) => moveOn(s)(...a) });
  q(s, '[data-card="A"] [data-toggle]').click();
  q(s, '[data-card="B"] [data-group-toggle]').click();
  q(s, '[data-card="B"] .strip').scrollTop = 80;
  q(s, '[data-edit="C"]').click();
  const input = q(s, '[data-edit-card="C"] input');
  input.value = 'half typed';
  key(s, 'A', 'ArrowDown');
  await flush();
  assert.deepEqual(order(s), ['B', 'A', 'C']);
  assert.equal(q(s, '[data-card="A"]').getAttribute('data-collapsed'), 'true');
  assert.equal(q(s, '[data-card="B"] .strip').scrollTop, 80);
  assert.equal(q(s, '[data-edit-card="C"] input').value, 'half typed');
  assert.equal(q(s, '[data-card="B"] [data-group-toggle]').getAttribute('aria-expanded'), 'false', 'B\'s folded group stays folded');
});

test('a successful move announces the new position in the live region', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  assert.equal(q(s, '[data-announce]').textContent, '');
  key(s, 'A', 'End');
  await flush();
  const text = q(s, '[data-announce]').textContent;
  assert.match(text, /3/);
  assert.match(text, /\b3\b.*\b3\b/, 'position and total');
  assert.equal(q(s, '[data-announce]').getAttribute('aria-live'), 'polite');
});

test('card text never reaches the grip: a hostile title appears in no [data-move] attribute value', async () => {
  for (const evil of EVIL) {
    const s = await boot({ view: view([card({ id: 'A', title: evil }), card({ id: 'B', title: evil })]) });
    for (const g of qa(s, '[data-move]')) {
      for (const a of g.getAttributeNames()) assert.ok(!g.getAttribute(a).includes(evil) || evil === '', `${a} carries card text`);
      assert.match(g.getAttribute('data-move'), /^[AB]$/);
    }
  }
});

const dragOverFirst = (s, id = 'C') => {
  layout(s);
  const g = grip(s, id);
  pointer(s, g, 'pointerdown', 350);
  pointer(s, g, 'pointermove', 250);
  pointer(s, g, 'pointermove', 140);
  return g;
};

test('lostpointercapture mid-drag cleans up and sends nothing, even when the pointer is released afterwards', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const g = dragOverFirst(s);
  assert.equal(q(s, '[data-card="A"]').getAttribute('data-drop'), 'before');
  pointer(s, g, 'lostpointercapture', 140);
  assert.equal(qa(s, '[data-drop], [data-dragging]').length, 0, 'indicator and dimming cleared at once');
  pointer(s, g, 'pointerup', 140);
  await flush();
  assert.deepEqual(s.sent, []);
  assert.deepEqual(order(s), ['A', 'B', 'C']);
});

test('an unchanged poll after a data-changing poll mid-drag does not rebuild the list: the drag survives and its drop sends the move', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const original = s.state.view;
  const g = dragOverFirst(s);
  const nodeA = q(s, '[data-card="A"]');
  s.state.view = view([card({ id: 'A', title: 'Renamed' }), ...cardsOf('B', 'C')]);
  await s.tick(); // deferred
  s.state.view = original; // the signature matches the last render again
  await s.tick();
  assert.equal(q(s, '[data-card="A"]'), nodeA, 'no rebuild mid-drag');
  assert.ok(g.isConnected, 'the grip being dragged is still attached');
  assert.equal(q(s, '[data-card="C"]').hasAttribute('data-dragging'), true);
  pointer(s, g, 'pointerup', 140);
  await flush();
  assert.deepEqual(s.sent, [{ method: 'POST', path: 'api/cards/C/move', body: { before: 'A' } }]);
  assert.deepEqual(order(s), ['C', 'A', 'B']);
});

test('a drop after a deferring poll shows the move, not the deferred pre-move view, until the move\'s own view read lands', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const g = dragOverFirst(s);
  s.state.view = view([card({ id: 'A', title: 'Renamed' }), ...cardsOf('B', 'C')]);
  await s.tick(); // deferred: A's new title is held back
  const release = holdViews(s);
  pointer(s, g, 'pointerup', 140);
  await flush();
  assert.deepEqual(order(s), ['C', 'A', 'B'], 'the optimistic order is not overwritten by the old view');
  assert.equal(q(s, '[data-card="A"] h2').textContent, 'Title A', 'the deferred rebuild waits for the move\'s refresh');
  assert.equal(s.win.document.activeElement, grip(s, 'C'));
  release();
  await flush();
  assert.deepEqual(order(s), ['C', 'A', 'B']);
  assert.equal(q(s, '[data-card="A"] h2').textContent, 'Renamed');
});

test('a pointer press on a grip while a change is in flight starts no drag', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const release = holdViews(s);
  key(s, 'A', 'ArrowDown');
  await flush();
  layout(s);
  const g = grip(s, 'C');
  pointer(s, g, 'pointerdown', 350);
  pointer(s, g, 'pointermove', 250);
  pointer(s, g, 'pointermove', 120);
  assert.equal(qa(s, '[data-drop], [data-dragging]').length, 0);
  pointer(s, g, 'pointerup', 120);
  release();
  await flush();
  assert.equal(s.sent.length, 1);
});

test('a drop while a change started mid-drag is in flight sends nothing and does not move the card on screen', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  const g = dragOverFirst(s);
  const release = holdViews(s);
  key(s, 'A', 'ArrowDown'); // a key on another grip starts a change during the drag
  await flush();
  assert.deepEqual(order(s), ['B', 'A', 'C']);
  pointer(s, g, 'pointerup', 140);
  await flush();
  assert.equal(s.sent.length, 1, 'only the key\'s move was sent');
  assert.deepEqual(order(s), ['B', 'A', 'C'], 'the drop did not rearrange the list');
  release();
  await flush();
  assert.deepEqual(order(s), ['B', 'A', 'C']);
});

test('no position is announced when the move was written but the view read failed', async () => {
  const s = await bootCards(['A', 'B', 'C']);
  s.state.viewOk = false;
  key(s, 'A', 'End');
  await flush();
  assert.equal(s.sent.length, 1);
  assert.equal(q(s, '[data-announce]').textContent, '');
  assert.match(q(s, '[data-banner]').textContent, /unreachable/);
});
