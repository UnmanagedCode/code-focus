import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../src/store.js';
import { createCcClient } from '../../src/ccClient.js';
import { createInactiveResolver } from '../../src/inactive.js';
import { createService } from '../../src/service.js';
import { createApp, CSP, BODY_MAX } from '../../src/http/app.js';
import { startFakeCc } from '../helpers/fakeCc.mjs';
import { inst, conductor } from '../helpers/fixtures.mjs';

const publicDir = path.resolve(import.meta.dirname, '../../public');

async function boot(t, { instances = [], locate = {}, ccUrl, storeFs, storeLog = () => {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'focus-api-'));
  const fake = await startFakeCc({ instances, locate });
  const store = createStore({ dir, ...(storeFs ? { fs: storeFs(dir), log: storeLog } : {}) });
  await store.load();
  const cc = createCcClient({ baseUrl: ccUrl ?? fake.url, timeoutMs: 500 });
  const service = createService({ store, cc, inactive: createInactiveResolver({ cc }), log: () => {} });
  const server = http.createServer(createApp({ service, publicDir }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fake.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const call = async (method, p, body, headers = { 'Content-Type': 'application/json' }) => {
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, text, json };
  };
  return { call, fake, dir, store, base };
}

const newCard = async (api, title = 'Card') => (await api.call('POST', '/api/cards', { title })).json;

test('every route returns its documented status and shape', async (t) => {
  const api = await boot(t, { instances: [inst({ sessionId: 'live1', status: 'turn' })] });
  assert.deepEqual((await api.call('GET', '/api/health')).json, { ok: true });
  const created = await api.call('POST', '/api/cards', { title: ' Goal ', description: 'why' });
  assert.equal(created.status, 201);
  const id = created.json.id;
  assert.deepEqual([created.json.title, created.json.description], ['Goal', 'why']);
  assert.equal((await api.call('PATCH', `/api/cards/${id}`, { title: 'Goal2' })).json.title, 'Goal2');
  const todo = await api.call('POST', `/api/cards/${id}/todos`, { text: 'do' });
  assert.equal(todo.status, 201);
  const ticked = await api.call('PATCH', `/api/cards/${id}/todos/${todo.json.id}`, { done: true });
  assert.deepEqual([ticked.status, ticked.json.done], [200, true]);
  const second = (await api.call('POST', '/api/cards', { title: 'Second' })).json.id;
  assert.deepEqual((await api.call('GET', '/api/view')).json.cards.map((c) => c.id), [second, id], 'a new card is listed first');
  const moved = await api.call('POST', `/api/cards/${id}/move`, { before: second });
  assert.equal(moved.status, 204);
  assert.deepEqual((await api.call('GET', '/api/view')).json.cards.map((c) => c.id), [id, second], 'the view lists the new order');
  assert.equal((await api.call('DELETE', `/api/cards/${second}`, {})).status, 204);
  const att = await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'live1' });
  assert.equal(att.status, 201);
  assert.equal((await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'live1' })).status, 200, 'existing attachment → 200');
  const view = (await api.call('GET', '/api/view')).json;
  assert.deepEqual(view.cc, { ok: true });
  assert.equal(view.cards[0].todos[0].done, true, 'a ticked todo stays in the view');
  assert.equal(view.cards[0].groups[0].key, 'running');
  assert.equal(view.cards[0].groups[0].rows[0].sessionId, 'live1');
  assert.deepEqual(view.cards[0].groups[0].rows[0].dot, { status: 'turn', waiting: null, needsYou: false }, 'view rows carry the status dot');
  const picker = (await api.call('GET', '/api/picker')).json;
  assert.deepEqual([picker.cc.ok, picker.groups[0].rows[0].sessionId], [true, 'live1']);
  assert.equal((await api.call('DELETE', `/api/cards/${id}/sessions/live1`, {})).status, 204);
  assert.equal((await api.call('DELETE', `/api/cards/${id}/todos/${todo.json.id}`, {})).status, 204);
  assert.equal((await api.call('DELETE', `/api/cards/${id}`, {})).status, 204);
  assert.deepEqual((await api.call('GET', '/api/view')).json.cards, []);
});

