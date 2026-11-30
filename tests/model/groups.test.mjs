import test from 'node:test';
import assert from 'node:assert/strict';
import { attachedGroups, pickerGroups, liveInstanceFor, dotOf, GROUP_ORDER, HEADINGS } from '../../src/groups.js';
import { inst, conductor } from '../helpers/fixtures.mjs';

const att = (...sids) => sids.map((sessionId) => ({ sessionId, label: `stored ${sessionId}` }));
const keys = (groups) => groups.map((g) => g.key);

test('each attached live session lands in the group stripGroupOf gives it, with its entryReason', () => {
  const list = [
    inst({ sessionId: 'w', awaitingUser: 'plan' }),
    inst({ sessionId: 'r', status: 'turn' }),
    inst({ sessionId: 'f', turnEndSeq: 2, viewedSeq: 0 }),
  ];
  const g = attachedGroups(att('w', 'r', 'f'), list, new Map());
  assert.deepEqual(keys(g), ['waiting', 'running', 'finished']);
  assert.equal(g[0].rows[0].reason, 'plan approval · idle');
  assert.equal(g[1].rows[0].reason, 'working');
  assert.deepEqual([g[2].rows[0].reason, g[2].rows[0].unread], ['turn ended · unread', true]);
});

test('Inactive holds a listed exited and a listed crashed session (reason is the status) and an absent one with its resolved reason', () => {
  const list = [inst({ sessionId: 'x', status: 'exited', displayLabel: 'gone' }), inst({ sessionId: 'c', status: 'crashed' })];
  const reasons = new Map([['a', 'archived'], ['e', 'ended'], ['n', 'not found']]);
  const g = attachedGroups(att('x', 'c', 'a', 'e', 'n'), list, reasons);
  assert.deepEqual(keys(g), ['inactive']);
  assert.deepEqual(g[0].rows.map((r) => [r.sessionId, r.reason]), [['x', 'exited'], ['c', 'crashed'], ['a', 'archived'], ['e', 'ended'], ['n', 'not found']]);
  assert.equal(g[0].rows[0].label, 'gone', 'a listed dead instance shows its displayLabel');
  assert.equal(g[0].rows[2].label, 'stored a', 'an unlisted one shows the stored label');
});

test('a live instance beats a dead one that shares its session id', () => {
  const list = [inst({ sessionId: 'd', status: 'exited' }), inst({ sessionId: 'd', status: 'turn' })];
  assert.equal(liveInstanceFor('d', list).live, true);
  assert.equal(liveInstanceFor('d', [...list].reverse()).live, true);
  assert.deepEqual(keys(attachedGroups(att('d'), list, new Map())), ['running']);
  assert.equal(liveInstanceFor('nope', list), null);
});

test('live rows follow top-pane order (conductor first, newest first); inactive rows follow attach order', () => {
  const list = [
    inst({ sessionId: 'old', status: 'turn', lastResponseAt: 1 }),
    inst({ sessionId: 'new', status: 'turn', lastResponseAt: 9 }),
    conductor({ sessionId: 'cond', status: 'turn', lastResponseAt: 0 }),
  ];
  const g = attachedGroups(att('old', 'new', 'cond', 'z2', 'z1'), list, new Map());
  assert.deepEqual(g.find((x) => x.key === 'running').rows.map((r) => r.sessionId), ['cond', 'new', 'old']);
  assert.deepEqual(g.find((x) => x.key === 'inactive').rows.map((r) => r.sessionId), ['z2', 'z1']);
});

test('empty groups are omitted and groups follow GROUP_ORDER; headings use cc words plus Inactive', () => {
  assert.deepEqual(attachedGroups([], [], new Map()), []);
  const g = attachedGroups(att('gone', 'f'), [inst({ sessionId: 'f' })], new Map([['gone', 'ended']]));
  assert.deepEqual(keys(g), ['finished', 'inactive']);
  assert.deepEqual(GROUP_ORDER, ['waiting', 'running', 'finished', 'inactive']);
  assert.deepEqual(HEADINGS, { waiting: 'Waiting on you', running: 'Running', finished: 'Finished', inactive: 'Inactive' });
  assert.deepEqual(g.map((x) => x.heading), ['Finished', 'Inactive']);
});

