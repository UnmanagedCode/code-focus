import test from 'node:test';
import assert from 'node:assert/strict';
import { waitingOn, stripGroupOf, runLabel, askLabel, entryReason, unreadCount, topLevelEntries } from '../../src/ccMirror.js';
import { inst, conductor } from '../helpers/fixtures.mjs';

test('waitingOn: a non-idle status is never waiting; idle+wake is worker and beats job; idle+job is job; plain idle is null', () => {
  assert.equal(waitingOn('turn', true, true), null);
  assert.equal(waitingOn('idle', true, true), 'worker');
  assert.equal(waitingOn('idle', false, true), 'job');
  assert.equal(waitingOn('idle', false, false), null);
});

test('stripGroupOf: not live → null; awaitingUser beats every run state; idle not waiting → finished; idle waiting and busy states → running', () => {
  const e = (o) => ({ live: true, status: 'idle', awaitingWake: false, waitingOnJob: false, awaitingUser: null, ...o });
  assert.equal(stripGroupOf(e({ live: false })), null);
  assert.equal(stripGroupOf(e({ awaitingUser: 'plan', status: 'turn' })), 'waiting');
  assert.equal(stripGroupOf(e({ awaitingUser: 'question' })), 'waiting');
  assert.equal(stripGroupOf(e({})), 'finished');
  assert.equal(stripGroupOf(e({ awaitingWake: true })), 'running');
  assert.equal(stripGroupOf(e({ waitingOnJob: true })), 'running');
  for (const status of ['turn', 'running', 'starting']) assert.equal(stripGroupOf(e({ status })), 'running');
});

test('runLabel: idle reads on a worker / on a job / idle; turn and running read running; others pass through; never "busy"', () => {
  assert.equal(runLabel('idle', true), 'on a worker');
  assert.equal(runLabel('idle', false, true), 'on a job');
  assert.equal(runLabel('idle'), 'idle');
  assert.equal(runLabel('turn'), 'running');
  assert.equal(runLabel('running'), 'running');
  assert.equal(runLabel('starting'), 'starting');
  for (const s of ['idle', 'turn', 'running', 'starting', 'exited', 'crashed']) assert.notEqual(runLabel(s), 'busy');
});

test('askLabel: the text source wins over plan; plan reads plan approval; anything else reads question', () => {
  assert.equal(askLabel('plan', 'text'), 'asked in text');
  assert.equal(askLabel('plan', 'tool'), 'plan approval');
  assert.equal(askLabel('question', 'tool'), 'question');
  assert.equal(askLabel(null, null), 'question');
});

test('entryReason: waiting is the ask · run composite; running is the wait label or working; finished flags unread', () => {
  assert.equal(entryReason({ status: 'idle', awaitingUser: 'plan', awaitingWake: true }, 'waiting'), 'plan approval · on a worker');
  assert.equal(entryReason({ status: 'turn', awaitingUser: 'question', awaitingUserSource: 'text' }, 'waiting'), 'asked in text · running');
  assert.equal(entryReason({ status: 'idle', waitingOnJob: true }, 'running'), 'on a job');
  assert.equal(entryReason({ status: 'turn' }, 'running'), 'working');
  assert.equal(entryReason({ status: 'idle' }, 'finished', true), 'turn ended · unread');
  assert.equal(entryReason({ status: 'idle' }, 'finished', false), 'turn ended');
});

test('unreadCount: clamped at 0 and missing marks count as 0', () => {
  assert.equal(unreadCount({ turnEndSeq: 5, viewedSeq: 2 }), 3);
  assert.equal(unreadCount({ turnEndSeq: 1, viewedSeq: 4 }), 0);
  assert.equal(unreadCount({}), 0);
  assert.equal(unreadCount({ turnEndSeq: null, viewedSeq: null }), 0);
});

test('topLevelEntries: live hand and conductor sessions in; conducted workers, section leads, dead and sessionless rows out', () => {
  const hand = inst({ sessionId: 'hand' });
  const cond = conductor({ sessionId: 'cond' });
  const out = [
    inst({ sessionId: 'worker', conducted: true }),
    conductor({ sessionId: 'lead', conducted: true }),
    inst({ sessionId: 'dead', status: 'exited' }),
    inst({ sessionId: 'crashed', status: 'crashed' }),
    conductor({ sessionId: 'deadc', status: 'exited' }),
    inst({ sessionId: null }),
    conductor({ sessionId: null }),
  ];
  const sids = topLevelEntries([...out, hand, cond]).map((e) => e.sessionId);
  assert.deepEqual(sids.sort(), ['cond', 'hand']);
});

test('topLevelEntries: conductors come first, each part by activity descending, status is displayStatus over status', () => {
  const list = [
    inst({ sessionId: 'h-old', lastResponseAt: 10 }),
    conductor({ sessionId: 'c-old', lastResponseAt: 5 }),
    inst({ sessionId: 'h-new', lastResponseAt: 90, status: 'idle', displayStatus: 'turn' }),
    conductor({ sessionId: 'c-new', lastResponseAt: 50 }),
    inst({ sessionId: 'h-created', lastResponseAt: null, createdAt: 50 }),
  ];
  const entries = topLevelEntries(list);
  assert.deepEqual(entries.map((e) => e.sessionId), ['c-new', 'c-old', 'h-new', 'h-created', 'h-old']);
  assert.equal(entries.find((e) => e.sessionId === 'h-new').status, 'turn');
});

test('topLevelEntries: a later dead instance of a conductor session removes it; unread follows the turn marks', () => {
  const list = [conductor({ sessionId: 'c', turnEndSeq: 3, viewedSeq: 1 }), conductor({ sessionId: 'c', status: 'exited' })];
  assert.deepEqual(topLevelEntries(list), []);
  assert.equal(topLevelEntries([inst({ sessionId: 'u', turnEndSeq: 3, viewedSeq: 1 })])[0].unread, true);
  assert.equal(topLevelEntries([inst({ sessionId: 'r', turnEndSeq: 3, viewedSeq: 3 })])[0].unread, false);
});
