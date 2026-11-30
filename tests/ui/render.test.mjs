import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { EVIL } from '../helpers/fixtures.mjs';

// Each test gets its own happy-dom window; the modules read the global `document`.
function setup({ bridge, view, picker, send } = {}) {
  const win = new Window({ url: 'http://localhost/plugins/code-focus/' });
  globalThis.document = win.document;
  globalThis.FormData = win.FormData;
  const root = win.document.createElement('main');
  win.document.body.appendChild(root);
  const sent = [];
  // gate: a promise `api/view` reads wait on; viewOk: false makes them fail.
  const state = { view, picker, gate: null, viewOk: true };
  const api = {
    getJson: async (p) => {
      if (p === 'api/view' && state.gate) await state.gate;
      if (p === 'api/view' && !state.viewOk) return { ok: false, status: 502, body: null };
      return { ok: true, status: 200, body: p === 'api/view' ? state.view : state.picker };
    },
    send: async (method, path, body) => { sent.push({ method, path, body }); return send ? send(method, path, body) : { ok: true, status: 200, body: {} }; },
  };
  let queued = null;
  const schedule = (fn) => { queued = fn; };
  return { win, root, sent, state, api, bridge, schedule, tick: async () => { const f = queued; queued = null; await f(); }, mountArgs: { api, bridge, schedule } };
}
const row = (sessionId, label, reason = 'working', unread = false) => ({ sessionId, label, reason, unread });
const card = (over = {}) => ({ id: 'c1', title: 'Card', description: '', todos: [], attached: [], groups: [], ...over });
const view = (cards, cc = { ok: true }) => ({ cc, cards });
const flush = () => new Promise((r) => setTimeout(r, 0));
async function boot(opts) {
  const { mount } = await import('../../public/app.js');
  const s = setup(opts);
  const app = mount(s.root, s.mountArgs);
  await app.start();
  return { ...s, app };
}
const q = (s, sel) => s.root.querySelector(sel);
const qa = (s, sel) => [...s.root.querySelectorAll(sel)];

test('untrusted text is inert: hostile card, description, todo and session text renders as literal text with no injected elements or attributes', async () => {
  for (const evil of EVIL) {
    const c = card({
      title: evil, description: evil, todos: [{ id: 't', text: evil, done: false }],
      attached: [{ sessionId: 's', label: evil }],
      groups: [{ key: 'waiting', heading: 'Waiting on you', rows: [row('s', evil, evil)] }],
    });
    const s = await boot({ bridge: { openSession: async () => ({ ok: true }) }, view: view([c]), picker: { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('s', evil)] }] } });
    await s.root.querySelector('[data-attach]').click();
    await flush();
    assert.equal(q(s, 'h2').textContent, evil);
    assert.equal(q(s, '.description').textContent, evil);
    assert.equal(q(s, '.todo-text').textContent, evil);
    assert.equal(q(s, '[data-session-row] .label').textContent, evil);
    assert.equal(q(s, '[data-pick] .label').textContent, evil);
    assert.match(q(s, '[data-pick]').textContent, /Attached$/, 'the attached picker entry');
    assert.equal(q(s, '[data-badge="waiting"]').textContent, '1 waiting');
    assert.equal(q(s, '[data-badge="todos"]').textContent, '0/1');
    assert.equal(q(s, '[data-summary]').textContent, '1 card · 1 waiting on you');
    assert.equal(qa(s, 'img, script, iframe, link').length, 0);
    for (const n of qa(s, '*')) {
      for (const a of n.getAttributeNames()) assert.doesNotMatch(a, /^(on|href|src|style)/i, `${n.tagName} ${a}`);
    }
  }
});

test('dom.el refuses on* handlers, style, href, src and script/img/iframe elements', async () => {
  globalThis.document = new Window().document;
  const { el } = await import('../../public/lib/dom.js');
  for (const a of ['onclick', 'onerror', 'style', 'href', 'src', 'xlink:href']) assert.throws(() => el('div', { [a]: 'x' }), /not allowed/, a);
  for (const t of ['script', 'img', 'iframe', 'link', 'base', 'object']) assert.throws(() => el(t), /not allowed/, t);
  assert.equal(el('div', null, '<b>x</b>').textContent, '<b>x</b>');
});

test('group headings render in the given order with their counts, and an empty card shows no group', async () => {
  const groups = [
    { key: 'waiting', heading: 'Waiting on you', rows: [row('a', 'A')] },
    { key: 'running', heading: 'Running', rows: [row('b', 'B'), row('c', 'C')] },
    { key: 'inactive', heading: 'Inactive', rows: [row('d', 'D', 'archived')] },
  ];
  const s = await boot({ view: view([card({ groups }), card({ id: 'c2', groups: [] })]) });
  assert.deepEqual(qa(s, '[data-card="c1"] .group-head').map((h) => h.textContent), ['Waiting on you (1)', 'Running (2)', 'Inactive (1)']);
  assert.equal(qa(s, '[data-card="c2"] .group-head').length, 0);
});

test('clicking a session row calls bridge.openSession with its session id, for live and inactive rows', async () => {
  const opened = [];
  const groups = [{ key: 'running', heading: 'Running', rows: [row('live1', 'L')] }, { key: 'inactive', heading: 'Inactive', rows: [row('gone1', 'G', 'archived')] }];
  const s = await boot({ bridge: { openSession: async (sid) => { opened.push(sid); return { ok: true, live: true }; } }, view: view([card({ groups })]) });
  q(s, '[data-session-row="live1"]').click();
  q(s, '[data-session-row="gone1"]').click();
  await flush();
  assert.deepEqual(opened, ['live1', 'gone1']);
  assert.equal(q(s, '[data-session-row="live1"]').getAttribute('aria-label'), 'L — working');
});

test('a refusal shows its code under that row only, survives a poll tick, and a later success clears it', async () => {
  let ok = false;
  const groups = [{ key: 'inactive', heading: 'Inactive', rows: [row('x', 'X', 'not found'), row('y', 'Y', 'ended')] }];
  const s = await boot({ bridge: { openSession: async () => (ok ? { ok: true } : { ok: false, code: 'SESSION_UNKNOWN' }) }, view: view([card({ groups })]) });
  q(s, '[data-session-row="x"]').click();
  await flush();
  const refusals = () => qa(s, '[data-refusal]');
  assert.equal(refusals().length, 1);
  assert.match(refusals()[0].textContent, /SESSION_UNKNOWN/);
  assert.ok(refusals()[0].closest('li').querySelector('[data-session-row="x"]'), 'under the refused row');
  await s.tick();
  assert.equal(refusals().length, 1, 'survives a poll re-render');
  ok = true;
  q(s, '[data-session-row="x"]').click();
  await flush();
  assert.equal(refusals().length, 0);
});

test('a thrown openSession reads as a refusal rather than breaking the page', async () => {
  const s = await boot({ bridge: { openSession: async () => { throw new Error('gone'); } }, view: view([card({ groups: [{ key: 'running', heading: 'Running', rows: [row('x', 'X')] }] })]) });
  q(s, '[data-session-row="x"]').click();
  await flush();
  assert.match(q(s, '[data-refusal]').textContent, /refused/);
});

