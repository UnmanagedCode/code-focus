import { Window } from 'happy-dom';

// Shared happy-dom UI harness. Each test gets its own happy-dom window; the modules read the global `document`.
export function setup({ bridge, view, picker, send } = {}) {
  const win = new Window({ url: 'http://localhost/plugins/code-focus/' });
  globalThis.document = win.document;
  globalThis.FormData = win.FormData;
  const root = win.document.createElement('main');
  win.document.body.appendChild(root);
  const sent = [];
  // gate: a promise `api/view` reads wait on; viewOk: false makes them fail.
  const state = { view, picker, gate: null, viewOk: true };
  const api = {
    getJson: async (p) => {
      if (p === 'api/view' && state.gate) await state.gate;
      if (p === 'api/view' && !state.viewOk) return { ok: false, status: 502, body: null };
      return { ok: true, status: 200, body: p === 'api/view' ? state.view : state.picker };
    },
    send: async (method, path, body) => { sent.push({ method, path, body }); return send ? send(method, path, body) : { ok: true, status: 200, body: {} }; },
  };
  let queued = null;
  const schedule = (fn) => { queued = fn; };
  return { win, root, sent, state, api, bridge, schedule, tick: async () => { const f = queued; queued = null; await f(); }, mountArgs: { api, bridge, schedule } };
}
export const row = (sessionId, label, reason = 'working', unread = false) => ({ sessionId, label, reason, unread });
export const card = (over = {}) => ({ id: 'c1', title: 'Card', description: '', todos: [], attached: [], groups: [], ...over });
export const view = (cards, cc = { ok: true }) => ({ cc, cards });
export const flush = () => new Promise((r) => setTimeout(r, 0));
export async function boot(opts) {
  const { mount } = await import('../../public/app.js');
  const s = setup(opts);
  const app = mount(s.root, s.mountArgs);
  await app.start();
  return { ...s, app };
}
export const q = (s, sel) => s.root.querySelector(sel);
export const qa = (s, sel) => [...s.root.querySelectorAll(sel)];
