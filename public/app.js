import { el, clear, listen, icon } from './lib/dom.js';
import { captureFocus, restoreFocus, focusTarget } from './lib/focus.js';
import { renderCard, newCardForm } from './render/cards.js';
import { fillSessions, foldKey, scrollOf } from './render/sessions.js';
import { ccDownText } from './lib/text.js';
import { searchField } from './render/search.js';
import { createReorder, syncGrips } from './render/reorder.js';

export const POLL_MS = 3000;

const NO_FORMS = () => ({ newCard: false, editCard: null, confirmDelete: null, editTodo: null });

// A form's identity across re-renders: its data attribute and that attribute's value.
const formKey = (attr, value = '') => `${attr}:${value}`;
const formKeyOf = (form) => {
  const attr = form.getAttributeNames().find((n) => n.startsWith('data-'));
  return attr ? formKey(attr, form.getAttribute(attr)) : null;
};
const FORM_FIELDS = 'input, textarea';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Focus targets (see lib/focus.js findTarget): where focus goes after an action re-renders.
const T = {
  newButton: { attr: 'data-new' },
  filter: { attr: 'data-filter' },
  newCardTitle: { attr: 'data-new-card', field: 'title' },
  toggle: (id) => ({ attr: 'data-toggle', value: id }),
  edit: (id) => ({ attr: 'data-edit', value: id }),
  editTitle: (id) => ({ attr: 'data-edit-card', value: id, field: 'title' }),
  del: (id) => ({ attr: 'data-delete', value: id }),
  confirmCancel: (id) => ({ card: id, attr: 'data-cancel' }),
  addTodo: (id) => ({ attr: 'data-add-todo', value: id, field: 'text' }),
  editTodoBtn: (id, todoId) => ({ card: id, attr: 'data-edit-todo-btn', value: todoId }),
  editTodoText: (id, todoId) => ({ card: id, attr: 'data-edit-todo', value: todoId, field: 'text' }),
  tick: (id, todoId) => ({ card: id, attr: 'data-tick', value: todoId }),
  attach: (id) => ({ attr: 'data-attach', value: id }),
  move: (id) => ({ attr: 'data-move', value: id }),
  pickerFilter: (id) => ({ card: id, attr: 'data-picker-filter' }),
};

