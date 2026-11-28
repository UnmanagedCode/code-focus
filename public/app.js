import { el, clear, listen } from './lib/dom.js';
import { renderCard, newCardForm } from './render/cards.js';
import { fillSessions } from './render/sessions.js';

export const POLL_MS = 3000;

const NO_FORMS = () => ({ newCard: false, editCard: null, confirmDelete: null, editTodo: null });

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

  function renderAll() {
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
  }

  async function refresh({ force = false } = {}) {
    const res = await api.getJson('api/view');
    if (stopped) return;
    if (!res.ok) {
      error = 'Code Focus backend unreachable';
      renderBanner();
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
      renderAll();
      return;
    }
    if (deferred && !focusInForm()) { renderAll(); return; }
    renderSessions();
    renderBanner();
  }

  // At most one change in flight; its own refresh renders even while focus sits in the submitted form.
  async function mutate(method, path, body = {}) {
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
      ui = NO_FORMS();
      await refresh({ force: true });
      return res;
    } finally {
      pending = false;
    }
  }

  const actions = {
    closeForms() { ui = NO_FORMS(); renderAll(); },
    editCard(id) { ui = { ...NO_FORMS(), editCard: id }; renderAll(); },
    askDelete(id) { ui = { ...NO_FORMS(), confirmDelete: id }; renderAll(); },
    editTodo(cardId, todoId) { ui = { ...NO_FORMS(), editTodo: `${cardId}\0${todoId}` }; renderAll(); },
    createCard: (body) => mutate('POST', 'api/cards', body),
    updateCard: (id, body) => mutate('PATCH', `api/cards/${encodeURIComponent(id)}`, body),
    deleteCard: (id) => mutate('DELETE', `api/cards/${encodeURIComponent(id)}`),
    addTodo: (id, body) => mutate('POST', `api/cards/${encodeURIComponent(id)}/todos`, body),
    updateTodo: (id, todoId, body) => mutate('PATCH', `api/cards/${encodeURIComponent(id)}/todos/${encodeURIComponent(todoId)}`, body),
    deleteTodo: (id, todoId) => mutate('DELETE', `api/cards/${encodeURIComponent(id)}/todos/${encodeURIComponent(todoId)}`),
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