test('standalone (no bridge): rows are not buttons and clicking calls nothing', async () => {
  const s = await boot({ view: view([card({ groups: [{ key: 'running', heading: 'Running', rows: [row('x', 'X')] }] })]) });
  const r = q(s, '[data-session-row="x"]');
  assert.notEqual(r.tagName, 'BUTTON');
  r.click();
  await flush();
  assert.equal(qa(s, '[data-refusal]').length, 0);
  assert.equal(s.sent.length, 0);
  assert.ok(q(s, '[data-detach="x"]'), 'detach still works standalone');
});

test('a ticked todo renders checked and stays listed; ticking sends done:true as JSON', async () => {
  const c = card({ todos: [{ id: 't1', text: 'one', done: true }, { id: 't2', text: 'two', done: false }] });
  const s = await boot({ view: view([c]) });
  const items = qa(s, '.todo');
  assert.equal(items.length, 2);
  assert.equal(items[0].getAttribute('data-done'), 'true');
  assert.equal(items[0].querySelector('input').checked, true);
  const box = items[1].querySelector('input');
  box.checked = true;
  box.dispatchEvent(new s.win.Event('change'));
  await flush();
  assert.deepEqual(s.sent, [{ method: 'PATCH', path: 'api/cards/c1/todos/t2', body: { done: true } }]);
});

test('the picker lists the given entries, disables those already attached, and attaching posts the session id', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('have', 'Have'), row('new', 'New')] }] };
  const s = await boot({ view: view([card({ attached: [{ sessionId: 'have', label: 'Have' }] })]), picker: pk });
  q(s, '[data-attach]').click();
  await flush();
  assert.equal(q(s, '[data-pick="have"]').hasAttribute('disabled'), true);
  assert.match(q(s, '[data-picker]').textContent, /Attached/);
  assert.equal(q(s, '[data-pick="new"]').hasAttribute('disabled'), false);
  q(s, '[data-pick="new"]').click();
  await flush();
  assert.deepEqual(s.sent, [{ method: 'POST', path: 'api/cards/c1/sessions', body: { sessionId: 'new' } }]);
  assert.equal(q(s, '[data-picker]'), null, 'closed after attaching');
});

test('the picker closes on Close; with cc down it says so instead of listing', async () => {
  const s = await boot({ view: view([card()]), picker: { cc: { ok: false, error: 'down' }, groups: [] } });
  q(s, '[data-attach]').click();
  await flush();
  assert.match(q(s, '[data-picker]').textContent, /cc unreachable: down/);
  q(s, '[data-close-picker]').click();
  assert.equal(q(s, '[data-picker]'), null);
});

test('mutations send JSON bodies: create card, edit, add todo, delete card, detach all use api/ relative paths', async () => {
  const c = card({ attached: [{ sessionId: 's', label: 'S' }], groups: [{ key: 'running', heading: 'Running', rows: [row('s', 'S')] }] });
  const s = await boot({ view: view([c]) });
  const submit = (form, values) => {
    for (const [k, v] of Object.entries(values)) form.querySelector(`[name=${k}]`).value = v;
    form.dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  };
  q(s, '[data-new]').click();
  submit(q(s, '[data-new-card]'), { title: 'T', description: 'D' });
  await flush();
  submit(q(s, '[data-add-todo]'), { text: 'x' });
  await flush();
  q(s, '[data-edit="c1"]').click();
  submit(q(s, '[data-edit-card]'), { title: 'T2', description: '' });
  await flush();
  q(s, '[data-detach="s"]').click();
  await flush();
  q(s, '[data-delete="c1"]').click();
  q(s, '[data-confirm-yes]').click();
  await flush();
  assert.deepEqual(s.sent, [
    { method: 'POST', path: 'api/cards', body: { title: 'T', description: 'D' } },
    { method: 'POST', path: 'api/cards/c1/todos', body: { text: 'x' } },
    { method: 'PATCH', path: 'api/cards/c1', body: { title: 'T2', description: '' } },
    { method: 'DELETE', path: 'api/cards/c1/sessions/s', body: {} },
    { method: 'DELETE', path: 'api/cards/c1', body: {} },
  ]);
});

test('a refused mutation shows the server error in the banner and keeps the form open', async () => {
  const s = await boot({ view: view([card()]), send: async () => ({ ok: false, status: 400, body: { error: 'title must not be empty', code: 'INVALID_ARGUMENT' } }) });
  q(s, '[data-new]').click();
  const form = q(s, '[data-new-card]');
  form.querySelector('[name=title]').value = ' ';
  form.dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  await flush();
  assert.match(q(s, '.banner').textContent, /title must not be empty/);
  assert.ok(q(s, '[data-new-card]'));
});

test('while focus is in a form a changed card list is deferred; session sections still update; the card list catches up when the form closes', async () => {
  const s = await boot({ view: view([card({ title: 'Old' })]) });
  q(s, '[data-edit="c1"]').click();
  const input = q(s, '[data-edit-card] input');
  input.value = 'typing';
  input.focus();
  s.state.view = view([card({ title: 'Changed elsewhere', groups: [{ key: 'running', heading: 'Running', rows: [row('n', 'N')] }] })]);
  await s.tick();
  assert.equal(q(s, '[data-edit-card] input').value, 'typing', 'the form was not rebuilt under the user');
  assert.ok(q(s, '[data-session-row="n"]'), 'session sections still refresh');
  q(s, '[data-cancel]').click();
  assert.equal(q(s, 'h2').textContent, 'Changed elsewhere');
});

test('a change submitted from a focused form renders at once and closes the form', async () => {
  const s = await boot({
    view: view([card()]),
    send: async (method, path) => {
      s.state.view = path.endsWith('/todos')
        ? view([card({ todos: [{ id: 't1', text: 'Write it', done: false }] })])
        : view([card({ title: 'Brand new' })]);
      return { ok: true, status: 201, body: {} };
    },
  });
  q(s, '[data-new]').click();
  const title = q(s, '[data-new-card] [name=title]');
  title.value = 'Brand new';
  title.focus();
  q(s, '[data-new-card]').dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  await flush();
  assert.equal(q(s, 'h2').textContent, 'Brand new');
  assert.ok(!q(s, '[data-new-card]'), 'the form closed');

  const text = q(s, '[data-add-todo] [name=text]');
  text.value = 'Write it';
  text.focus();
  q(s, '[data-add-todo]').dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  await flush();
  assert.equal(qa(s, '.todo').length, 1);
});

test('a second submit while a change is in flight sends nothing', async () => {
  let release;
  const s = await boot({
    view: view([]),
    send: () => new Promise((r) => { release = () => { s.state.view = view([card({ title: 'Once' })]); r({ ok: true, status: 201, body: {} }); }; }),
  });
  q(s, '[data-new]').click();
  const form = q(s, '[data-new-card]');
  form.querySelector('[name=title]').value = 'Once';
  form.dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  form.dispatchEvent(new s.win.Event('submit', { cancelable: true }));
  await flush();
  assert.equal(s.sent.length, 1);
  release();
  await flush();
  assert.equal(qa(s, 'h2').length, 1);
});

