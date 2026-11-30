import { el, listen, clear, icon } from '../lib/dom.js';
import { renderPicker } from './picker.js';

const refusalKey = (cardId, sid) => `${cardId}\0${sid}`;
// The boxes in a sessions section that scroll on their own; a rebuild keeps where the user scrolled them to.
const SCROLLERS = ['.strip', '.picker-body'];
/** The scroll positions of one sessions section's SCROLLERS, for `fillSessions` to put back. */
export const scrollOf = (container) => SCROLLERS.map((sel) => container.querySelector(sel)?.scrollTop ?? 0);
export const foldKey = (cardId, group) => `${cardId}\0${group}`;

/**
 * The dot's look for a row's `dot` ({status, waiting, needsYou}): `fill` and `ring` name the CSS states.
 * Port of the fill/ring ternary in `Dot`, cc's web/src/features/sidebar/rows.tsx.
 */
export function dotFill(dot, unread) {
  const s = dot.status;
  const fill = s === 'turn' || s === 'running' ? 'running'
    : s === 'spawning' ? 'spawning'
    : s === 'crashed' ? 'crashed'
    : s === 'exited' ? 'exited'
    : s === 'offline' ? 'offline'
    : dot.waiting ? 'waiting'
    : dot.needsYou ? 'needs-you'
    : 'idle';
  const ring = dot.needsYou ? 'needs-you' : unread ? 'unread' : null;
  return { fill, ring };
}

/** A row's dot, label and reason: shared by card rows and picker rows. A row without `dot` gets no dot. */
export function rowContent(row) {
  const look = row.dot ? dotFill(row.dot, row.unread) : null;
  return [
    look ? el('span', { class: 'dot', 'data-fill': look.fill, 'data-ring': look.ring, 'aria-hidden': 'true' }) : null,
    el('span', { class: row.unread ? 'label unread' : 'label' }, row.label),
    row.reason ? el('span', { class: 'reason' }, row.reason) : null,
  ];
}

export const rowName = (row) => (row.reason ? `${row.label} — ${row.reason}` : row.label);
export const rowTitle = (row) => (row.reason ? `${row.label}\n${row.reason}` : row.label);

function sessionRow(card, row, ctx, inactive = false) {
  const main = ctx.embedded
    ? listen(el('button', { type: 'button', class: 'row-main', 'data-session-row': row.sessionId, title: rowTitle(row), 'aria-label': rowName(row) }, rowContent(row)), 'click', () => ctx.actions.open(card.id, row.sessionId))
    : el('div', { class: 'row-main', 'data-session-row': row.sessionId, title: rowTitle(row) }, rowContent(row));
  const refusal = ctx.refusals.get(refusalKey(card.id, row.sessionId));
  return el('li', { class: 'row', 'data-inactive': inactive ? 'true' : null },
    el('div', { class: 'row-line' }, main,
      listen(el('button', { type: 'button', class: 'row-action detach', 'data-detach': row.sessionId, 'aria-label': `Detach ${row.label}`, title: 'Detach from this card' }, icon('x')), 'click', () => ctx.actions.detach(card.id, row.sessionId))),
    refusal ? el('p', { 'data-refusal': true, role: 'status', class: 'refusal' }, `Couldn't open this session: ${refusal}`) : null);
}

function groupSection(card, g, ctx) {
  const folded = ctx.folded.has(foldKey(card.id, g.key));
  const fresh = g.key === 'finished' ? g.rows.filter((r) => r.unread).length : 0;
  return el('section', { 'data-group': g.key },
    el('h3', { class: `group-head tone-${g.key}` },
      listen(el('button', { type: 'button', class: 'group-toggle', 'data-group-toggle': g.key, 'aria-expanded': String(!folded) },
        icon('chevron-right', 'chevron'), `${g.heading} (${g.rows.length}${fresh ? ` · ${fresh} new` : ''})`), 'click', () => ctx.actions.toggleGroup(card.id, g.key))),
    el('ul', { class: 'rows', hidden: folded }, g.rows.map((r) => sessionRow(card, r, ctx, g.key === 'inactive'))));
}

/** Fills one card's sessions section (keeping `scrolled`, by default its own current scroll): head with Attach, the picker, then cc's Strip-style groups (a plain list when cc is down). */
export function fillSessions(container, card, ctx, scrolled = scrollOf(container)) {
  clear(container);
  const attach = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-attach': card.id, disabled: ctx.ccDown, title: ctx.ccDown ? 'cc is unreachable' : null }, icon('plus'), 'Attach');
  container.appendChild(el('div', { class: 'section-head' },
    el('h3', { class: 'section-label' }, 'Sessions'),
    listen(attach, 'click', () => ctx.actions.openPicker(card.id))));
  if (ctx.picker?.cardId === card.id) container.appendChild(renderPicker(ctx.picker, card, ctx.actions));
  if (card.groups?.length) {
    const waiting = card.groups.some((g) => g.key === 'waiting' && g.rows.length);
    container.appendChild(el('div', { class: 'strip', 'data-waiting': waiting ? 'true' : null }, card.groups.map((g) => groupSection(card, g, ctx))));
  } else if (!card.groups && card.attached.length) {
    container.appendChild(el('div', { class: 'strip' },
      el('ul', { class: 'rows', 'data-plain-sessions': true }, card.attached.map((s) => sessionRow(card, { sessionId: s.sessionId, label: s.label, unread: false }, ctx)))));
  } else {
    container.appendChild(el('p', { class: 'empty-line' }, 'No sessions attached.'));
  }
  SCROLLERS.forEach((sel, i) => { const node = container.querySelector(sel); if (node && scrolled[i]) node.scrollTop = scrolled[i]; });
}
