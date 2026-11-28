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
      groups: [{ key: 'running', heading: 'Running', rows: [row('s', evil, evil)] }],
    });
    const s = await boot({ bridge: { openSession: async () => ({ ok: true }) }, view: view([c]), picker: { cc: { ok: true }, groups: [{ key: 'running', heading: 'Running', rows: [row('s', evil)] }] } });
    await s.root.querySelector('[data-attach]').click();
    await flush();
    assert.equal(q(s, 'h2').textContent, evil);
    assert.equal(q(s, '.description').textContent, evil);
    assert.equal(q(s, '.todo-text').textContent, evil);
    assert.equal(q(s, '[data-session-row] .label').textContent, evil);
    assert.equal(q(s, '[data-pick] .label').textContent, evil);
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
  assert.match(q(s, '[data-picker]').textContent, /attached/);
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