const submitEvent = (s, form) => form.dispatchEvent(new s.win.Event('submit', { cancelable: true }));
const holdViews = (s) => { let open; s.state.gate = new Promise((r) => { open = r; }); return () => { s.state.gate = null; open(); }; };

test('a change from one control leaves a draft typed into another card\'s edit form intact while its view read is pending', async () => {
  const s = await boot({ view: view([card({ id: 'A', todos: [{ id: 't', text: 'T', done: false }] }), card({ id: 'B', title: 'Bee' })]) });
  const release = holdViews(s);
  q(s, '[data-card="A"] .todo input[type=checkbox]').click();
  await flush();
  q(s, '[data-edit="B"]').click();
  const input = q(s, '[data-edit-card="B"] input');
  input.value = 'half typed';
  input.focus();
  s.state.view = view([card({ id: 'A', todos: [{ id: 't', text: 'T', done: true }] }), card({ id: 'B', title: 'Bee' })]);
  release();
  await flush();
  assert.equal(q(s, '[data-edit-card="B"] input').value, 'half typed');
  assert.ok(q(s, '[data-card="A"] [data-done="true"]'), 'the change itself rendered');
});

test('a form opened while a change is being written stays open when that change lands', async () => {
  let land;
  const s = await boot({
    view: view([card({ id: 'A', todos: [{ id: 't', text: 'T', done: false }] }), card({ id: 'B', title: 'Bee' })]),
    send: () => new Promise((r) => { land = () => r({ ok: true, status: 200, body: {} }); }),
  });
  q(s, '[data-card="A"] .todo input[type=checkbox]').click();
  q(s, '[data-edit="B"]').click();
  q(s, '[data-edit-card="B"] input').value = 'mid-write';
  land();
  await flush();
  assert.equal(q(s, '[data-edit-card="B"] input')?.value, 'mid-write');
});

test('adding a todo on one card keeps a todo draft typed on another card', async () => {
  const s = await boot({ view: view([card({ id: 'A' }), card({ id: 'B', title: 'Bee' })]) });
  q(s, '[data-add-todo="B"] input').value = 'draft for B';
  const a = q(s, '[data-add-todo="A"] input');
  a.value = 'for A';
  submitEvent(s, q(s, '[data-add-todo="A"]'));
  await flush();
  assert.equal(q(s, '[data-add-todo="B"] input').value, 'draft for B');
  assert.equal(q(s, '[data-add-todo="A"] input').value, '', 'the submitted form is cleared');
});

test('after a successful write whose view read fails, the submitted form is closed or cleared so it cannot be resent', async () => {
  const s = await boot({ view: view([card()]) });
  s.state.viewOk = false;
  q(s, '[data-new]').click();
  q(s, '[data-new-card] [name=title]').value = 'Once';
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  assert.ok(!q(s, '[data-new-card]'), 'the new-card form is gone');
  assert.match(q(s, '.banner').textContent, /unreachable/);
  q(s, '[data-add-todo] input').value = 'todo once';
  submitEvent(s, q(s, '[data-add-todo]'));
  await flush();
  assert.equal(q(s, '[data-add-todo] input').value, '', 'the add-todo input is cleared');
  assert.equal(s.sent.length, 2);
});

test('a forced refresh rebuilds and closes the submitted form even when the card data is unchanged', async () => {
  const s = await boot({ view: view([card()]) });
  q(s, '[data-edit="c1"]').click();
  submitEvent(s, q(s, '[data-edit-card]'));
  await flush();
  assert.ok(!q(s, '[data-edit-card]'), 'the form closed');
  assert.ok(q(s, '[data-edit="c1"]'));
});

test('the lock holds across the view read: a second Delete while the view is pending sends nothing', async () => {
  const s = await boot({ view: view([card({ todos: [{ id: 't', text: 'T', done: false }] })]) });
  const release = holdViews(s);
  q(s, '[data-delete-todo="t"]').click();
  await flush();
  q(s, '[data-delete-todo="t"]').click();
  await flush();
  assert.equal(s.sent.length, 1);
  release();
  await flush();
  assert.equal(s.sent.length, 1);
});

test('a failed change releases the lock: the next change is sent', async () => {
  let n = 0;
  const s = await boot({ view: view([card()]), send: async () => (++n === 1 ? { ok: false, status: 400, body: { error: 'nope' } } : { ok: true, status: 201, body: {} }) });
  q(s, '[data-new]').click();
  q(s, '[data-new-card] [name=title]').value = 'T';
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  assert.equal(s.sent.length, 2);
});

test('a dropped call leaves the banner as it was', async () => {
  let n = 0;
  const s = await boot({ view: view([card()]), send: () => (++n === 1 ? Promise.resolve({ ok: false, status: 400, body: { error: 'earlier failure' } }) : new Promise(() => {})) });
  q(s, '[data-new]').click();
  q(s, '[data-new-card] [name=title]').value = 'T';
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  assert.equal(s.sent.length, 2, 'the third submit was dropped');
  assert.equal(q(s, '.banner').textContent, 'earlier failure');
});

test('editing a todo\'s text from its edit form sends the text, closes the form and shows the new text', async () => {
  const todo = (text) => ({ id: 't', text, done: false });
  const s = await boot({
    view: view([card({ todos: [todo('Old text')] })]),
    send: async () => { s.state.view = view([card({ todos: [todo('New text')] })]); return { ok: true, status: 200, body: {} }; },
  });
  q(s, '[data-edit-todo-btn="t"]').click();
  q(s, '[data-edit-todo="t"] input').value = 'New text';
  submitEvent(s, q(s, '[data-edit-todo="t"]'));
  await flush();
  assert.deepEqual(s.sent, [{ method: 'PATCH', path: 'api/cards/c1/todos/t', body: { text: 'New text' } }]);
  assert.ok(!q(s, '[data-edit-todo]'), 'the edit form closed');
  assert.equal(q(s, '.todo-text').textContent, 'New text');
});

test('a change landing elsewhere puts focus and the caret back in the field the user was typing in', async () => {
  const s = await boot({ view: view([card({ id: 'A', todos: [{ id: 't', text: 'T', done: false }] }), card({ id: 'B', title: 'Bee' })]) });
  q(s, '[data-edit="B"]').click();
  const input = q(s, '[data-edit-card="B"] input');
  input.value = 'abcdef';
  input.focus();
  input.setSelectionRange(2, 4);
  q(s, '[data-card="A"] .todo input[type=checkbox]').click();
  await flush();
  const now = q(s, '[data-edit-card="B"] input');
  assert.ok(now !== input, 'the form was rebuilt');
  assert.ok(s.win.document.activeElement === now, 'focus restored');
  assert.deepEqual([now.selectionStart, now.selectionEnd], [2, 4]);
});

