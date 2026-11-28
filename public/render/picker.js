import { el, listen } from '../lib/dom.js';

/** The attach picker for one card: the top-pane sessions, those already attached disabled. */
export function renderPicker(picker, card, actions) {
  const attached = new Set(card.attached.map((s) => s.sessionId));
  const body = [];
  if (!picker.data) body.push(el('p', { class: 'muted' }, 'Loading…'));
  else if (!picker.data.cc.ok) body.push(el('p', { 'data-banner': true, role: 'status' }, `cc unreachable: ${picker.data.cc.error}`));
  else if (!picker.data.groups.length) body.push(el('p', { class: 'muted' }, 'No sessions in the top pane.'));
  else {
    for (const g of picker.data.groups) {
      body.push(el('section', { 'data-group': g.key },
        el('h4', { class: `group-head tone-${g.key}` }, `${g.heading} (${g.rows.length})`),
        el('ul', { class: 'rows' }, g.rows.map((r) => {
          const isAttached = attached.has(r.sessionId);
          return el('li', null,
            listen(el('button', { type: 'button', 'data-pick': r.sessionId, disabled: isAttached, title: `${r.label}\n${r.reason}` },
              el('span', { class: r.unread ? 'label unread' : 'label' }, r.label), ' ', el('span', { class: 'muted' }, r.reason)),
            'click', () => actions.attach(card.id, r.sessionId)),
            isAttached ? el('span', { class: 'tag' }, 'attached') : null);
        }))));
    }
  }
  return el('div', { 'data-picker': card.id, class: 'picker' },
    el('div', { class: 'row-head' }, el('strong', null, 'Attach a session'),
      listen(el('button', { type: 'button', 'data-close-picker': true }, 'Close'), 'click', () => actions.closePicker())),
    body);
}
