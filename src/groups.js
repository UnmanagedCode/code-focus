// Code Focus grouping: the sidebar top pane's groups plus Inactive.
import { STRIP_ORDER, STRIP_HEADS, isLiveStatus, stripGroupOf, entryReason, runLabel, topLevelEntries, entryOf, waitingOn } from './ccMirror.js';

export const GROUP_ORDER = [...STRIP_ORDER, 'inactive'];
export const HEADINGS = { ...STRIP_HEADS, inactive: 'Inactive' };

/** A live instance wins over a dead one sharing the session id (cc's openSession rule). */
export function liveInstanceFor(sid, instances) {
  let dead = null;
  for (const inst of instances) {
    if (inst.sessionId !== sid) continue;
    if (isLiveStatus(inst.status)) return { inst, live: true };
    dead ??= inst;
  }
  return dead ? { inst: dead, live: false } : null;
}

/**
 * A row's status dot, in cc's dot vocabulary. Port of web/src/features/sidebar/derive.ts dotState,
 * kept outside ccMirror.js; no gated parity test covers it.
 */
export function dotOf({ status, awaitingWake, waitingOnJob, awaitingUser } = {}) {
  const s = status ?? 'offline';
  return { status: s, waiting: waitingOn(s, awaitingWake, waitingOnJob), needsYou: !!awaitingUser && s !== 'offline' && isLiveStatus(s) };
}

function liveRow(entry) {
  const group = stripGroupOf(entry);
  // cc reads an unseen turn end in Finished only (Strip.tsx unreadOf).
  const unread = group === 'finished' && entry.unread;
  return { group, row: { sessionId: entry.sessionId, label: entry.label, reason: entryReason(entry, group, unread), unread, dot: dotOf(entry) } };
}

function assemble(buckets) {
  return GROUP_ORDER.filter((key) => buckets[key]?.length).map((key) => ({ key, heading: HEADINGS[key], rows: buckets[key] }));
}

/** Top-pane entries grouped as the Strip groups them, for the attach picker. */
export function pickerGroups(instances) {
  const buckets = {};
  for (const entry of topLevelEntries(instances)) {
    const { group, row } = liveRow(entry);
    (buckets[group] ??= []).push(row);
  }
  return assemble(buckets);
}

/**
 * A card's attachments as groups. `attachments` = [{sessionId,label}] in attach order;
 * `reasons` = Map sid → why an unlisted session is inactive.
 */
export function attachedGroups(attachments, instances, reasons) {
  const entries = topLevelEntries(instances);
  const order = new Map(entries.map((e, i) => [e.sessionId, i]));
  const bySid = new Map(entries.map((e) => [e.sessionId, e]));
  const live = [];
  const inactive = [];
  attachments.forEach((att, attachIndex) => {
    const entry = bySid.get(att.sessionId);
    if (entry) {
      live.push({ ...liveRow(entry), idx: order.get(att.sessionId), attachIndex });
      return;
    }
    const found = liveInstanceFor(att.sessionId, instances);
    if (found && !found.live) {
      inactive.push({ sessionId: att.sessionId, label: found.inst.displayLabel ?? att.label, reason: runLabel(found.inst.status), unread: false, dot: dotOf({ status: found.inst.status }) });
    } else if (found) {
      // live, but outside the top pane (a conducted worker, or a sessionless row)
      live.push({ ...liveRow(entryOf(found.inst, false)), idx: Infinity, attachIndex });
    } else {
      inactive.push({ sessionId: att.sessionId, label: att.label, reason: reasons.get(att.sessionId), unread: false, dot: dotOf({}) });
    }
  });
  live.sort((a, b) => a.idx - b.idx || a.attachIndex - b.attachIndex);
  const buckets = {};
  for (const { group, row } of live) (buckets[group] ??= []).push(row);
  if (inactive.length) buckets.inactive = inactive;
  return assemble(buckets);
}