test('a change landing while the frame\'s document has no focus keeps the draft but does not take focus', async () => {
  const s = await boot({ view: view([card({ id: 'A', todos: [{ id: 't', text: 'T', done: false }] }), card({ id: 'B', title: 'Bee' })]) });
  q(s, '[data-edit="B"]').click();
  const input = q(s, '[data-edit-card="B"] input');
  input.value = 'kept';
  input.focus();
  s.win.document.hasFocus = () => false; // the user is in cc's own UI
  q(s, '[data-card="A"] .todo input[type=checkbox]').click();
  await flush();
  assert.equal(q(s, '[data-edit-card="B"] input').value, 'kept');
  assert.ok(s.win.document.activeElement !== q(s, '[data-edit-card="B"] input'), 'focus was not pulled back');
});

test('a card edit landing leaves a different card\'s edit form, opened while it was being written, open with its draft', async () => {
  let land;
  const s = await boot({
    view: view([card({ id: 'A' }), card({ id: 'B', title: 'Bee' })]),
    send: () => new Promise((r) => { land = () => r({ ok: true, status: 200, body: {} }); }),
  });
  q(s, '[data-edit="A"]').click();
  submitEvent(s, q(s, '[data-edit-card="A"]'));
  q(s, '[data-edit="B"]').click();
  q(s, '[data-edit-card="B"] input').value = 'B draft';
  land();
  await flush();
  assert.equal(q(s, '[data-edit-card="B"] input')?.value, 'B draft');
});

test('with cc unavailable the banner says so and attached sessions render as a plain list', async () => {
  const c = card({ groups: null, attached: [{ sessionId: 's', label: 'Kept' }] });
  const s = await boot({ view: view([c], { ok: false, error: 'boom' }) });
  assert.match(q(s, '.banner').textContent, /cc unreachable: boom/);
  assert.equal(q(s, '[data-plain-sessions] .label').textContent, 'Kept');
  assert.equal(qa(s, '.group-head').length, 0);
});

test('polling picks up a new view on each scheduled tick', async () => {
  const s = await boot({ view: view([card({ title: 'First' })]) });
  s.state.view = view([card({ title: 'Second' })]);
  await s.tick();
  assert.equal(q(s, 'h2').textContent, 'Second');
});

test('a refusal is cleared by Detach: refuse, detach, re-attach the same session to the same card shows no stale refusal', async () => {
  const withX = card({ attached: [{ sessionId: 'x', label: 'X' }], groups: [{ key: 'inactive', heading: 'Inactive', rows: [row('x', 'X', 'not found')] }] });
  const without = card();
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('x', 'X')] }] };
  let s;
  s = await boot({
    bridge: { openSession: async () => ({ ok: false, code: 'SESSION_UNKNOWN' }) },
    view: view([withX]),
    picker: pk,
    send: async (method, path) => {
      s.state.view = view([method === 'DELETE' ? without : withX]);
      return { ok: true, status: 200, body: {} };
    },
  });
  q(s, '[data-session-row="x"]').click();
  await flush();
  assert.equal(qa(s, '[data-refusal]').length, 1);
  q(s, '[data-detach="x"]').click();
  await flush();
  assert.equal(qa(s, '[data-session-row="x"]').length, 0);
  q(s, '[data-attach]').click();
  await flush();
  q(s, '[data-pick="x"]').click();
  await flush();
  assert.equal(qa(s, '[data-session-row="x"]').length, 1, 'the session is attached again');
  assert.equal(qa(s, '[data-refusal]').length, 0, 'no refusal carried over from before the detach');
});

test('a refusal is per card: one session on two cards, refused on card A, shows only under card A\'s row', async () => {
  const mk = (id) => card({ id, groups: [{ key: 'inactive', heading: 'Inactive', rows: [row('x', 'X', 'ended')] }] });
  const s = await boot({ bridge: { openSession: async () => ({ ok: false, code: 'SESSION_UNKNOWN' }) }, view: view([mk('A'), mk('B')]) });
  q(s, '[data-card="A"] [data-session-row="x"]').click();
  await flush();
  assert.equal(qa(s, '[data-card="A"] [data-refusal]').length, 1);
  assert.equal(qa(s, '[data-card="B"] [data-refusal]').length, 0);
  assert.equal(qa(s, '[data-refusal]').length, 1);
});

// ── UX overhaul: header, filter, collapse, folding, dots, focus, keyboard, page states ──