test('a live session outside the top pane (a conducted worker) is still shown live, after top-pane rows', () => {
  const list = [inst({ sessionId: 'w', conducted: true, status: 'turn' }), inst({ sessionId: 'h', status: 'turn' })];
  const g = attachedGroups(att('w', 'h'), list, new Map());
  assert.deepEqual(g[0].rows.map((r) => r.sessionId), ['h', 'w']);
});

test('pickerGroups is exactly the top-pane set: conductors and hand sessions, no workers, dead or sessionless rows', () => {
  const list = [
    conductor({ sessionId: 'c', awaitingUser: 'question' }),
    inst({ sessionId: 'h', status: 'turn' }),
    inst({ sessionId: 'w', conducted: true }),
    inst({ sessionId: 'dead', status: 'exited' }),
    inst({ sessionId: null }),
  ];
  const g = pickerGroups(list);
  assert.deepEqual(keys(g), ['waiting', 'running']);
  assert.deepEqual(g.flatMap((x) => x.rows.map((r) => r.sessionId)), ['c', 'h']);
});

test('only a Finished row is unread (bold): a waiting or running row with unread turn marks is not, in cards and in the picker', () => {
  const marks = { turnEndSeq: 5, viewedSeq: 0 };
  const list = [
    inst({ sessionId: 'w', awaitingUser: 'question', ...marks }),
    inst({ sessionId: 'r', status: 'turn', ...marks }),
    inst({ sessionId: 'f', ...marks }),
  ];
  const unread = (groups) => Object.fromEntries(groups.flatMap((g) => g.rows.map((r) => [r.sessionId, r.unread])));
  const expected = { w: false, r: false, f: true };
  assert.deepEqual(unread(attachedGroups(att('w', 'r', 'f'), list, new Map())), expected);
  assert.deepEqual(unread(pickerGroups(list)), expected);
});

test('dotOf follows cc\'s dotState: status defaults to offline, waiting needs idle, needsYou needs a live status', () => {
  const cases = [
    [{ status: 'idle', awaitingWake: true }, { status: 'idle', waiting: 'worker', needsYou: false }],
    [{ status: 'idle', waitingOnJob: true }, { status: 'idle', waiting: 'job', needsYou: false }],
    [{ status: 'idle', awaitingWake: true, waitingOnJob: true }, { status: 'idle', waiting: 'worker', needsYou: false }],
    [{ status: 'turn', awaitingWake: true }, { status: 'turn', waiting: null, needsYou: false }],
    [{ status: 'turn', awaitingUser: 'plan' }, { status: 'turn', waiting: null, needsYou: true }],
    [{ status: 'exited', awaitingUser: 'question' }, { status: 'exited', waiting: null, needsYou: false }],
    [{ status: 'crashed', awaitingUser: 'question' }, { status: 'crashed', waiting: null, needsYou: false }],
    [{ status: null, awaitingUser: 'question' }, { status: 'offline', waiting: null, needsYou: false }],
    [{}, { status: 'offline', waiting: null, needsYou: false }],
  ];
  for (const [input, want] of cases) assert.deepEqual(dotOf(input), want, JSON.stringify(input));
});

test('every row carries a dot: live rows from their run state (displayStatus first), listed dead ones exited/crashed, unlisted ones offline', () => {
  const list = [
    inst({ sessionId: 'w', awaitingUser: 'plan', status: 'turn' }),
    inst({ sessionId: 'j', waitingOnJob: true }),
    inst({ sessionId: 'd', status: 'idle', displayStatus: 'turn' }),
    inst({ sessionId: 'x', status: 'exited' }),
    inst({ sessionId: 'c', status: 'crashed' }),
  ];
  const rows = Object.fromEntries(attachedGroups(att('w', 'j', 'd', 'x', 'c', 'gone'), list, new Map([['gone', 'ended']])).flatMap((g) => g.rows.map((r) => [r.sessionId, r.dot])));
  assert.deepEqual(rows, {
    w: { status: 'turn', waiting: null, needsYou: true },
    j: { status: 'idle', waiting: 'job', needsYou: false },
    d: { status: 'turn', waiting: null, needsYou: false },
    x: { status: 'exited', waiting: null, needsYou: false },
    c: { status: 'crashed', waiting: null, needsYou: false },
    gone: { status: 'offline', waiting: null, needsYou: false },
  });
  const picker = pickerGroups(list).flatMap((g) => g.rows);
  assert.ok(picker.length > 0);
  for (const r of picker) assert.deepEqual(r.dot, rows[r.sessionId], r.sessionId);
});
