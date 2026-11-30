import { el, listen, icon } from '../lib/dom.js';

/**
 * A search field: leading search icon, the given input, and cc's FilterBar `x` button shown only while the field
 * has text. The button empties the field, calls `onClear` and puts focus back in the field. `sync()` re-reads
 * the field after a programmatic change.
 */
export function searchField(input, onClear) {
  const clear = el('button', { type: 'button', class: 'search-clear', 'data-clear-search': true, 'aria-label': 'Clear filter', title: 'Clear filter', hidden: !input.value }, icon('x'));
  const sync = () => { clear.hidden = !input.value; };
  listen(input, 'input', sync);
  listen(clear, 'click', () => { input.value = ''; sync(); onClear(); input.focus(); });
  return { node: el('div', { class: 'search' }, icon('search', 'search-icon'), input, clear), sync };
}