const key = (s, node, k, opts = {}) => node.dispatchEvent(new s.win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const active = (s) => s.win.document.activeElement;
const typeInto = (s, input, value) => { input.value = value; input.dispatchEvent(new s.win.Event('input', { bubbles: true })); };
const waitingGroup = (...rows) => ({ key: 'waiting', heading: 'Waiting on you', rows });
const dotRow = (sessionId, dot, extra = {}) => ({ ...row(sessionId, sessionId), dot, ...extra });

test('the header is built once: the filter input keeps its node, value and focus through poll ticks that rebuild the card list', async () => {
  const s = await boot({ view: view([card({ title: 'Alpha' }), card({ id: 'c2', title: 'Beta' })]) });
  const filter = q(s, '[data-filter]');
  filter.focus();
  typeInto(s, filter, 'alp');
  s.state.view = view([card({ title: 'Alpha changed' }), card({ id: 'c2', title: 'Beta' })]);
  await s.tick();
  assert.ok(q(s, '[data-filter]') === filter, 'same node');
  assert.equal(filter.value, 'alp');
  assert.ok(active(s) === filter, 'focus stayed in the filter');
  assert.equal(q(s, 'h2').textContent, 'Alpha changed', 'the card list did rebuild');
  assert.equal(q(s, '[data-card="c2"]').hidden, true, 'the filter applies to the rebuilt list');
});

test('the filter matches title, todo text and session label; no match offers Clear filter; Esc clears it', async () => {
  const s = await boot({ view: view([
    card({ id: 'a', title: 'Billing' }),
    card({ id: 'b', title: 'Other', todos: [{ id: 't', text: 'write billing docs', done: false }] }),
    card({ id: 'c', title: 'Third', attached: [{ sessionId: 'x', label: 'BILLING worker' }] }),
    card({ id: 'd', title: 'Unrelated' }),
  ]) });
  const shown = () => qa(s, '[data-card]').filter((n) => !n.hidden).map((n) => n.getAttribute('data-card'));
  const filter = q(s, '[data-filter]');
  typeInto(s, filter, 'billing');
  assert.deepEqual(shown(), ['a', 'b', 'c']);
  assert.equal(q(s, '[data-summary]').textContent, '4 cards · showing 3');
  typeInto(s, filter, 'nothing like it');
  assert.deepEqual(shown(), []);
  q(s, '[data-clear-filter]').click();
  assert.equal(filter.value, '');
  assert.deepEqual(shown(), ['a', 'b', 'c', 'd']);
  assert.ok(!q(s, '[data-clear-filter]'));
  typeInto(s, filter, 'third');
  assert.deepEqual(shown(), ['c']);
  key(s, filter, 'Escape');
  assert.equal(filter.value, '');
  assert.deepEqual(shown(), ['a', 'b', 'c', 'd']);
});

test('collapsing a card flips aria-expanded and hides its body; it survives a poll tick and closeForms; the folded head still shows the waiting and todo badges', async () => {
  const c = card({ todos: [{ id: 't1', text: 'a', done: true }, { id: 't2', text: 'b', done: false }, { id: 't3', text: 'c', done: false }], groups: [waitingGroup(row('w1', 'W1'), row('w2', 'W2'))] });
  const s = await boot({ view: view([c, card({ id: 'c2', title: 'Plain' })]) });
  const toggle = () => q(s, '[data-toggle="c1"]');
  const body = () => q(s, '[data-card="c1"] .card-body');
  assert.equal(toggle().getAttribute('aria-expanded'), 'true');
  toggle().click();
  assert.equal(toggle().getAttribute('aria-expanded'), 'false');
  assert.equal(body().hidden, true);
  await s.tick();
  assert.equal(body().hidden, true, 'survives a poll');
  q(s, '[data-edit="c2"]').click();
  q(s, '[data-card="c2"] [data-cancel]').click();
  assert.equal(body().hidden, true, 'survives closeForms');
  const waiting = q(s, '[data-card="c1"] [data-badge="waiting"]');
  const todos = q(s, '[data-card="c1"] [data-badge="todos"]');
  assert.deepEqual([waiting.textContent, waiting.getAttribute('aria-label')], ['2 waiting', '2 sessions waiting on you']);
  assert.deepEqual([todos.textContent, todos.getAttribute('aria-label')], ['1/3', '1 of 3 todos done']);
  assert.ok(!q(s, '[data-card="c2"] [data-badge="waiting"]'), 'no waiting badge at 0');
  assert.ok(!q(s, '[data-card="c2"] [data-badge="todos"]'), 'no progress badge without todos');
  toggle().click();
  assert.equal(body().hidden, false);
});

test('editing a collapsed card expands it first', async () => {
  const s = await boot({ view: view([card()]) });
  q(s, '[data-toggle="c1"]').click();
  q(s, '[data-edit="c1"]').click();
  assert.equal(q(s, '[data-card="c1"] .card-body').hidden, false);
  assert.ok(q(s, '[data-edit-card="c1"]'));
});

test('a group heading folds that group on that card only, and the fold survives a poll tick', async () => {
  const groups = [{ key: 'running', heading: 'Running', rows: [row('r', 'R')] }];
  const s = await boot({ view: view([card({ groups }), card({ id: 'c2', groups })]) });
  const rows = (id) => q(s, `[data-card="${id}"] [data-group="running"] ul`);
  q(s, '[data-card="c1"] [data-group-toggle="running"]').click();
  assert.equal(rows('c1').hidden, true);
  assert.equal(q(s, '[data-card="c1"] [data-group-toggle="running"]').getAttribute('aria-expanded'), 'false');
  assert.equal(rows('c2').hidden, false, 'per card');
  await s.tick();
  assert.equal(rows('c1').hidden, true, 'survives a poll');
  assert.equal(q(s, '[data-card="c1"] .group-head').textContent, 'Running (1)', 'heading text unchanged');
});

test('the Finished heading counts unread rows as cc’s Strip does', async () => {
  const s = await boot({ view: view([card({ groups: [{ key: 'finished', heading: 'Finished', rows: [row('a', 'A', 'turn ended · unread', true), row('b', 'B', 'turn ended')] }] })]) });
  assert.equal(q(s, '.group-head').textContent, 'Finished (2 · 1 new)');
});

test('each row’s dot follows cc’s Dot: fill by run state, needsYou ring over running, unread ring only without needsYou; a plain-list row has none', async () => {
  const d = (status, waiting = null, needsYou = false) => ({ status, waiting, needsYou });
  const rows = [
    dotRow('run', d('turn')),
    dotRow('run-ask', d('turn', null, true)),
    dotRow('spawn', d('spawning')),
    dotRow('crash', d('crashed')),
    dotRow('exit', d('exited')),
    dotRow('off', d('offline')),
    dotRow('worker', d('idle', 'worker')),
    dotRow('ask', d('idle', null, true)),
    dotRow('ask-unread', d('idle', null, true), { unread: true }),
    dotRow('unread', d('idle'), { unread: true }),
    dotRow('idle', d('idle')),
  ];
  const s = await boot({ view: view([card({ groups: [{ key: 'running', heading: 'Running', rows }] })]) });
  const look = (sid) => { const n = q(s, `[data-session-row="${sid}"] .dot`); return [n.getAttribute('data-fill'), n.getAttribute('data-ring')]; };
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.sessionId, look(r.sessionId)])), {
    run: ['running', null], 'run-ask': ['running', 'needs-you'], spawn: ['spawning', null], crash: ['crashed', null],
    exit: ['exited', null], off: ['offline', null], worker: ['waiting', null], ask: ['needs-you', 'needs-you'],
    'ask-unread': ['needs-you', 'needs-you'], unread: ['idle', 'unread'], idle: ['idle', null],
  });
  const down = await boot({ view: view([card({ groups: null, attached: [{ sessionId: 'p', label: 'P' }] })], { ok: false, error: 'x' }) });
  assert.ok(q(down, '[data-session-row="p"]'));
  assert.ok(!q(down, '[data-session-row="p"] .dot'));
});

test('focus on a session row, Detach or Attach survives a poll tick on the same card (one session on two cards), and is not taken without document focus', async () => {
  const groups = [{ key: 'running', heading: 'Running', rows: [row('x', 'X')] }];
  const s = await boot({ bridge: { openSession: async () => ({ ok: true }) }, view: view([card({ groups }), card({ id: 'c2', groups })]) });
  for (const sel of ['[data-session-row="x"]', '[data-detach="x"]', '[data-attach="c1"]']) {
    q(s, `[data-card="c1"] ${sel}`).focus();
    await s.tick();
    const now = q(s, `[data-card="c1"] ${sel}`);
    assert.ok(active(s) === now, `${sel} keeps focus on card c1`);
  }
  q(s, '[data-card="c1"] [data-session-row="x"]').focus();
  s.win.document.hasFocus = () => false;
  await s.tick();
  assert.ok(active(s) !== q(s, '[data-card="c1"] [data-session-row="x"]'), 'no focus taken while the document has none');
});