test('a non-JSON POST, PATCH and DELETE is 415 and the store is unchanged', async (t) => {
  const api = await boot(t);
  const { id } = await newCard(api);
  const before = JSON.stringify(api.store.snapshot());
  for (const [method, p, body] of [['POST', '/api/cards', '{"title":"x"}'], ['PATCH', `/api/cards/${id}`, '{"title":"x"}'], ['DELETE', `/api/cards/${id}`, '{}']]) {
    for (const headers of [{ 'Content-Type': 'text/plain' }, {}]) {
      const r = await api.call(method, p, body, headers);
      assert.equal(r.status, 415, `${method} ${JSON.stringify(headers)}`);
      assert.equal(r.json.code, 'UNSUPPORTED_MEDIA_TYPE');
    }
  }
  assert.equal(JSON.stringify(api.store.snapshot()), before);
});

test('an oversize body is 413 and malformed JSON is 400; neither changes the store', async (t) => {
  const api = await boot(t);
  const big = await api.call('POST', '/api/cards', JSON.stringify({ title: 'x'.repeat(BODY_MAX) }));
  assert.deepEqual([big.status, big.json.code], [413, 'BODY_TOO_LARGE']);
  const bad = await api.call('POST', '/api/cards', '{nope');
  assert.deepEqual([bad.status, bad.json.code], [400, 'INVALID_ARGUMENT']);
  assert.deepEqual(api.store.snapshot().cards, []);
});

test('error codes: unknown card/todo/attachment 404, validation 400, bad method 405, unknown api path 404', async (t) => {
  const api = await boot(t);
  const { id } = await newCard(api);
  assert.equal((await api.call('PATCH', '/api/cards/zzz', { title: 'x' })).json.code, 'CARD_UNKNOWN');
  assert.equal((await api.call('PATCH', `/api/cards/${id}/todos/zzz`, { done: true })).json.code, 'TODO_UNKNOWN');
  assert.equal((await api.call('DELETE', `/api/cards/${id}/sessions/zzz`, {})).json.code, 'SESSION_NOT_ATTACHED');
  assert.deepEqual((await api.call('POST', '/api/cards', { title: '' })).json.code, 'INVALID_ARGUMENT');
  assert.equal((await api.call('PATCH', `/api/cards/${id}`, { bogus: 1 })).status, 400);
  assert.equal((await api.call('PUT', '/api/cards', {})).status, 405);
  const nf = await api.call('GET', '/api/nope');
  assert.deepEqual([nf.status, nf.json.code], [404, 'NOT_FOUND']);
});

