import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as mirror from '../../src/ccMirror.js';
import { inst, conductor } from '../helpers/fixtures.mjs';

// Compares each port with code-conductor's own source. Run with RUN_CC_MIRROR=1 and CC_PROJECTS_ROOT set.
const run = process.env.RUN_CC_MIRROR === '1';
const ccRoot = () => path.join(process.env.CC_PROJECTS_ROOT, 'code-conductor');
const load = (rel) => import(pathToFileURL(path.join(ccRoot(), rel)).href);

const STATUSES = ['idle', 'turn', 'running', 'starting', 'exited', 'crashed', null];
const BOOLS = [false, true];
const KINDS = [null, 'question', 'plan'];
const SOURCES = [null, 'tool', 'text'];

test('every mirrored label and group function equals cc’s over the full input cross-product', { skip: !run }, async () => {
  const cc = await load('shared/needsYou.ts');
  const marks = await load('shared/unreadMarks.ts');
  const conductors = await load('shared/conductors.ts');
  let n = 0;
  for (const status of STATUSES) for (const wake of BOOLS) for (const job of BOOLS) {
    assert.equal(mirror.waitingOn(status, wake, job), cc.waitingOn(status, wake, job));
    assert.equal(mirror.runLabel(status, wake, job), cc.runLabel(status, wake, job));
    assert.equal(mirror.isLiveStatus(status), conductors.isLiveStatus(status));
    for (const kind of KINDS) for (const source of SOURCES) for (const live of BOOLS) {
      const e = { live, status, awaitingWake: wake, waitingOnJob: job, awaitingUser: kind, awaitingUserSource: source };
      const group = cc.stripGroupOf(e);
      assert.equal(mirror.stripGroupOf(e), group);
      assert.equal(mirror.askLabel(kind, source), cc.askLabel(kind, source));
      for (const unread of BOOLS) {
        if (group) assert.equal(mirror.entryReason(e, group, unread), cc.entryReason(e, group, unread));
        n += 1;
      }
    }
  }
  for (const turnEndSeq of [undefined, null, 0, 3, 7]) for (const viewedSeq of [undefined, null, 0, 3, 9]) {
    assert.equal(mirror.unreadCount({ turnEndSeq, viewedSeq }), marks.unreadCount({ turnEndSeq, viewedSeq }));
  }
  assert.ok(n > 1000);
});

test('topLevelEntries yields cc’s sessions in cc’s order, and each entry’s group equals deriveStrip’s', { skip: !run }, async () => {
  const cc = await load('shared/needsYou.ts');
  const { deriveConductors } = await load('shared/conductors.ts');
  const lists = [
    [
      inst({ sessionId: 'h1', status: 'turn', lastResponseAt: 5 }),
      inst({ sessionId: 'h2', awaitingUser: 'plan', lastResponseAt: 50 }),
      inst({ sessionId: 'h3', turnEndSeq: 2, lastResponseAt: 20 }),
      inst({ sessionId: 'h4', awaitingWake: true, lastResponseAt: 20 }),
      inst({ sessionId: 'h5', waitingOnJob: true, createdAt: 30 }),
      inst({ sessionId: 'w', conducted: true }),
      inst({ sessionId: 'x', status: 'exited' }),
      inst({ sessionId: null }),
      conductor({ sessionId: 'c1', lastResponseAt: 1, status: 'turn' }),
      conductor({ sessionId: 'c2', lastResponseAt: 99, awaitingUser: 'question' }),
      conductor({ sessionId: 'lead', conducted: true }),
      conductor({ sessionId: 'cdead', status: 'crashed' }),
      conductor({ sessionId: null }),
    ],
    [inst({ sessionId: 'only', displayStatus: 'turn', status: 'idle' })],
    [],
  ];
  for (const instances of lists) {
    const live = deriveConductors({ instances }).live;
    const theirs = cc.topLevelEntries({ conductors: live, instances });
    const ours = mirror.topLevelEntries(instances);
    assert.deepEqual(ours.map((e) => e.sessionId), theirs.map((e) => e.sessionId));
    const strip = cc.deriveStrip({ conductors: live, instances });
    for (const key of mirror.STRIP_ORDER) {
      assert.deepEqual(ours.filter((e) => mirror.stripGroupOf(e) === key).map((e) => e.sessionId), strip[key].map((e) => e.sessionId));
    }
    for (const e of ours) {
      const t = theirs.find((x) => x.sessionId === e.sessionId);
      assert.equal(e.status, t.status);
      assert.equal(e.conductor, t.conductor);
    }
  }
});

test('STRIP_HEADS equals the HEADS literal in cc’s Strip.tsx', { skip: !run }, () => {
  const src = fs.readFileSync(path.join(ccRoot(), 'web/src/features/sidebar/Strip.tsx'), 'utf8');
  const body = src.match(/const HEADS = (\{[^}]*\})/)[1];
  const heads = Object.fromEntries([...body.matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(mirror.STRIP_HEADS, heads);
  assert.deepEqual(Object.keys(heads), mirror.STRIP_ORDER);
});