test('actions move focus where the next keystroke belongs', async () => {
  const c = card({ todos: [{ id: 't', text: 'T', done: false }], attached: [{ sessionId: 's', label: 'S' }], groups: [{ key: 'running', heading: 'Running', rows: [row('s', 'S')] }] });
  const s = await boot({ view: view([c]) });
  q(s, '[data-edit="c1"]').click();
  assert.ok(active(s) === q(s, '[data-edit-card] [name=title]'), 'Edit focuses the title');
  q(s, '[data-edit-card] [data-cancel]').click();
  assert.ok(active(s) === q(s, '[data-edit="c1"]'), 'Cancel returns focus to Edit');
  q(s, '[data-edit="c1"]').click();
  key(s, q(s, '[data-edit-card] [name=title]'), 'Escape');
  assert.ok(!q(s, '[data-edit-card]'));
  assert.ok(active(s) === q(s, '[data-edit="c1"]'), 'Esc returns focus to Edit');
  q(s, '[data-delete="c1"]').click();
  assert.ok(active(s) === q(s, '[data-confirm-delete] [data-cancel]'), 'Delete focuses the confirm Cancel');
  key(s, q(s, '[data-confirm-delete] [data-cancel]'), 'Escape');
  assert.ok(active(s) === q(s, '[data-delete="c1"]'), 'Esc returns focus to Delete');
  const add = q(s, '[data-add-todo] [name=text]');
  add.value = 'next';
  add.focus();
  submitEvent(s, q(s, '[data-add-todo]'));
  await flush();
  assert.ok(active(s) === q(s, '[data-add-todo] [name=text]'), 'focus stays in the add input');
  assert.equal(q(s, '[data-add-todo] [name=text]').value, '');
  q(s, '[data-tick="t"]').focus();
  q(s, '[data-tick="t"]').click();
  await flush();
  assert.ok(active(s) === q(s, '[data-tick="t"]'), 'ticking keeps focus on the checkbox');
  q(s, '[data-detach="s"]').focus();
  q(s, '[data-detach="s"]').click();
  await flush();
  assert.ok(active(s) === q(s, '[data-attach="c1"]'), 'Detach focuses Attach');
});

test('Esc closes the new-card, edit-card and todo-edit forms without sending; Ctrl+Enter in a description sends once', async () => {
  const s = await boot({ view: view([card({ todos: [{ id: 't', text: 'T', done: false }] })]) });
  q(s, '[data-new]').click();
  assert.ok(active(s) === q(s, '[data-new-card] [name=title]'), 'New card focuses the title');
  assert.equal(q(s, '[data-new]').disabled, true, 'New card is disabled while its form is open');
  key(s, q(s, '[data-new-card] [name=title]'), 'Escape');
  assert.ok(!q(s, '[data-new-card]'));
  assert.ok(active(s) === q(s, '[data-new]'));
  q(s, '[data-edit="c1"]').click();
  key(s, q(s, '[data-edit-card] textarea'), 'Escape');
  assert.ok(!q(s, '[data-edit-card]'));
  q(s, '[data-edit-todo-btn="t"]').click();
  assert.ok(active(s) === q(s, '[data-edit-todo="t"] [name=text]'));
  key(s, q(s, '[data-edit-todo="t"] [name=text]'), 'Escape');
  assert.ok(!q(s, '[data-edit-todo]'));
  assert.ok(active(s) === q(s, '[data-edit-todo-btn="t"]'));
  assert.equal(s.sent.length, 0);
  q(s, '[data-edit="c1"]').click();
  const desc = q(s, '[data-edit-card] textarea');
  desc.value = 'via keyboard';
  key(s, desc, 'Enter', { ctrlKey: true });
  await flush();
  assert.deepEqual(s.sent, [{ method: 'PATCH', path: 'api/cards/c1', body: { title: 'Card', description: 'via keyboard' } }]);
  q(s, '[data-new]').click();
  q(s, '[data-new-card] [name=title]').value = 'Meta';
  key(s, q(s, '[data-new-card] textarea'), 'Enter', { metaKey: true });
  await flush();
  assert.deepEqual(s.sent[1], { method: 'POST', path: 'api/cards', body: { title: 'Meta', description: '' } });
});

test('the picker: opening focuses its filter, typing filters rows, the query and focus survive a poll tick, Esc closes it and focuses Attach', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('a', 'Alpha task'), row('b', 'Beta task', 'on a job'), row('h', 'Have')] }] };
  const s = await boot({ view: view([card({ attached: [{ sessionId: 'h', label: 'Have' }] })]), picker: pk });
  q(s, '[data-attach]').click();
  assert.ok(active(s) === q(s, '[data-picker-filter]'), 'focus is in the filter at once');
  await flush();
  const filter = q(s, '[data-picker-filter]');
  assert.ok(active(s) === filter, 'and still after the entries load');
  const shown = () => qa(s, '[data-pick]').filter((b) => !b.closest('li').hidden).map((b) => b.getAttribute('data-pick'));
  typeInto(s, filter, 'JOB');
  assert.deepEqual(shown(), ['b'], 'matches the reason, case-insensitively');
  await s.tick();
  assert.equal(q(s, '[data-picker-filter]').value, 'JOB');
  assert.ok(active(s) === q(s, '[data-picker-filter]'));
  assert.deepEqual(shown(), ['b']);
  typeInto(s, q(s, '[data-picker-filter]'), 'zzz');
  assert.equal(q(s, '[data-picker-none]').hidden, false, 'no-match line');
  typeInto(s, q(s, '[data-picker-filter]'), '');
  assert.equal(q(s, '[data-pick="h"]').disabled, true);
  assert.match(q(s, '[data-pick="h"]').textContent, /Attached/);
  key(s, q(s, '[data-picker-filter]'), 'Escape');
  assert.ok(!q(s, '[data-picker]'));
  assert.ok(active(s) === q(s, '[data-attach="c1"]'));
});

test('clicking a todo’s text toggles its checkbox and sends done:true', async () => {
  const s = await boot({ view: view([card({ todos: [{ id: 't', text: 'Click me', done: false }] })]) });
  q(s, '.todo-text').click();
  await flush();
  assert.deepEqual(s.sent, [{ method: 'PATCH', path: 'api/cards/c1/todos/t', body: { done: true } }]);
});

test('page states: loading before the first view, then empty with a New card button that opens the form with the title focused', async () => {
  const { mount } = await import('../../public/app.js');
  const s = setup({ view: view([]) });
  const release = holdViews(s);
  const app = mount(s.root, s.mountArgs);
  const started = app.start();
  assert.ok(q(s, '[data-loading]'), 'loading before the first view');
  release();
  await started;
  assert.ok(!q(s, '[data-loading]'));
  assert.ok(q(s, '[data-empty]'));
  q(s, '[data-new-empty]').click();
  assert.ok(q(s, '[data-new-card]'));
  assert.ok(active(s) === q(s, '[data-new-card] [name=title]'));
});

test('a first view that fails shows the backend banner as an error and an error message in place of the list', async () => {
  const { mount } = await import('../../public/app.js');
  const s = setup({ view: view([]) });
  s.state.viewOk = false;
  await mount(s.root, s.mountArgs).start();
  assert.equal(q(s, '[data-banner]').textContent, 'Code Focus backend unreachable');
  assert.equal(q(s, '[data-banner]').getAttribute('data-tone'), 'error');
  assert.ok(q(s, '[data-load-failed]'));
  assert.ok(!q(s, '[data-loading]'));
});

