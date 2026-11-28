import { el, listen, clear } from '../lib/dom.js';
import { renderPicker } from './picker.js';

const refusalKey = (cardId, sid) => `${cardId}\0${sid}`;

function sessionRow(card, row, ctx) {
  const reason = row.reason ?? '';
  const name = reason ? `${row.label} — ${reason}` : row.label;
  const content = [el('span', { class: row.unread ? 'label unread' : 'label' }, row.label), reason ? el('span', { class: 'muted' }, reason) : null];
  const main = ctx.embedded
    ? listen(el('button', { type: 'button', class: 'row-main', 'data-session-row': row.sessionId, title: reason ? `${row.label}\n${reason}` : row.label, 'aria-label': name }, content), 'click', () => ctx.actions.open(card.id, row.sessionId))
    : el('div', { class: 'row-main', 'data-session-row': row.sessionId }, content);
  const refusal = ctx.refusals.get(refusalKey(card.id, row.sessionId));
  return el('li', { class: 'row' },
    el('div', { class: 'row-line' }, main,
      listen(el('button', { type: 'button', class: 'detach', 'data-detach': row.sessionId, 'aria-label': `Detach ${row.label}` }, '×'), 'click', () => ctx.actions.detach(card.id, row.sessionId))),
    refusal ? el('p', { 'data-refusal': true, role: 'status', class: 'refusal' }, `Couldn't open this session: ${refusal}`) : null);
}

/** Fills one card's sessions container: the groups (or a plain list when cc is down), Attach and the picker. */
export function fillSessions(container, card, ctx) {
  clear(container);
  if (card.groups) {
    for (const g of card.groups) {
      container.appendChild(el('section', { 'data-group': g.key },
        el('h3', { class: `group-head tone-${g.key}` }, `${g.heading} (${g.rows.length})`),
        el('ul', { class: 'rows' }, g.rows.map((r) => sessionRow(card, r, ctx)))));
    }
  } else if (card.attached.length) {
    container.appendChild(el('ul', { class: 'rows', 'data-plain-sessions': true }, card.attached.map((s) => sessionRow(card, { sessionId: s.sessionId, label: s.label, unread: false }, ctx))));
  }
  container.appendChild(listen(el('button', { type: 'button', 'data-attach': card.id }, 'Attach session'), 'click', () => ctx.actions.openPicker(card.id)));
  if (ctx.picker?.cardId === card.id) container.appendChild(renderPicker(ctx.picker, card, ctx.actions));
}
