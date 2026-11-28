import { el, clear, listen } from './lib/dom.js';
import { renderCard, newCardForm } from './render/cards.js';
import { fillSessions } from './render/sessions.js';

export const POLL_MS = 3000;

const NO_FORMS = () => ({ newCard: false, editCard: null, confirmDelete: null, editTodo: null });

// A form's identity across re-renders: its data attribute and that attribute's value.
const formKey = (attr, value = '') => `${attr}:${value}`;
const formKeyOf = (form) => {
  const attr = form.getAttributeNames().find((n) => n.startsWith('data-'));
  return attr ? formKey(attr, form.getAttribute(attr)) : null;
};
const FORM_FIELDS = 'input, textarea';

export function mount(root, { api, bridge, schedule = (fn, ms) => setTimeout(fn, ms), pollMs = POLL_MS }) {
  let view = null;
  let sig = null;
  let ui = NO_FORMS();
  let picker = null;
  let error = null;
  let stopped = false;
  let deferred = false;
  let pending = false;
  const refusals = new Map();
  let banner = null;

  const cardsOf = () => view?.cards ?? [];
  const sessionsOf = (cardId) => [...root.querySelectorAll('[data-sessions]')].find((n) => n.getAttribute('data-sessions') === cardId);
  const signature = (v) => JSON.stringify(v.cards.map(({ groups, ...rest }) => rest));
  const focusInForm = () => !!(root.contains(document.activeElement) && document.activeElement?.closest?.('form'));

  function bannerText() {
    if (error) return error;
    if (view && !view.cc.ok) return `cc unreachable: ${view.cc.error}`;
    return '';
  }
  function renderBanner() {
    if (banner) banner.textContent = bannerText();
  }

  const ctx = () => ({ embedded: !!bridge, ui, refusals, picker, actions });

  function renderSessions() {
    for (const card of cardsOf()) {
      const box = sessionsOf(card.id);
      if (box) fillSessions(box, card, ctx());
    }
  }

  // Typed text (and the focused field) of every open form, so a rebuild does not discard a draft.
  function captureDrafts() {
    const drafts = new Map();
    for (const form of root.querySelectorAll('form')) {
      const key = formKeyOf(form);
      if (key) drafts.set(key, [...form.querySelectorAll(FORM_FIELDS)].map((f) => ({ name: f.getAttribute('name'), value: f.value })));
    }
    // Only a document that has focus gets it back: a slow change must not pull focus out of cc's own UI.
    const active = document.hasFocus() && root.contains(document.activeElement) ? document.activeElement : null;
    const form = active?.closest?.('form');
    const focus = form && formKeyOf(form) ? { key: formKeyOf(form), name: active.getAttribute('name'), start: active.selectionStart, end: active.selectionEnd } : null;
    return { drafts, focus };
  }
  function restoreDrafts({ drafts, focus }, except) {
    for (const form of root.querySelectorAll('form')) {
      const key = formKeyOf(form);
      if (!key || key === except || !drafts.has(key)) continue;
      for (const { name, value } of drafts.get(key)) {
        const field = [...form.querySelectorAll(FORM_FIELDS)].find((f) => f.getAttribute('name') === name);
        if (field) field.value = value;
      }
    }
    if (!focus || focus.key === except) return;
    const form = [...root.querySelectorAll('form')].find((f) => formKeyOf(f) === focus.key);
    const field = form && [...form.querySelectorAll(FORM_FIELDS)].find((f) => f.getAttribute('name') === focus.name);
    if (!field) return;
    field.focus();
    if (focus.start != null) try { field.setSelectionRange(focus.start, focus.end); } catch { /* field type without a selection */ }
  }

  // `submitted` is the key of the form whose change just landed: it is rebuilt fresh; every other form keeps its draft.
  function renderAll(submitted = null) {
    const saved = captureDrafts();
    deferred = false;
    clear(root);
    banner = el('p', { 'data-banner': true, role: 'status', class: 'banner' }, bannerText());
    root.appendChild(el('div', { class: 'toolbar' },
      ui.newCard ? newCardForm(actions) : listen(el('button', { type: 'button', 'data-new': true }, 'New card'), 'click', () => { ui = { ...NO_FORMS(), newCard: true }; renderAll(); }),
      banner));
    if (view) {
      for (const card of cardsOf()) root.appendChild(renderCard(card, ctx()));
      if (!cardsOf().length) root.appendChild(el('p', { class: 'muted' }, 'No focus cards yet.'));
    }
    renderSessions();
    restoreDrafts(saved, submitted);
  }

  async function refresh({ force = false, submitted = null } = {}) {
    const res = await api.getJson('api/view');
    if (stopped) return;
    if (!res.ok) {
      error = 'Code Focus backend unreachable';
      if (force) renderAll(submitted); // the write landed: the submitted form must not stay on screen to be resent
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
      if (!force && focusInForm()) { deferred = true; renderSessions(); renderBanner(); return; }
      sig = next;
      renderAll(submitted);
      return;
    }
    if (deferred && !focusInForm()) { renderAll(); return; }
    renderSessions();
    renderBanner();
  }

  // After a successful change, close only the form that submitted it (`closes` names its ui entry, `submitted` its form).
  function closeSubmitted(closes) {
    if (closes && ui[closes.field] === closes.value) ui = { ...ui, [closes.field]: NO_FORMS()[closes.field] };
  }

  // At most one change in flight; its own refresh renders even while focus sits in the submitted form.
  // `via` is { form, closes } for a change submitted from a form, null otherwise.
  async function mutate(method, path, body = {}, via = null) {
    if (pending) return { ok: false, status: 0, body: null };
    pending = true;
    try {
      const res = await api.send(method, path, body);
      if (!res.ok) {
        error = res.body?.error ?? 'request failed';
        renderBanner();
        return res;
      }
      error = null;
      closeSubmitted(via?.closes);
      await refresh({ force: true, submitted: via?.form ?? null });
      return res;
    } finally {
      pending = false;
    }
  }

  const todoPath = (id, todoId) => `api/cards/${encodeURIComponent(id)}/todos/${encodeURIComponent(todoId)}`;

  const actions = {
    closeForms() { ui = NO_FORMS(); renderAll(); },
    editCard(id) { ui = { ...NO_FORMS(), editCard: id }; renderAll(); },
    askDelete(id) { ui = { ...NO_FORMS(), confirmDelete: id }; renderAll(); },
    editTodo(cardId, todoId) { ui = { ...NO_FORMS(), editTodo: `${cardId}\0${todoId}` }; renderAll(); },
    createCard: (body) => mutate('POST', 'api/cards', body, { form: formKey('data-new-card'), closes: { field: 'newCard', value: true } }),
    updateCard: (id, body) => mutate('PATCH', `api/cards/${encodeURIComponent(id)}`, body, { form: formKey('data-edit-card', id), closes: { field: 'editCard', value: id } }),
    deleteCard: (id) => mutate('DELETE', `api/cards/${encodeURIComponent(id)}`, {}, { form: null, closes: { field: 'confirmDelete', value: id } }),
    addTodo: (id, body) => mutate('POST', `api/cards/${encodeURIComponent(id)}/todos`, body, { form: formKey('data-add-todo', id), closes: null }),
    editTodoText: (id, todoId, text) => mutate('PATCH', todoPath(id, todoId), { text }, { form: formKey('data-edit-todo', todoId), closes: { field: 'editTodo', value: `${id}\0${todoId}` } }),
    tickTodo: (id, todoId, done) => mutate('PATCH', todoPath(id, todoId), { done }),
    deleteTodo: (id, todoId) => mutate('DELETE', todoPath(id, todoId)),
    async openPicker(cardId) {
      picker = { cardId, data: null };
      renderSessions();
      const p = await api.getJson('api/picker');
      if (picker?.cardId === cardId) {
        picker = { cardId, data: p.ok ? p.body : { cc: { ok: false, error: 'backend unreachable' }, groups: [] } };
        renderSessions();
      }
    },
    closePicker() { picker = null; renderSessions(); },
    async attach(cardId, sessionId) {
      const res = await mutate('POST', `api/cards/${encodeURIComponent(cardId)}/sessions`, { sessionId });
      if (res.ok) { picker = null; renderSessions(); }
    },
    async detach(cardId, sessionId) {
      refusals.delete(`${cardId}\0${sessionId}`);
      await mutate('DELETE', `api/cards/${encodeURIComponent(cardId)}/sessions/${encodeURIComponent(sessionId)}`);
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