test('banner tone: cc down is a warning with the unchanged text and Attach disabled; a failed change is an error', async () => {
  const down = await boot({ view: view([card({ groups: null })], { ok: false, error: 'boom' }) });
  assert.equal(q(down, '[data-banner]').textContent, 'cc unreachable: boom');
  assert.equal(q(down, '[data-banner]').getAttribute('data-tone'), 'warning');
  assert.equal(q(down, '[data-attach]').disabled, true);
  const s = await boot({ view: view([card()]), send: async () => ({ ok: false, status: 400, body: { error: 'nope' } }) });
  assert.equal(q(s, '[data-banner]').hidden, true, 'hidden while empty');
  assert.equal(q(s, '[data-attach]').disabled, false);
  q(s, '[data-delete="c1"]').click();
  q(s, '[data-confirm-yes]').click();
  await flush();
  assert.equal(q(s, '[data-banner]').getAttribute('data-tone'), 'error');
  assert.equal(q(s, '[data-banner]').hidden, false);
});

test('the card list is aria-busy while a change is in flight, and not after it lands or fails', async () => {
  let finish;
  const s = await boot({ view: view([card()]), send: () => new Promise((r) => { finish = r; }) });
  const busy = () => q(s, '[data-cards]').getAttribute('aria-busy');
  assert.equal(busy(), 'false');
  q(s, '[data-delete="c1"]').click();
  q(s, '[data-confirm-yes]').click();
  assert.equal(busy(), 'true');
  finish({ ok: false, status: 500, body: { error: 'x' } });
  await flush();
  assert.equal(busy(), 'false', 'cleared on failure');
  q(s, '[data-confirm-yes]').click();
  assert.equal(busy(), 'true');
  finish({ ok: true, status: 204, body: null });
  await flush();
  assert.equal(busy(), 'false', 'cleared after success');
});

test('dom.icon builds an aria-hidden svg of allowlisted shapes only and throws on an unknown name', async () => {
  globalThis.document = new Window().document;
  const { icon, ICONS } = await import('../../public/lib/dom.js');
  assert.throws(() => icon('nope'), /unknown icon/);
  assert.throws(() => icon('constructor'), /unknown icon/);
  for (const name of Object.keys(ICONS)) {
    const svg = icon(name);
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    for (const n of [svg, ...svg.querySelectorAll('*')]) {
      assert.ok(['svg', 'path', 'circle', 'line', 'rect', 'polyline'].includes(n.tagName.toLowerCase()), n.tagName);
      for (const a of n.getAttributeNames()) assert.doesNotMatch(a, /^(on|href|xlink:href|style|src)/i, `${name} ${a}`);
    }
  }
});

// ── Review round 1: focus targets, poll deferral, folds, summary, cc-down text, picker counts, search clear, strip scroll ──

test('focus targets after a landed change: Create focuses the new card’s title toggle, Save focuses Edit', async () => {
  const s = await boot({
    view: view([card()]),
    send: async (method) => {
      if (method === 'POST') { s.state.view = view([card(), card({ id: 'n1', title: 'New one' })]); return { ok: true, status: 201, body: { id: 'n1' } }; }
      return { ok: true, status: 200, body: {} };
    },
  });
  q(s, '[data-new]').click();
  q(s, '[data-new-card] [name=title]').value = 'New one';
  submitEvent(s, q(s, '[data-new-card]'));
  await flush();
  assert.ok(active(s) === q(s, '[data-toggle="n1"]'), 'createCard → the new card’s [data-toggle]');
  q(s, '[data-edit="c1"]').click();
  submitEvent(s, q(s, '[data-edit-card]'));
  await flush();
  assert.ok(active(s) === q(s, '[data-edit="c1"]'), 'updateCard → [data-edit]');
});

test('focus targets: a card toggle keeps focus, and Delete (card) lands on New card', async () => {
  const s = await boot({ view: view([card(), card({ id: 'c2' })]), send: async () => { s.state.view = view([card({ id: 'c2' })]); return { ok: true, status: 204, body: null }; } });
  q(s, '[data-toggle="c1"]').click();
  assert.ok(active(s) === q(s, '[data-toggle="c1"]'), 'toggleCard → [data-toggle]');
  q(s, '[data-delete="c1"]').click();
  q(s, '[data-confirm-yes]').click();
  await flush();
  assert.ok(active(s) === q(s, '[data-new]'), 'deleteCard → [data-new]');
});

test('focus targets: saving a todo’s text focuses its Edit button; deleting a todo focuses the add field', async () => {
  const todo = (text) => ({ id: 't', text, done: false });
  const s = await boot({
    view: view([card({ todos: [todo('Old'), { id: 'u', text: 'Other', done: false }] })]),
    send: async (method) => {
      s.state.view = method === 'DELETE' ? view([card({ todos: [todo('New')] })]) : view([card({ todos: [todo('New'), { id: 'u', text: 'Other', done: false }] })]);
      return { ok: true, status: 200, body: {} };
    },
  });
  q(s, '[data-edit-todo-btn="t"]').click();
  q(s, '[data-edit-todo="t"] [name=text]').value = 'New';
  submitEvent(s, q(s, '[data-edit-todo="t"]'));
  await flush();
  assert.ok(active(s) === q(s, '[data-edit-todo-btn="t"]'), 'editTodoText → [data-edit-todo-btn]');
  q(s, '[data-delete-todo="u"]').click();
  await flush();
  assert.ok(active(s) === q(s, '[data-add-todo="c1"] [name=text]'), 'deleteTodo → the add field');
});

test('focus target: attaching from the picker focuses Attach once the picker closes', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('n', 'N')] }] };
  const s = await boot({ view: view([card()]), picker: pk });
  q(s, '[data-attach]').click();
  await flush();
  q(s, '[data-pick="n"]').focus();
  q(s, '[data-pick="n"]').click();
  await flush();
  assert.ok(!q(s, '[data-picker]'));
  assert.ok(active(s) === q(s, '[data-attach="c1"]'), 'attach → [data-attach]');
});

test('poll deferral: with focus in a form a changed view does not rebuild the card list; once focus leaves, the next poll does', async () => {
  const s = await boot({ view: view([card({ title: 'Old' }), card({ id: 'c2', title: 'Two' })]) });
  q(s, '[data-edit="c1"]').click();
  const input = q(s, '[data-edit-card] [name=title]');
  input.focus();
  const node = q(s, '[data-card="c2"]');
  s.state.view = view([card({ title: 'Old' }), card({ id: 'c2', title: 'Two changed' })]);
  await s.tick();
  assert.ok(q(s, '[data-card="c2"]') === node, 'the card list was not rebuilt');
  assert.equal(q(s, '[data-card="c2"] h2').textContent, 'Two');
  input.blur();
  await s.tick();
  assert.ok(q(s, '[data-card="c2"]') !== node, 'rebuilt once focus left the form');
  assert.equal(q(s, '[data-card="c2"] h2').textContent, 'Two changed');
});

test('a folded group stays folded when a form is opened and cancelled', async () => {
  const s = await boot({ view: view([card({ groups: [{ key: 'running', heading: 'Running', rows: [row('r', 'R')] }] })]) });
  q(s, '[data-group-toggle="running"]').click();
  q(s, '[data-edit="c1"]').click();
  q(s, '[data-edit-card] [data-cancel]').click();
  assert.equal(q(s, '[data-group="running"] ul').hidden, true);
  assert.equal(q(s, '[data-group-toggle="running"]').getAttribute('aria-expanded'), 'false');
});