export function mount(root, { api, bridge, schedule = (fn, ms) => setTimeout(fn, ms), pollMs = POLL_MS }) {
  let view = null;
  let sig = null;
  let ui = NO_FORMS();
  let picker = null; // { cardId, data, query }
  let error = null;
  let stopped = false;
  let deferred = false;
  let pending = false;
  let query = '';
  const refusals = new Map();
  // Page-memory view state: survives every rebuild and closeForms, resets on reload.
  const collapsed = new Set(); // card ids
  const folded = new Set(); // foldKey(cardId, groupKey)

  const cardsOf = () => view?.cards ?? [];
  const sessionsOf = (cardId) => [...cards.querySelectorAll('[data-sessions]')].find((n) => n.getAttribute('data-sessions') === cardId);
  const signature = (v) => JSON.stringify(v.cards.map(({ groups, ...rest }) => rest));
  const focusInForm = () => !!(root.contains(document.activeElement) && document.activeElement?.closest?.('form'));
  const ccDown = () => !!view && !view.cc.ok;

  // ── Header: built once, updated in place, so the filter keeps its value, focus and caret through every poll.
  const filterInput = el('input', { type: 'search', class: 'input input-sm search-input', 'data-filter': true, placeholder: 'Filter cards', 'aria-label': 'Filter cards', autocomplete: 'off' });
  const newButton = el('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-new': true }, icon('plus'), 'New card');
  const search = searchField(filterInput, () => actions.clearFilter());
  const summary = el('p', { class: 'page-summary', 'data-summary': true });
  const banner = el('div', { 'data-banner': true, role: 'status', class: 'banner alert', hidden: true });
  const cards = el('div', { class: 'cards', 'data-cards': true, 'aria-busy': 'false' });
  clear(root);
  const announce = el('p', { class: 'sr-only', 'data-announce': true, 'aria-live': 'polite' });
  const pageHead = el('header', { class: 'page-head', 'data-page-head': true },
    el('div', { class: 'page-head-row' },
      el('div', { class: 'page-title-block' }, el('h1', { class: 'page-title' }, 'Code Focus'), summary),
      el('div', { class: 'page-actions' },
        search.node,
        newButton)),
    banner,
    announce);
  root.appendChild(pageHead);
  root.appendChild(cards);
  const canReorder = () => !query && cardsOf().length > 1 && !pending;
  const reorder = createReorder({ list: cards, head: pageHead, enabled: canReorder, move: (id, before) => actions.moveCard(id, before), onEnd: (sent) => { if (!sent && deferred) renderAll(); } });
  listen(filterInput, 'input', () => { query = filterInput.value; applyFilter(); });
  listen(filterInput, 'keydown', (e) => { if (e.key === 'Escape' && filterInput.value) { e.preventDefault(); actions.clearFilter(); } });
  listen(newButton, 'click', () => actions.newCard());

  function bannerText() {
    if (error) return error;
    if (view && !view.cc.ok) return ccDownText(view.cc.error);
    return '';
  }
  function renderBanner() {
    const text = bannerText();
    banner.textContent = text;
    banner.hidden = !text;
    if (text) banner.setAttribute('data-tone', error ? 'error' : 'warning'); else banner.removeAttribute('data-tone');
  }

  // ── Filter: case-insensitive substring over title, description, todo text and attached session labels.
  const haystack = (card) => [card.title, card.description, ...card.todos.map((t) => t.text), ...card.attached.map((s) => s.label)].join('\n').toLowerCase();
  const visibleCards = () => (query ? cardsOf().filter((c) => haystack(c).includes(query.toLowerCase())) : cardsOf());
  function applyFilter() {
    const shown = new Set(visibleCards().map((c) => c.id));
    for (const node of cards.querySelectorAll('[data-card]')) node.hidden = !shown.has(node.getAttribute('data-card'));
    cards.querySelector('[data-no-match]')?.remove();
    if (query && cardsOf().length && !shown.size) {
      cards.appendChild(el('div', { class: 'view-message', 'data-no-match': true },
        el('p', null, `No cards match “${query}”.`),
        listen(el('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-clear-filter': true }, 'Clear filter'), 'click', () => actions.clearFilter())));
    }
    syncGrips(cards, { movable: !query && cardsOf().length > 1, filtered: !!query });
    renderSummary();
  }
  function renderSummary() {
    if (!view) { summary.textContent = error ? '' : 'Loading…'; return; }
    const waiting = new Set(cardsOf().flatMap((c) => c.groups?.find((g) => g.key === 'waiting')?.rows.map((r) => r.sessionId) ?? []));
    const parts = [plural(cardsOf().length, 'card')];
    if (waiting.size) parts.push(`${waiting.size} waiting on you`);
    if (query) parts.push(`showing ${visibleCards().length}`);
    summary.textContent = parts.join(' · ');
  }

  const ctx = () => ({ reorder, embedded: !!bridge, ui, refusals, picker, actions, collapsed, folded, ccDown: ccDown() });

  // Session sections rebuild on every poll; focus on a row, Detach, Attach, a group toggle or the picker filter is carried across.
  // `scrolls` (card id → scrollOf) carries the scroll positions across a rebuild of the whole list, whose containers start empty.
  function renderSessions(scrolls = null) {
    const focused = captureFocus(cards);
    for (const card of cardsOf()) {
      const box = sessionsOf(card.id);
      if (box) fillSessions(box, card, ctx(), scrolls?.get(card.id));
    }
    if (focused && !cards.contains(document.activeElement)) restoreFocus(cards, focused);
  }

  // Typed text (and the focused field) of every open form, so a rebuild does not discard a draft.
  function captureDrafts() {
    const drafts = new Map();
    for (const form of cards.querySelectorAll('form')) {
      const key = formKeyOf(form);
      if (key) drafts.set(key, [...form.querySelectorAll(FORM_FIELDS)].map((f) => ({ name: f.getAttribute('name'), value: f.value })));
    }
    // Only a document that has focus gets it back: a slow change must not pull focus out of cc's own UI.
    const active = document.hasFocus() && cards.contains(document.activeElement) ? document.activeElement : null;
    const form = active?.closest?.('form');
    const focus = form && formKeyOf(form) && active.getAttribute('name') ? { key: formKeyOf(form), name: active.getAttribute('name'), start: active.selectionStart, end: active.selectionEnd } : null;
    return { drafts, focus };
  }
  // Returns whether focus went back into a draft's field.
  function restoreDrafts({ drafts, focus }, except) {
    for (const form of cards.querySelectorAll('form')) {
      const key = formKeyOf(form);
      if (!key || key === except || !drafts.has(key)) continue;
      for (const { name, value } of drafts.get(key)) {
        const field = [...form.querySelectorAll(FORM_FIELDS)].find((f) => f.getAttribute('name') === name);
        if (field) field.value = value;
      }
    }
    if (!focus || focus.key === except) return false;
    const form = [...cards.querySelectorAll('form')].find((f) => formKeyOf(f) === focus.key);
    const field = form && [...form.querySelectorAll(FORM_FIELDS)].find((f) => f.getAttribute('name') === focus.name);
    if (!field) return false;
    field.focus();
    if (focus.start != null) try { field.setSelectionRange(focus.start, focus.end); } catch { /* field type without a selection */ }
    return true;
  }

  function listMessage() {
    if (!view) {
      return error
        ? el('div', { class: 'view-message', 'data-tone': 'error', 'data-load-failed': true }, el('p', null, 'Couldn’t load focus cards.'))
        : el('div', { class: 'view-message', 'data-loading': true }, el('p', null, 'Loading focus cards…'));
    }
    if (cardsOf().length || ui.newCard) return null;
    return el('div', { class: 'view-message' },
      el('p', { class: 'view-message-title', 'data-empty': true }, 'No focus cards yet.'),
      el('p', null, 'A card holds a goal, its todos and the cc sessions working on it.'),
      listen(el('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-new-empty': true }, icon('plus'), 'New card'), 'click', () => actions.newCard()));
  }

  /**
   * Rebuilds the card list. `submitted` is the key of the form whose change just landed: it is rebuilt fresh;
   * every other form keeps its draft. `target` names where focus goes (lib/focus.js), only when the document
   * had focus. A target set by a change that landed (`now` false) also yields to a draft the user went on
   * typing in meanwhile.
   */
  function renderAll(submitted = null, target = null, { now = false } = {}) {
    const hadFocus = document.hasFocus();
    const saved = captureDrafts();
    const focused = captureFocus(cards);
    const scrolls = new Map([...cards.querySelectorAll('[data-sessions]')].map((box) => [box.getAttribute('data-sessions'), scrollOf(box)]));
    deferred = false;
    clear(cards);
    if (ui.newCard) cards.appendChild(newCardForm(actions));
    const message = listMessage();
    if (message) cards.appendChild(message);
    for (const card of cardsOf()) cards.appendChild(renderCard(card, ctx()));
    newButton.disabled = ui.newCard;
    renderSessions(scrolls);
    applyFilter();
    renderBanner();
    const typing = restoreDrafts(saved, submitted);
    if (focused && !cards.contains(document.activeElement)) restoreFocus(cards, focused);
    if (target && hadFocus && (now || !typing)) focusTarget(root, target);
  }

  async function refresh({ force = false, submitted = null, focus = null } = {}) {
    const res = await api.getJson('api/view');
    if (stopped) return;
    if (!res.ok) {
      error = 'Code Focus backend unreachable';
      if (force || !view) renderAll(submitted, focus); // the write landed: the submitted form must not stay on screen to be resent
      else renderBanner();
      return;
    }
    error = null;
    view = res.body;
    if (picker) {
      const p = await api.getJson('api/picker');
      if (picker && p.ok) picker = { ...picker, data: p.body };
    }
    const next = signature(view);
    if (force || next !== sig) {
      if (!force && (focusInForm() || reorder.active())) { deferred = true; renderSessions(); renderSummary(); renderBanner(); return; }
      sig = next;
      renderAll(submitted, focus);
      return;
    }
    if (deferred && !focusInForm() && !reorder.active()) { renderAll(); return; }
    renderSessions();
    renderSummary();
    renderBanner();
  }

  // After a successful change, close only the form that submitted it (`closes` names its ui entry, `submitted` its form).
  function closeSubmitted(closes) {
    if (closes && ui[closes.field] === closes.value) ui = { ...ui, [closes.field]: NO_FORMS()[closes.field] };
  }

  // At most one change in flight; its own refresh renders even while focus sits in the submitted form.
  // `via` is { form, closes, focus }: the submitting form, the ui entry it closes, and the focus target
  // after the change (a target, or a function of the response returning one).
  async function mutate(method, path, body = {}, via = null) {
    if (pending) return { ok: false, status: 0, body: null };
    pending = true;
    cards.setAttribute('aria-busy', 'true');
    try {
      const res = await api.send(method, path, body);
      if (!res.ok) {
        error = res.body?.error ?? 'request failed';
        renderBanner();
        return res;
      }
      error = null;
      closeSubmitted(via?.closes);
      const focus = typeof via?.focus === 'function' ? via.focus(res) : via?.focus ?? null;
      await refresh({ force: true, submitted: via?.form ?? null, focus });
      return res;
    } finally {
      pending = false;
      cards.setAttribute('aria-busy', 'false');
    }
  }

  // Where Cancel or Esc returns focus: the control that opened the form.
  function openerOf(forms) {
    if (forms.newCard) return T.newButton;
    if (forms.editCard) return T.edit(forms.editCard);
    if (forms.confirmDelete) return T.del(forms.confirmDelete);
    if (forms.editTodo) { const [cardId, todoId] = forms.editTodo.split('\0'); return T.editTodoBtn(cardId, todoId); }
    return null;
  }
  const NOW = { now: true };
  const focusNow = (target) => { if (document.hasFocus()) focusTarget(root, target); };

  const cardNode = (id) => [...cards.querySelectorAll('[data-card]')].find((n) => n.getAttribute('data-card') === id);
  const cardPath = (id) => `api/cards/${encodeURIComponent(id)}`;
  const todoPath = (id, todoId) => `${cardPath(id)}/todos/${encodeURIComponent(todoId)}`;

  const actions = {
    closeForms() { const opener = openerOf(ui); ui = NO_FORMS(); renderAll(null, opener, NOW); },
    newCard() { ui = { ...NO_FORMS(), newCard: true }; renderAll(null, T.newCardTitle, NOW); },
    editCard(id) { collapsed.delete(id); ui = { ...NO_FORMS(), editCard: id }; renderAll(null, T.editTitle(id), NOW); },
    askDelete(id) { ui = { ...NO_FORMS(), confirmDelete: id }; renderAll(null, T.confirmCancel(id), NOW); },
    editTodo(cardId, todoId) { ui = { ...NO_FORMS(), editTodo: `${cardId}\0${todoId}` }; renderAll(null, T.editTodoText(cardId, todoId), NOW); },
    toggleCard(id) { if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); renderAll(null, T.toggle(id), NOW); },
    toggleGroup(cardId, group) { const k = foldKey(cardId, group); if (folded.has(k)) folded.delete(k); else folded.add(k); renderSessions(); },
    clearFilter() { filterInput.value = ''; search.sync(); query = ''; applyFilter(); focusNow(T.filter); },
    createCard: (body) => mutate('POST', 'api/cards', body, {
      form: formKey('data-new-card'), closes: { field: 'newCard', value: true },
      focus: (res) => (res.body?.id ? T.toggle(res.body.id) : T.newButton),
    }),
    updateCard: (id, body) => mutate('PATCH', cardPath(id), body, { form: formKey('data-edit-card', id), closes: { field: 'editCard', value: id }, focus: T.edit(id) }),
    deleteCard: (id) => mutate('DELETE', cardPath(id), {}, { form: null, closes: { field: 'confirmDelete', value: id }, focus: T.newButton }),
    addTodo: (id, body) => mutate('POST', `${cardPath(id)}/todos`, body, { form: formKey('data-add-todo', id), closes: null, focus: T.addTodo(id) }),
    editTodoText: (id, todoId, text) => mutate('PATCH', todoPath(id, todoId), { text }, { form: formKey('data-edit-todo', todoId), closes: { field: 'editTodo', value: `${id}\0${todoId}` }, focus: T.editTodoBtn(id, todoId) }),
    async moveCard(id, before) {
      if (pending) return;
      const node = cardNode(id);
      if (!node) return;
      // Show the move at once; the server's order replaces it when the view read lands.
      const nodes = [...cards.querySelectorAll('[data-card]')];
      cards.insertBefore(node, before ? cardNode(before) : nodes[nodes.length - 1].nextSibling);
      focusNow(T.move(id)); // moving the node blurred it
      const res = await mutate('POST', `${cardPath(id)}/move`, { before }, { focus: T.move(id) });
      if (!res.ok) {
        // Put the server's order back; a successful view read clears `error`, so show the refusal again.
        const refusal = error;
        await refresh({ force: true, focus: T.move(id) });
        if (refusal && !error) { error = refusal; renderBanner(); }
        return;
      }
      if (error) return; // the view read failed: the list still shows the old order, so there is no position to announce
      const at = cardsOf().findIndex((c) => c.id === id);
      announce.textContent = `Moved to position ${at + 1} of ${cardsOf().length}`;
    },
    tickTodo: (id, todoId, done) => mutate('PATCH', todoPath(id, todoId), { done }, { focus: T.tick(id, todoId) }),
    deleteTodo: (id, todoId) => mutate('DELETE', todoPath(id, todoId), {}, { focus: T.addTodo(id) }),
    async openPicker(cardId) {
      picker = { cardId, data: null, query: '' };
      renderSessions();
      focusNow(T.pickerFilter(cardId));
      const p = await api.getJson('api/picker');
      if (picker?.cardId === cardId) {
        picker = { ...picker, data: p.ok ? p.body : { cc: { ok: false, error: 'backend unreachable' }, groups: [] } };
        renderSessions();
      }
    },
    setPickerQuery(q) { if (picker) picker = { ...picker, query: q }; },
    closePicker() { const cardId = picker?.cardId; picker = null; renderSessions(); if (cardId) focusNow(T.attach(cardId)); },
    async attach(cardId, sessionId) {
      const res = await mutate('POST', `${cardPath(cardId)}/sessions`, { sessionId }, { focus: T.attach(cardId) });
      if (res.ok) { picker = null; renderSessions(); }
    },
    async detach(cardId, sessionId) {
      refusals.delete(`${cardId}\0${sessionId}`);
      await mutate('DELETE', `${cardPath(cardId)}/sessions/${encodeURIComponent(sessionId)}`, {}, { focus: T.attach(cardId) });
    },
    async open(cardId, sessionId) {
      let result;
      try { result = await bridge.openSession(sessionId); } catch { result = { ok: false, code: 'refused' }; }
      const key = `${cardId}\0${sessionId}`;
      if (result?.ok) refusals.delete(key); else refusals.set(key, result?.code ?? 'refused');
      renderSessions();
    },
  };

  async function tick() {
    await refresh();
    if (!stopped) schedule(tick, pollMs);
  }

  return {
    start: () => { renderAll(); return tick(); },
    stop: () => { stopped = true; },
    refresh,
  };
}
