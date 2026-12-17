import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../../src/model.js';

const ids = () => { let n = 0; return () => `id${++n}`; };
const fresh = () => m.emptyDoc();
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test('a card is created with a trimmed required title and a verbatim default-empty description', () => {
  const doc = fresh();
  const card = m.createCard(doc, { title: '  Ship it  ' }, ids());
  assert.deepEqual([card.title, card.description, card.todos, card.sessions], ['Ship it', '', [], []]);
  const withDesc = m.createCard(doc, { title: 't', description: '  keep\n  spacing ' }, ids());
  assert.equal(withDesc.description, '  keep\n  spacing ');
  assert.equal(code(() => m.createCard(doc, { title: '   ' })), 'INVALID_ARGUMENT');
  assert.equal(code(() => m.createCard(doc, {})), 'INVALID_ARGUMENT');
  assert.equal(doc.cards.length, 2, 'refused creates leave the doc untouched');
});

test('length limits: title, description and todo text beyond their limits are refused, at the limit accepted', () => {
  const doc = fresh();
  assert.ok(m.createCard(doc, { title: 'x'.repeat(m.TITLE_MAX), description: 'd'.repeat(m.DESCRIPTION_MAX) }, ids()));
  assert.equal(code(() => m.createCard(doc, { title: 'x'.repeat(m.TITLE_MAX + 1) })), 'INVALID_ARGUMENT');
  assert.equal(code(() => m.createCard(doc, { title: 't', description: 'd'.repeat(m.DESCRIPTION_MAX + 1) })), 'INVALID_ARGUMENT');
  const id = doc.cards[0].id;
  assert.equal(code(() => m.addTodo(doc, id, { text: 'x'.repeat(m.TODO_MAX + 1) })), 'INVALID_ARGUMENT');
});

test('a card is edited and deleted; an unknown PATCH key is refused; an invalid field leaves the card unchanged', () => {
  const doc = fresh();
  const { id } = m.createCard(doc, { title: 'a', description: 'b' }, ids());
  m.updateCard(doc, id, { title: 'A' });
  assert.deepEqual([doc.cards[0].title, doc.cards[0].description], ['A', 'b']);
  assert.equal(code(() => m.updateCard(doc, id, { title: 'ok', bogus: 1 })), 'INVALID_ARGUMENT');
  assert.equal(code(() => m.updateCard(doc, id, { title: 'changed', description: 5 })), 'INVALID_ARGUMENT');
  assert.equal(doc.cards[0].title, 'A');
  assert.equal(code(() => m.updateCard(doc, 'nope', { title: 'x' })), 'CARD_UNKNOWN');
  m.deleteCard(doc, id);
  assert.deepEqual(doc.cards, []);
  assert.equal(code(() => m.deleteCard(doc, id)), 'CARD_UNKNOWN');
});

test('todos: add, edit, tick, untick, delete; a ticked todo stays in the list with done:true', () => {
  const doc = fresh();
  const next = ids();
  const { id } = m.createCard(doc, { title: 'c' }, next);
  const t1 = m.addTodo(doc, id, { text: ' first ' }, next);
  const t2 = m.addTodo(doc, id, { text: 'second' }, next);
  assert.deepEqual(doc.cards[0].todos.map((t) => t.text), ['first', 'second'], 'insertion order');
  m.updateTodo(doc, id, t1.id, { done: true });
  assert.deepEqual(doc.cards[0].todos.map((t) => [t.text, t.done]), [['first', true], ['second', false]]);
  m.updateTodo(doc, id, t1.id, { done: false, text: 'first!' });
  assert.deepEqual([doc.cards[0].todos[0].text, doc.cards[0].todos[0].done], ['first!', false]);
  assert.equal(code(() => m.updateTodo(doc, id, t1.id, { done: 'yes' })), 'INVALID_ARGUMENT');
  assert.equal(code(() => m.updateTodo(doc, id, 'nope', { done: true })), 'TODO_UNKNOWN');
  m.deleteTodo(doc, id, t2.id);
  assert.equal(doc.cards[0].todos.length, 1);
  assert.equal(code(() => m.deleteTodo(doc, id, t2.id)), 'TODO_UNKNOWN');
});

test('attach is idempotent: a repeat returns created:false and adds nothing', () => {
  const doc = fresh();
  const { id } = m.createCard(doc, { title: 'c' }, ids());
  assert.equal(m.attach(doc, id, 'sess-1', 'L').created, true);
  assert.equal(m.attach(doc, id, 'sess-1', 'other').created, false);
  assert.deepEqual(doc.cards[0].sessions, [{ sessionId: 'sess-1', label: 'L' }]);
});

