import test from 'node:test';
import assert from 'node:assert/strict';
import nodeFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../src/store.js';
import * as m from '../../src/model.js';

async function tmp(t) {
  const dir = await nodeFs.mkdtemp(path.join(os.tmpdir(), 'focus-store-'));
  t.after(() => nodeFs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function open(dir, opts = {}) {
  const s = createStore({ dir, ...opts });
  await s.load();
  return s;
}
const add = (title) => (doc) => m.createCard(doc, { title });

test('a missing file loads an empty doc and writes nothing until the first mutation', async (t) => {
  const dir = path.join(await tmp(t), 'data');
  const s = await open(dir);
  assert.deepEqual(s.snapshot(), { version: 1, cards: [] });
  await assert.rejects(nodeFs.stat(dir), { code: 'ENOENT' });
});

test('the data dir is created 0700 and focus.json 0600', async (t) => {
  const dir = path.join(await tmp(t), 'data');
  const s = await open(dir);
  await s.mutate(add('a'));
  assert.equal((await nodeFs.stat(dir)).mode & 0o777, 0o700);
  assert.equal((await nodeFs.stat(path.join(dir, 'focus.json'))).mode & 0o777, 0o600);
  assert.deepEqual((await nodeFs.readdir(dir)), ['focus.json'], 'no tmp file left behind');
});

test('state persists across a fresh store on the same dir (a restart)', async (t) => {
  const dir = await tmp(t);
  const s1 = await open(dir);
  const card = await s1.mutate(add('persisted'));
  await s1.mutate((doc) => m.addTodo(doc, card.id, { text: 'todo' }));
  const s2 = await open(dir);
  assert.deepEqual(s2.snapshot().cards.map((c) => [c.title, c.todos.length]), [['persisted', 1]]);
});

test('50 concurrent mutations all persist: none is lost', async (t) => {
  const dir = await tmp(t);
  const s = await open(dir);
  await Promise.all(Array.from({ length: 50 }, (_, i) => s.mutate(add(`c${i}`))));
  assert.equal(s.snapshot().cards.length, 50);
  assert.equal((await open(dir)).snapshot().cards.length, 50);
});

test('a failed write leaves focus.json byte-identical, no tmp file, the in-memory doc unchanged, and the store usable', async (t) => {
  const dir = await tmp(t);
  let fail = false;
  const fs = { ...nodeFs, rename: (...a) => (fail ? Promise.reject(new Error('disk gone')) : nodeFs.rename(...a)) };
  const s = await open(dir, { fs });
  await s.mutate(add('kept'));
  const before = await nodeFs.readFile(path.join(dir, 'focus.json'));
  fail = true;
  await assert.rejects(s.mutate(add('lost')), { code: 'STORE_WRITE_FAILED' });
  assert.deepEqual(await nodeFs.readFile(path.join(dir, 'focus.json')), before);
  assert.deepEqual(await nodeFs.readdir(dir), ['focus.json']);
  assert.deepEqual(s.snapshot().cards.map((c) => c.title), ['kept']);
  fail = false;
  await s.mutate(add('after'));
  assert.deepEqual(s.snapshot().cards.map((c) => c.title), ['kept', 'after']);
});

test('an op that throws writes nothing and does not break the queue', async (t) => {
  const dir = await tmp(t);
  const s = await open(dir);
  await assert.rejects(s.mutate(() => { throw new m.FocusError('CARD_UNKNOWN', 404, 'x'); }), { code: 'CARD_UNKNOWN' });
  await assert.rejects(nodeFs.stat(path.join(dir, 'focus.json')), { code: 'ENOENT' });
  await s.mutate(add('ok'));
  assert.equal(s.snapshot().cards.length, 1);
});

test('a snapshot is a copy: mutating it does not change the store', async (t) => {
  const s = await open(await tmp(t));
  await s.mutate(add('a'));
  s.snapshot().cards[0].title = 'tampered';
  assert.equal(s.snapshot().cards[0].title, 'a');
});

test('corrupt JSON makes every call throw STORE_UNREADABLE and leaves the file untouched', async (t) => {
  const dir = await tmp(t);
  const file = path.join(dir, 'focus.json');
  await nodeFs.writeFile(file, '{ not json');
  const s = await open(dir);
  assert.throws(() => s.snapshot(), { code: 'STORE_UNREADABLE' });
  await assert.rejects(s.mutate(add('x')), { code: 'STORE_UNREADABLE' });
  assert.equal(await nodeFs.readFile(file, 'utf8'), '{ not json');
});

test('an unsupported version throws STORE_VERSION_UNSUPPORTED and leaves the file untouched', async (t) => {
  const dir = await tmp(t);
  const file = path.join(dir, 'focus.json');
  const body = JSON.stringify({ version: 2, cards: [] });
  await nodeFs.writeFile(file, body);
  const s = await open(dir);
  assert.throws(() => s.snapshot(), { code: 'STORE_VERSION_UNSUPPORTED' });
  await assert.rejects(s.mutate(add('x')), { code: 'STORE_VERSION_UNSUPPORTED' });
  assert.equal(await nodeFs.readFile(file, 'utf8'), body);
});

const titles = (s) => s.snapshot().cards.map((c) => c.title);

test('a focus.json in the current format with no order field loads with cards in file order and is not rewritten by load or snapshot', async (t) => {
  const dir = await tmp(t);
  const file = path.join(dir, 'focus.json');
  const raw = JSON.stringify({ version: 1, cards: ['z', 'a', 'm'].map((title) => ({ id: `id-${title}`, title, description: '', todos: [], sessions: [] })) }, null, 2);
  await nodeFs.writeFile(file, raw);
  const before = await nodeFs.readFile(file);
  const s = await open(dir);
  assert.deepEqual(titles(s), ['z', 'a', 'm']);
  s.snapshot();
  assert.deepEqual(await nodeFs.readFile(file), before);
  assert.deepEqual(await nodeFs.readdir(dir), ['focus.json']);
});

test('a move persists across a restart', async (t) => {
  const dir = await tmp(t);
  const s1 = await open(dir);
  await s1.mutate(add('a'));
  await s1.mutate(add('b'));
  const c = await s1.mutate(add('c'));
  await s1.mutate((doc) => m.moveCard(doc, c.id, { before: doc.cards[0].id }));
  assert.deepEqual(titles(await open(dir)), ['c', 'a', 'b']);
});

test('a refused move leaves focus.json byte-identical', async (t) => {
  const dir = await tmp(t);
  const s = await open(dir);
  const a = await s.mutate(add('a'));
  await s.mutate(add('b'));
  const before = await nodeFs.readFile(path.join(dir, 'focus.json'));
  await assert.rejects(s.mutate((doc) => m.moveCard(doc, a.id, { before: 'gone' })), { code: 'ANCHOR_UNKNOWN' });
  await assert.rejects(s.mutate((doc) => m.moveCard(doc, 'gone', { before: null })), { code: 'CARD_UNKNOWN' });
  assert.deepEqual(await nodeFs.readFile(path.join(dir, 'focus.json')), before);
  assert.deepEqual(titles(s), ['a', 'b']);
});
