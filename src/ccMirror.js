// Verbatim JS ports of code-conductor's top-pane derivations. A port, not an import: cc is not a
// dependency. Each function names its cc source as `shared/<file>.ts` + symbol. The gated test
// tests/mirror/ccSync.test.mjs compares every port with cc's own code.

export const CONDUCT_PROJECT = '.conduct'; // shared/conductors.ts CONDUCT_PROJECT

// web/src/features/sidebar/Strip.tsx HEADS, in render order.
export const STRIP_HEADS = { waiting: 'Waiting on you', running: 'Running', finished: 'Finished' };
export const STRIP_ORDER = ['waiting', 'running', 'finished'];

// shared/conductors.ts isLiveStatus
export function isLiveStatus(status) {
  return status !== 'exited' && status !== 'crashed';
}

// shared/needsYou.ts waitingOn
export function waitingOn(status, awaitingWake, waitingOnJob) {
  if (status !== 'idle') return null;
  if (awaitingWake) return 'worker';
  return waitingOnJob ? 'job' : null;
}

const WAITING_LABEL = { worker: 'on a worker', job: 'on a job' };
const waitingLabel = (w) => (w ? WAITING_LABEL[w] : undefined);

// shared/needsYou.ts stripGroupOf
export function stripGroupOf({ live, status, awaitingWake, waitingOnJob, awaitingUser }) {
  if (!live) return null;
  if (awaitingUser) return 'waiting';
  if (status === 'idle' && !waitingOn(status, awaitingWake, waitingOnJob)) return 'finished';
  return 'running';
}

// shared/needsYou.ts askLabel
export function askLabel(kind, source) {
  if (source === 'text') return 'asked in text';
  return kind === 'plan' ? 'plan approval' : 'question';
}

// shared/needsYou.ts runLabel
export function runLabel(status, awaitingWake, waitingOnJob) {
  if (status === 'idle') return waitingLabel(waitingOn(status, awaitingWake, waitingOnJob)) ?? 'idle';
  if (status === 'turn' || status === 'running') return 'running';
  return status;
}

// shared/needsYou.ts entryReason
export function entryReason(entry, group, unread = false) {
  if (group === 'waiting') {
    return `${askLabel(entry.awaitingUser, entry.awaitingUserSource)} · ${runLabel(entry.status, entry.awaitingWake, entry.waitingOnJob)}`;
  }
  if (group === 'running') return waitingLabel(waitingOn(entry.status, entry.awaitingWake, entry.waitingOnJob)) ?? 'working';
  return unread ? 'turn ended · unread' : 'turn ended';
}

// shared/unreadMarks.ts unreadCount
export function unreadCount({ turnEndSeq, viewedSeq }) {
  return Math.max(0, (turnEndSeq ?? 0) - (viewedSeq ?? 0));
}

const activityOf = (inst) => inst.lastResponseAt ?? inst.createdAt ?? 0;

/** One instance as a top-pane entry. */
export function entryOf(inst, conductor) {
  return {
    sessionId: inst.sessionId,
    instanceId: inst.id,
    conductor,
    live: isLiveStatus(inst.status),
    status: inst.displayStatus ?? inst.status,
    awaitingWake: !!inst.awaitingWake,
    waitingOnJob: !!inst.waitingOnJob,
    awaitingUser: inst.awaitingUser ?? null,
    awaitingUserSource: inst.awaitingUserSource ?? null,
    unread: unreadCount(inst) > 0,
    label: inst.displayLabel,
    activity: activityOf(inst),
  };
}

// shared/conductors.ts deriveConductors({instances}).live fused with shared/needsYou.ts topLevelEntries:
// live top-level conductors first, then hand-spawned live sessions, each by activity descending.
// cc also folds a `.conduct` disk row's lastActivity into the conductor order; that input is not read here.
export function topLevelEntries(instances = []) {
  const conductors = new Map();
  for (const inst of instances) {
    if (!inst.sessionId || inst.project !== CONDUCT_PROJECT) continue;
    if (inst.conducted) { conductors.delete(inst.sessionId); continue; }
    const prev = conductors.get(inst.sessionId);
    const row = entryOf(inst, true);
    row.activity = Math.max(prev?.activity ?? 0, row.activity);
    conductors.set(inst.sessionId, row);
  }
  const byActivityDesc = (a, b) => b.activity - a.activity;
  const lead = [...conductors.values()].filter((c) => c.live).sort(byActivityDesc);
  const hand = instances
    .filter((i) => !!(i.sessionId && !i.conducted && i.project !== CONDUCT_PROJECT && isLiveStatus(i.status)))
    .map((i) => entryOf(i, false))
    .sort(byActivityDesc);
  return [...lead, ...hand];
}