test('move refuses an unknown card 404 CARD_UNKNOWN, a stale anchor 409 ANCHOR_UNKNOWN, a bad body 400, a non-JSON content type 415, GET 405; the order is unchanged after each', async (t) => {
  const api = await boot(t);
  const a = (await newCard(api, 'A')).id;
  const b = (await newCard(api, 'B')).id;
  const order = async () => (await api.call('GET', '/api/view')).json.cards.map((c) => c.id);
  const attempts = [
    ['POST', `/api/cards/zzz/move`, { before: null }, undefined, 404, 'CARD_UNKNOWN'],
    ['POST', `/api/cards/${b}/move`, { before: 'zzz' }, undefined, 409, 'ANCHOR_UNKNOWN'],
    ['POST', `/api/cards/${b}/move`, {}, undefined, 400, 'INVALID_ARGUMENT'],
    ['POST', `/api/cards/${b}/move`, { before: b }, undefined, 400, 'INVALID_ARGUMENT'],
    ['POST', `/api/cards/${b}/move`, { before: a, extra: 1 }, undefined, 400, 'INVALID_ARGUMENT'],
    ['POST', `/api/cards/${b}/move`, { before: 7 }, undefined, 400, 'INVALID_ARGUMENT'],
    ['POST', `/api/cards/${b}/move`, `{"before":"${a}"}`, { 'Content-Type': 'text/plain' }, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['GET', `/api/cards/${b}/move`, undefined, {}, 405, 'METHOD_NOT_ALLOWED'],
  ];
  for (const [method, p, body, headers, status, errCode] of attempts) {
    const r = await api.call(method, p, body, headers);
    assert.deepEqual([r.status, r.json.code], [status, errCode], `${method} ${p} ${JSON.stringify(body)}`);
    assert.deepEqual(await order(), [b, a]);
  }
});

test('attaching a conducted worker or a dead session is 409 NOT_IN_TOP_PANE; an unknown card is 404 before cc is asked', async (t) => {
  const api = await boot(t, { instances: [inst({ sessionId: 'worker', conducted: true }), inst({ sessionId: 'dead', status: 'exited' })] });
  const { id } = await newCard(api);
  for (const sessionId of ['worker', 'dead', 'never-heard-of']) {
    const r = await api.call('POST', `/api/cards/${id}/sessions`, { sessionId });
    assert.deepEqual([r.status, r.json.code], [409, 'NOT_IN_TOP_PANE'], sessionId);
  }
  assert.equal((await api.call('POST', '/api/cards/nope/sessions', { sessionId: 'worker' })).json.code, 'CARD_UNKNOWN');
  assert.deepEqual(api.store.snapshot().cards[0].sessions, []);
});

test('with cc down, attach is 503 CC_UNAVAILABLE and the view reports cc.ok:false, groups null, attachments intact', async (t) => {
  const api = await boot(t, { instances: [conductor({ sessionId: 'c1' })] });
  const { id } = await newCard(api);
  await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'c1' });
  await api.fake.close();
  const attach = await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'c1' });
  assert.deepEqual([attach.status, attach.json.code], [503, 'CC_UNAVAILABLE']);
  const view = (await api.call('GET', '/api/view')).json;
  assert.equal(view.cc.ok, false);
  assert.match(view.cc.error, /unreachable/);
  assert.equal(view.cards[0].groups, null);
  assert.deepEqual(view.cards[0].attached.map((s) => s.sessionId), ['c1']);
  const picker = (await api.call('GET', '/api/picker')).json;
  assert.deepEqual([picker.cc.ok, picker.groups], [false, []]);
});

test('with CONDUCTOR_URL unset, the view works without status and attach is 503', async (t) => {
  const api = await boot(t, { ccUrl: '' });
  const { id } = await newCard(api);
  assert.equal((await api.call('GET', '/api/view')).json.cc.ok, false);
  assert.equal((await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'x' })).status, 503);
});

test('an attachment survives its session leaving /api/instances, then shows in Inactive with the stored label and the locate reason', async (t) => {
  const api = await boot(t, { instances: [inst({ sessionId: 'a', displayLabel: 'Alpha' }), inst({ sessionId: 'b', displayLabel: 'Beta' })], locate: { a: { archived: true } } });
  const { id } = await newCard(api);
  for (const sessionId of ['a', 'b']) await api.call('POST', `/api/cards/${id}/sessions`, { sessionId });
  api.fake.instances.length = 0;
  const view = (await api.call('GET', '/api/view')).json;
  const rows = view.cards[0].groups.find((g) => g.key === 'inactive').rows;
  assert.deepEqual(rows.map((r) => [r.sessionId, r.label, r.reason]), [['a', 'Alpha', 'archived'], ['b', 'Beta', 'not found']]);
  assert.deepEqual(api.store.snapshot().cards[0].sessions.map((s) => s.sessionId), ['a', 'b'], 'nothing was pruned');
  await api.call('GET', '/api/view');
  assert.equal(api.fake.count('/locate'), 2, 'the reasons are cached across views');
});

test('a live label change refreshes the stored label on every card that attaches the session', async (t) => {
  const live = inst({ sessionId: 'a', displayLabel: 'Old' });
  const api = await boot(t, { instances: [live] });
  const c1 = (await newCard(api, 'one')).id;
  const c2 = (await newCard(api, 'two')).id;
  for (const id of [c1, c2]) await api.call('POST', `/api/cards/${id}/sessions`, { sessionId: 'a' });
  live.displayLabel = 'New';
  const view = (await api.call('GET', '/api/view')).json;
  assert.deepEqual(view.cards.map((c) => c.attached[0].label), ['New', 'New']);
  assert.deepEqual(api.store.snapshot().cards.map((c) => c.sessions[0].label), ['New', 'New']);
});

