// Shared seeding for the golden-path harness and the size sweep: a fake cc, a sandboxed server,
// the cards and attachments, and the bridge stub. Never touches the real data dir, projects root or cc.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSER } from './resolve.mjs';
import { startFakeCc } from '../../tests/helpers/fakeCc.mjs';
import { inst, conductor, EVIL } from '../../tests/helpers/fixtures.mjs';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const browser = await import(BROWSER);

export const LONG = 'Z'.repeat(1200);
export const F = {
  cond: conductor({ sessionId: 'f-cond', displayLabel: 'Release conductor', status: 'turn', awaitingUser: 'plan', lastResponseAt: 900 }),
  ask: inst({ sessionId: 'f-ask', displayLabel: 'Fix the flaky login test', awaitingUser: 'question', awaitingUserSource: 'text', lastResponseAt: 800 }),
  run: inst({ sessionId: 'f-run', displayLabel: 'Refactor billing module', status: 'turn', lastResponseAt: 700 }),
  wake: inst({ sessionId: 'f-wake', displayLabel: 'Coordinate the migration', awaitingWake: true, lastResponseAt: 600 }),
  job: inst({ sessionId: 'f-job', displayLabel: 'Long benchmark run', waitingOnJob: true, lastResponseAt: 500 }),
  unread: inst({ sessionId: 'f-unread', displayLabel: 'Write the changelog', turnEndSeq: 3, viewedSeq: 1, lastResponseAt: 400 }),
  read: inst({ sessionId: 'f-read', displayLabel: 'Review the API draft', turnEndSeq: 2, viewedSeq: 2, lastResponseAt: 300 }),
  evil: inst({ sessionId: 'f-evil', displayLabel: EVIL[0], status: 'turn', lastResponseAt: 200 }),
  exited: inst({ sessionId: 'f-exited', displayLabel: 'Persistent session', status: 'exited', persistent: true, lastResponseAt: 100 }),
  archived: inst({ sessionId: 'f-archived', displayLabel: 'Old spike', lastResponseAt: 50 }),
  gone: inst({ sessionId: 'f-gone', displayLabel: 'Vanished session', lastResponseAt: 40 }),
  spare: inst({ sessionId: 'f-spare', displayLabel: 'Not attached yet', status: 'turn', lastResponseAt: 30 }),
  worker: inst({ sessionId: 'f-worker', displayLabel: 'A conducted worker', conducted: true, status: 'turn' }),
  long: inst({ sessionId: 'f-long', displayLabel: `Attached ${LONG}`, status: 'turn', lastResponseAt: 20 }),
  longSpare: inst({ sessionId: 'f-longspare', displayLabel: `Picker ${LONG}`, status: 'turn', lastResponseAt: 10 }),
};
// The top-pane sessions attached to the main card (f-spare stays free for the picker; f-long goes on the long card).
export const MAIN_ATTACHED = ['f-cond', 'f-ask', 'f-run', 'f-wake', 'f-job', 'f-unread', 'f-read', 'f-evil', 'f-archived', 'f-gone', 'f-exited'];
export const MAIN_TITLE = 'Ship the billing rework';

/** A fake cc where f-exited starts live (so it can be attached); `settle` then moves the world on. */
export async function startSeededCc() {
  const fake = await startFakeCc({
    instances: Object.values(F).map((i) => ({ ...i, status: i.sessionId === 'f-exited' ? 'turn' : i.status })),
    locate: { 'f-archived': { archived: true } },
  });
  // Two sessions leave cc's list (one archived, one unknown); another ends.
  fake.settle = () => {
    fake.instances = fake.instances.filter((i) => !['f-archived', 'f-gone'].includes(i.sessionId));
    fake.instances.find((i) => i.sessionId === 'f-exited').status = 'exited';
  };
  return fake;
}

/** A Code Focus server on a fresh sandboxed data dir, pointed at `ccUrl` (null: cc unset). */
export function bootPlugin(ccUrl, { silent = true } = {}) {
  return browser.bootServer({
    cwd: repoRoot,
    entry: 'server.js',
    sandbox: { dirs: { CONDUCTOR_PLUGIN_DATA_DIR: 'data' } },
    env: { CONDUCTOR_URL: ccUrl ?? '', PROJECTS_ROOT: '' },
    silent,
  });
}

export function poster(url) {
  return async (p, body, method = 'POST') => {
    const r = await fetch(`${url}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(r.ok, `${method} ${p} → ${r.status}`);
    return r.status === 204 ? null : r.json();
  };
}

/** The long-text card is created first so the main card (3 todos, one done; every top-pane session but f-spare) lands on top. */
export async function seedCards(url) {
  const post = poster(url);
  const long = await post('/api/cards', { title: `T${LONG.slice(0, 190)}`, description: `Description ${LONG}` });
  await post(`/api/cards/${long.id}/todos`, { text: `T${LONG.slice(0, 480)}` });
  await post(`/api/cards/${long.id}/sessions`, { sessionId: 'f-long' });
  const card = await post('/api/cards', { title: MAIN_TITLE, description: 'Everything needed to land the rework this week.\nKeep an eye on the migration.' });
  for (const text of ['Review the API draft', 'Land the migration', 'Update the docs']) {
    const todo = await post(`/api/cards/${card.id}/todos`, { text });
    if (text.startsWith('Review')) await post(`/api/cards/${card.id}/todos/${todo.id}`, { done: true }, 'PATCH');
  }
  for (const sid of MAIN_ATTACHED) await post(`/api/cards/${card.id}/sessions`, { sessionId: sid });
  return { card, long };
}

/** Page init script: a ccBridge stub recording opens; f-gone is refused. */
export const bridgeStub = () => {
  window.__opened = [];
  window.ccBridge = { openSession: async (sid) => { window.__opened.push(sid); return sid === 'f-gone' ? { ok: false, code: 'SESSION_UNKNOWN' } : { ok: true, live: true }; } };
};

/** A seeded server whose cc then goes away: attachments exist, cc is unreachable. */
export async function bootCcDown() {
  const gone = await startSeededCc();
  const srv = await bootPlugin(gone.url);
  await seedCards(srv.url);
  await gone.close();
  return srv;
}
