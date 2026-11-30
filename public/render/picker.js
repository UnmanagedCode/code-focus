import { el, listen, icon } from '../lib/dom.js';
import { rowContent, rowName, rowTitle } from './sessions.js';

// Each picker row's session row, for filtering without re-reading the DOM text.
const rowOf = new WeakMap();
const matches = (row, q) => !q || `${row.label}\n${row.reason ?? ''}`.toLowerCase().includes(q.toLowerCase());

/** Hides the rows, groups and no-match line that the picker's filter rules out, without a rebuild. */
function applyQuery(panel, q) {
  let shown = 0;
  for (const section of panel.querySelectorAll('[data-group]')) {
    let inGroup = 0;
    for (const li of section.querySelectorAll('li')) {
      const hit = matches(rowOf.get(li), q);
      li.hidden = !hit;
      if (hit) inGroup += 1;
    }
    section.hidden = !inGroup;
    shown += inGroup;
  }
  const none = panel.querySelector('[data-picker-none]');
  if (none) none.hidden = shown > 0 || !panel.querySelector('[data-group]');
}

/** The attach picker for one card: a filter over the top-pane sessions; those already attached are disabled. Esc closes it. */
export function renderPicker(picker, card, actions) {
  const attached = new Set(card.attached.map((s) => s.sessionId));
  const body = [];
  if (!picker.data) body.push(el('p', { class: 'picker-note' }, 'Loading sessions…'));
  else if (!picker.data.cc.ok) body.push(el('p', { 'data-banner': true, role: 'status', class: 'alert', 'data-tone': 'warning' }, `cc unreachable: ${picker.data.cc.error}`));
  else if (!picker.data.groups.length) body.push(el('p', { class: 'picker-note' }, 'No sessions in the top pane.'));
  else {
    for (const g of picker.data.groups) {
      body.push(el('section', { 'data-group': g.key },
        el('h4', { class: `group-head tone-${g.key}` }, `${g.heading} (${g.rows.length})`),
        el('ul', { class: 'rows' }, g.rows.map((r) => {
          const isAttached = attached.has(r.sessionId);
          const li = el('li', { class: 'row' },
            listen(el('button', {
              type: 'button', class: 'row-main pick', 'data-pick': r.sessionId, disabled: isAttached,
              title: rowTitle(r), 'aria-label': isAttached ? `${rowName(r)} — attached` : rowName(r),
            }, rowContent(r), isAttached ? el('span', { class: 'attached-mark' }, icon('check'), el('span', { class: 'attached-text' }, 'Attached')) : null),
            'click', () => actions.attach(card.id, r.sessionId)));
          rowOf.set(li, r);
          return li;
        }))));
    }
    body.push(el('p', { class: 'picker-note', 'data-picker-none': true, hidden: true }, 'No sessions match.'));
  }
  const filter = el('input', { type: 'search', class: 'input input-sm', 'data-picker-filter': true, placeholder: 'Filter sessions', 'aria-label': 'Filter sessions', value: picker.query ?? '', autocomplete: 'off' });
  const panel = el('div', { 'data-picker': card.id, class: 'picker', role: 'group', 'aria-label': 'Attach a session' },
    el('div', { class: 'picker-head' }, el('strong', null, 'Attach a session'),
      listen(el('button', { type: 'button', class: 'btn btn-ghost btn-icon-sm', 'data-close-picker': true, 'aria-label': 'Close', title: 'Close' }, icon('x')), 'click', () => actions.closePicker())),
    filter,
    el('div', { class: 'picker-body' }, body));
  listen(filter, 'input', () => { actions.setPickerQuery(filter.value); applyQuery(panel, filter.value); });
  listen(panel, 'keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); actions.closePicker(); } });
  applyQuery(panel, picker.query ?? '');
  return panel;
}