test('the summary counts a waiting session once even when it sits on two cards', async () => {
  const s = await boot({ view: view([card({ groups: [waitingGroup(row('w', 'W'))] }), card({ id: 'c2', groups: [waitingGroup(row('w', 'W'), row('v', 'V'))] })]) });
  assert.equal(q(s, '[data-summary]').textContent, '2 cards · 2 waiting on you');
});

test('the cc-down text carries the "cc unreachable" prefix once, in the banner and in the picker', async () => {
  const s = await boot({ view: view([card({ groups: null })], { ok: false, error: 'cc unreachable: fetch failed' }), picker: { cc: { ok: false, error: 'cc unreachable: fetch failed' }, groups: [] } });
  assert.equal(q(s, '[data-banner]').textContent, 'cc unreachable: fetch failed');
  const other = await boot({ view: view([card()]), picker: { cc: { ok: false, error: 'CONDUCTOR_URL is not set' }, groups: [] } });
  q(other, '[data-attach]').click();
  await flush();
  assert.equal(q(other, '[data-picker] [data-banner]').textContent, 'cc unreachable: CONDUCTOR_URL is not set');
  other.state.picker = { cc: { ok: false, error: 'cc unreachable: fetch failed' }, groups: [] };
  await other.tick();
  assert.equal(q(other, '[data-picker] [data-banner]').textContent, 'cc unreachable: fetch failed');
});

test('picker group headings count the visible rows out of the total while filtering, and the total otherwise', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('a', 'Alpha'), row('b', 'Beta'), row('c', 'Gamma')] }, { key: 'finished', heading: 'Finished', rows: [row('d', 'Delta', 'turn ended')] }] };
  const s = await boot({ view: view([card()]), picker: pk });
  q(s, '[data-attach]').click();
  await flush();
  const heads = () => qa(s, '[data-picker] [data-group]').filter((g) => !g.hidden).map((g) => g.querySelector('.group-head').textContent);
  assert.deepEqual(heads(), ['Running (3)', 'Finished (1)']);
  typeInto(s, q(s, '[data-picker-filter]'), 'alpha');
  assert.deepEqual(heads(), ['Running (1 of 3)']);
  await s.tick();
  assert.deepEqual(heads(), ['Running (1 of 3)'], 'after a rebuild too');
  typeInto(s, q(s, '[data-picker-filter]'), '');
  assert.deepEqual(heads(), ['Running (3)', 'Finished (1)']);
});

test('the search clear button shows only with text, empties the field, undoes the filter and returns focus, in the header and the picker', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('a', 'Alpha'), row('b', 'Beta')] }] };
  const s = await boot({ view: view([card({ title: 'Alpha' }), card({ id: 'c2', title: 'Beta' })]), picker: pk });
  const head = q(s, '[data-page-head] [data-clear-search]');
  assert.equal(head.getAttribute('aria-label'), 'Clear filter');
  assert.equal(head.hidden, true, 'hidden while empty');
  typeInto(s, q(s, '[data-filter]'), 'alp');
  assert.equal(head.hidden, false);
  head.focus();
  head.click();
  assert.equal(q(s, '[data-filter]').value, '');
  assert.equal(head.hidden, true);
  assert.ok(active(s) === q(s, '[data-filter]'));
  assert.equal(qa(s, '[data-card]').filter((n) => n.hidden).length, 0, 'the card filter is undone');
  typeInto(s, q(s, '[data-filter]'), 'zzz');
  q(s, '[data-clear-filter]').click();
  assert.equal(head.hidden, true, 'Clear filter in the list hides it too');

  q(s, '[data-card="c1"] [data-attach]').click();
  await flush();
  const pickClear = () => q(s, '[data-picker] [data-clear-search]');
  assert.equal(pickClear().hidden, true);
  typeInto(s, q(s, '[data-picker-filter]'), 'beta');
  assert.equal(pickClear().hidden, false);
  await s.tick();
  assert.equal(pickClear().hidden, false, 'still shown after a rebuild with a query');
  pickClear().focus(); // a real click focuses the button
  pickClear().click();
  assert.equal(q(s, '[data-picker-filter]').value, '');
  assert.ok(active(s) === q(s, '[data-picker-filter]'));
  assert.equal(qa(s, '[data-pick]').filter((b) => b.closest('li').hidden).length, 0, 'the picker filter is undone');
  await s.tick();
  assert.equal(q(s, '[data-picker-filter]').value, '', 'the cleared query is what the next rebuild shows');
});

test('a poll keeps the strip’s scroll position and the focused row inside it', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(`r${i}`, `R${i}`));
  const s = await boot({ bridge: { openSession: async () => ({ ok: true }) }, view: view([card({ groups: [{ key: 'running', heading: 'Running', rows }] })]) });
  q(s, '.strip').scrollTop = 120;
  q(s, '[data-session-row="r11"]').focus();
  await s.tick();
  assert.equal(q(s, '.strip').scrollTop, 120);
  assert.ok(active(s) === q(s, '[data-session-row="r11"]'));
});

// ── Review round 2: scroll carry on both rebuild paths, per card ──

const manyRows = (prefix, n) => Array.from({ length: n }, (_, i) => row(`${prefix}${i}`, `${prefix.toUpperCase()}${i}`));
const scrollCard = (id, title = id) => card({ id, title, groups: [{ key: 'running', heading: 'Running', rows: manyRows(id, 12) }] });
const stripOf = (s, id) => q(s, `[data-card="${id}"] .strip`);

test('a change to card data that rebuilds the whole list keeps each strip’s scroll position, per card', async () => {
  const s = await boot({ view: view([scrollCard('a'), scrollCard('b')]) });
  stripOf(s, 'a').scrollTop = 120;
  stripOf(s, 'b').scrollTop = 40;
  const before = q(s, '[data-card="a"]');
  s.state.view = view([scrollCard('a', 'A renamed'), scrollCard('b')]);
  await s.tick();
  assert.ok(q(s, '[data-card="a"]') !== before, 'the list was rebuilt');
  assert.equal(q(s, '[data-card="a"] h2').textContent, 'A renamed');
  assert.deepEqual([stripOf(s, 'a').scrollTop, stripOf(s, 'b').scrollTop], [120, 40], 'each card keeps its own value');
  await s.tick();
  assert.deepEqual([stripOf(s, 'a').scrollTop, stripOf(s, 'b').scrollTop], [120, 40], 'and through a sessions-only poll');
});

test('the picker list keeps its scroll position through a poll and through a rebuild of the whole list', async () => {
  const pk = { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: manyRows('p', 20) }] };
  const s = await boot({ view: view([card()]), picker: pk });
  q(s, '[data-attach]').click();
  await flush();
  q(s, '.picker-body').scrollTop = 100;
  await s.tick();
  assert.equal(q(s, '.picker-body').scrollTop, 100, 'sessions-only poll');
  s.state.view = view([card({ title: 'Renamed' })]);
  await s.tick();
  assert.equal(q(s, 'h2').textContent, 'Renamed');
  assert.equal(q(s, '.picker-body').scrollTop, 100, 'whole-list rebuild');
});
