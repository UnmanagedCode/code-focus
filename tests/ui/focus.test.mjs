import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

// Each test builds its own document; focus.js reads only the nodes it is given.
async function setup() {
  const win = new Window({ url: 'http://localhost/' });
  globalThis.document = win.document;
  const { el } = await import('../../public/lib/dom.js');
  const focus = await import('../../public/lib/focus.js');
  const root = el('main', null);
  win.document.body.appendChild(root);
  // The same session row on two cards, plus a text field outside any card.
  const build = () => {
    while (root.firstChild) root.removeChild(root.firstChild);
    for (const id of ['c1', 'c2']) {
      root.appendChild(el('article', { 'data-card': id },
        el('button', { type: 'button', class: 'row-main', 'data-session-row': 's' }, 'S'),
        el('form', { 'data-add-todo': id }, el('input', { name: 'text' }))));
    }
    root.appendChild(el('input', { 'data-filter': true }));
  };
  build();
  return { win, root, build, ...focus, q: (sel) => root.querySelector(sel) };
}

test('focusKey names a node by its card and first data attribute, so the same session on two cards differs', async () => {
  const s = await setup();
  const [a, b] = s.root.querySelectorAll('[data-session-row]');
  assert.equal(s.focusKey(a), 'c1|data-session-row=s');
  assert.equal(s.focusKey(b), 'c2|data-session-row=s');
  assert.equal(s.focusKey(s.q('[data-filter]')), '|data-filter=');
  assert.equal(s.focusKey(s.q('[name=text]')), null, 'a node without a data attribute has no key');
});

test('captureFocus + restoreFocus land on the rebuilt node of the same card, with its caret', async () => {
  const s = await setup();
  s.root.querySelectorAll('[data-session-row]')[1].focus();
  const captured = s.captureFocus(s.root);
  s.build();
  assert.equal(s.restoreFocus(s.root, captured), true);
  assert.ok(s.win.document.activeElement === s.root.querySelectorAll('[data-session-row]')[1], 'card c2’s row, not c1’s');

  const filter = s.q('[data-filter]');
  filter.value = 'abcdef';
  filter.focus();
  filter.setSelectionRange(1, 3);
  const caret = s.captureFocus(s.root);
  s.build();
  s.q('[data-filter]').value = 'abcdef';
  s.restoreFocus(s.root, caret);
  assert.deepEqual([s.q('[data-filter]').selectionStart, s.q('[data-filter]').selectionEnd], [1, 3]);
});

test('captureFocus yields null when the document has no focus or focus is outside the scope', async () => {
  const s = await setup();
  s.q('[data-session-row]').focus();
  s.win.document.hasFocus = () => false;
  assert.equal(s.captureFocus(s.root), null);
  s.win.document.hasFocus = () => true;
  assert.equal(s.captureFocus(s.root.querySelector('[data-card="c2"]')), null, 'focus is on c1, outside the c2 scope');
  assert.equal(s.restoreFocus(s.root, null), false);
});

test('focusTarget focuses a named field inside the matched node with the caret at its end; a missing target is null', async () => {
  const s = await setup();
  const input = s.root.querySelector('[data-add-todo="c2"] [name=text]');
  input.value = 'hello';
  const node = s.focusTarget(s.root, { attr: 'data-add-todo', value: 'c2', field: 'text' });
  assert.ok(node === input && s.win.document.activeElement === input);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [5, 5]);
  assert.equal(s.focusTarget(s.root, { attr: 'data-add-todo', value: 'nope' }), null);
});

test('restoreFocus does not scroll the restored node into view; focusTarget (an explicit move) may', async () => {
  const s = await setup();
  const calls = [];
  const original = s.win.HTMLElement.prototype.focus;
  s.win.HTMLElement.prototype.focus = function (opts) { calls.push(opts ?? null); return original.call(this, opts); };
  s.q('[data-session-row]').focus();
  const captured = s.captureFocus(s.root);
  s.build();
  calls.length = 0;
  s.restoreFocus(s.root, captured);
  assert.deepEqual(calls, [{ preventScroll: true }]);
  calls.length = 0;
  s.focusTarget(s.root, { attr: 'data-filter' });
  assert.deepEqual(calls, [null]);
});