test('the CSP, nosniff and no-store headers are on 200, 404, 405, 415 and 500 responses', async (t) => {
  const api = await boot(t);
  api.store.snapshot = () => { throw new Error('boom'); };
  const results = [
    await api.call('GET', '/'),
    await api.call('GET', '/nope'),
    await api.call('GET', '/api/nope'),
    await api.call('POST', '/', '{}'),
    await api.call('POST', '/api/cards', '{}', { 'Content-Type': 'text/plain' }),
    await api.call('GET', '/api/view'),
  ];
  assert.deepEqual(results.map((r) => r.status), [200, 404, 404, 405, 415, 500]);
  for (const r of results) {
    assert.equal(r.headers.get('content-security-policy'), CSP);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
});

test('the host URLs and traversal answer a plain-text 404; the UI files are served', async (t) => {
  const api = await boot(t);
  for (const p of ['/pluginBridge.js', '/pluginTheme.css', '/../package.json', '/%2e%2e/package.json', '/..%2fserver.js', '/src/config.js', '/index.html%00']) {
    const r = await api.call('GET', p);
    assert.equal(r.status, 404, p);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
  }
  assert.equal((await api.call('GET', '/index.html')).status, 200);
  assert.equal((await api.call('GET', '/style.css')).status, 200);
});

test('500 store errors name the errno code but never leak the data path; the full error is logged', async (t) => {
  const logged = [];
  let leak;
  const api = await boot(t, {
    storeLog: (...args) => logged.push(args),
    storeFs: (dir) => {
      leak = path.join(dir, 'focus.json');
      const boom = () => Promise.reject(Object.assign(new Error(`EACCES: permission denied, open '${leak}'`), { code: 'EACCES' }));
      return { ...fs, rename: boom, open: boom };
    },
  });
  const r = await api.call('POST', '/api/cards', { title: 'x' });
  assert.deepEqual([r.status, r.json.code], [500, 'STORE_WRITE_FAILED']);
  assert.match(r.json.error, /EACCES/);
  assert.equal(r.text.includes(api.dir), false, 'no absolute path in the body');
  assert.equal(r.text.includes('focus.json') && r.text.includes('/'), false);
  assert.equal(logged.length, 1, 'the failure was logged once');
  const err = logged[0].find((a) => a instanceof Error);
  assert.ok(err?.message.includes(leak), 'the caught error, path included, reached the server-side log');
});

test('an unreadable store reports a fixed message with the errno code and no path', async (t) => {
  const logged = [];
  const api = await boot(t, {
    storeLog: (...args) => logged.push(args),
    storeFs: (dir) => ({ ...fs, readFile: () => Promise.reject(Object.assign(new Error(`EACCES: denied '${dir}/focus.json'`), { code: 'EACCES' })) }),
  });
  const r = await api.call('GET', '/api/view');
  assert.deepEqual([r.status, r.json.code], [500, 'STORE_UNREADABLE']);
  assert.match(r.json.error, /EACCES/);
  assert.equal(r.text.includes(api.dir), false);
  assert.equal(logged.length, 1, 'the read failure was logged once');
  assert.ok(logged[0].find((a) => a instanceof Error)?.message.includes(`${api.dir}/focus.json`), 'the caught error, path included, reached the log');
});

test('a corrupt store file is 500 STORE_UNREADABLE with no path or file content in the body, and the parse error is logged', async (t) => {
  const logged = [];
  const api = await boot(t, {
    storeLog: (...args) => logged.push(args),
    storeFs: () => ({ ...fs, readFile: () => Promise.resolve('{ SECRET-not-json') }),
  });
  const r = await api.call('GET', '/api/view');
  assert.deepEqual([r.status, r.json.code], [500, 'STORE_UNREADABLE']);
  assert.equal(r.text.includes(api.dir), false);
  assert.equal(r.text.includes('SECRET'), false, 'no file content in the body');
  assert.equal(logged.length, 1, 'the parse failure was logged once');
  assert.ok(logged[0].some((a) => a instanceof SyntaxError), 'the caught parse error reached the log');
  assert.ok(logged[0].some((a) => typeof a === 'string' && a.includes(api.dir)), 'the log line names the file');
});