test('one session attaches to two cards; detach removes it from one card only; an unattached detach is SESSION_NOT_ATTACHED', () => {
  const doc = fresh();
  const next = ids();
  const a = m.createCard(doc, { title: 'a' }, next).id;
  const b = m.createCard(doc, { title: 'b' }, next).id;
  m.attach(doc, a, 's', 'L');
  m.attach(doc, b, 's', 'L');
  m.detach(doc, a, 's');
  assert.deepEqual(doc.cards.map((c) => c.sessions.length), [1, 0], 'b is listed first, a was detached');
  assert.equal(code(() => m.detach(doc, a, 's')), 'SESSION_NOT_ATTACHED');
});

test('refreshLabels updates every attachment of the session and reports whether anything changed', () => {
  const doc = fresh();
  const next = ids();
  const a = m.createCard(doc, { title: 'a' }, next).id;
  const b = m.createCard(doc, { title: 'b' }, next).id;
  m.attach(doc, a, 's', 'old');
  m.attach(doc, b, 's', 'old');
  m.attach(doc, b, 't', 'keep');
  assert.equal(m.refreshLabels(doc, new Map([['s', 'new']])), true);
  assert.deepEqual(doc.cards.flatMap((c) => c.sessions.map((s) => s.label)), ['new', 'keep', 'new']);
  assert.equal(m.refreshLabels(doc, new Map([['s', 'new']])), false);
});

test('a malformed session id is refused (traversal, empty, spaces, over-long, non-string)', () => {
  const doc = fresh();
  const { id } = m.createCard(doc, { title: 'c' }, ids());
  for (const bad of ['', '../x', 'a b', 'x'.repeat(129), null, 5, 'a/b']) {
    assert.equal(code(() => m.attach(doc, id, bad, 'L')), 'INVALID_ARGUMENT', String(bad));
  }
  assert.deepEqual(doc.cards[0].sessions, []);
});

const order = (doc) => doc.cards.map((c) => c.id);
// Created in reverse so the list reads id1(a), id2(b), id3(c).
const three = () => { const doc = fresh(); for (const [t, id] of [['c', 'id3'], ['b', 'id2'], ['a', 'id1']]) m.createCard(doc, { title: t }, () => id); return doc; };

test("moveCard puts a card before its anchor, or at the end with before:null, keeping the others' relative order", () => {
  const doc = three();
  m.moveCard(doc, 'id3', { before: 'id1' });
  assert.deepEqual(order(doc), ['id3', 'id1', 'id2']);
  m.moveCard(doc, 'id3', { before: null });
  assert.deepEqual(order(doc), ['id1', 'id2', 'id3']);
  m.moveCard(doc, 'id1', { before: 'id3' });
  assert.deepEqual(order(doc), ['id2', 'id1', 'id3']);
  assert.deepEqual(doc.cards.map((c) => c.title), ['b', 'a', 'c'], 'cards keep their content');
});

test('moving a card to the place it already holds leaves the order unchanged', () => {
  const doc = three();
  m.moveCard(doc, 'id1', { before: 'id2' });
  m.moveCard(doc, 'id3', { before: null });
  m.moveCard(doc, 'id2', { before: 'id3' });
  assert.deepEqual(order(doc), ['id1', 'id2', 'id3']);
});

test('moveCard refuses an unknown card (CARD_UNKNOWN), an unknown anchor (ANCHOR_UNKNOWN), itself as anchor, a missing before, an extra key or a non-string anchor (INVALID_ARGUMENT), and leaves the doc unchanged', () => {
  const doc = three();
  const before = JSON.stringify(doc);
  assert.equal(code(() => m.moveCard(doc, 'zzz', { before: null })), 'CARD_UNKNOWN');
  assert.equal(code(() => m.moveCard(doc, 'id1', { before: 'zzz' })), 'ANCHOR_UNKNOWN');
  for (const body of [{ before: 'id1' }, {}, { before: null, extra: 1 }, { before: 5 }, { before: undefined }, null, [], 'x']) {
    assert.equal(code(() => m.moveCard(doc, 'id1', body)), 'INVALID_ARGUMENT', JSON.stringify(body));
  }
  assert.equal(JSON.stringify(doc), before);
});

test('createCard puts each new card first', () => {
  const doc = fresh();
  const made = ['id1', 'id2', 'id3'].map((id) => m.createCard(doc, { title: id }, () => id));
  assert.deepEqual(order(doc), ['id3', 'id2', 'id1']);
  assert.equal(doc.cards[0], made[2], 'the returned card is the first in the list');
});

test('a card created after a move lands first, the others keep their order', () => {
  const doc = three();
  m.moveCard(doc, 'id3', { before: 'id1' });
  m.createCard(doc, { title: 'd' }, () => 'id4');
  assert.deepEqual(order(doc), ['id4', 'id3', 'id1', 'id2']);
  m.deleteCard(doc, 'id1');
  assert.deepEqual(order(doc), ['id4', 'id3', 'id2'], 'a delete keeps the others\' relative order');
});
