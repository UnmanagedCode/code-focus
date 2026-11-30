// The use cases behind the HTTP API: one implementation of view, picker and every card operation.
import * as model from './model.js';
import { topLevelEntries } from './ccMirror.js';
import { attachedGroups, pickerGroups, liveInstanceFor } from './groups.js';

export class NotInTopPane extends model.FocusError {
  constructor(sid) {
    super('NOT_IN_TOP_PANE', 409, `session ${sid} is not in the top pane (live, not conducted)`);
  }
}

export function createService({ store, cc, inactive, newId, log = console.error }) {
  async function readInstances() {
    try {
      return { cc: { ok: true }, instances: await cc.instances() };
    } catch (err) {
      return { cc: { ok: false, error: err.message }, instances: null };
    }
  }

  async function syncLabels(snapshot, instances) {
    const labels = new Map();
    for (const card of snapshot.cards) {
      for (const s of card.sessions) {
        const found = liveInstanceFor(s.sessionId, instances);
        if (found?.live && found.inst.displayLabel && found.inst.displayLabel !== s.label) labels.set(s.sessionId, found.inst.displayLabel);
      }
    }
    if (!labels.size) return snapshot;
    try {
      await store.mutate((doc) => model.refreshLabels(doc, labels));
    } catch (err) {
      log(`[code-focus] label refresh failed: ${err.message}`);
      return snapshot;
    }
    return store.snapshot();
  }

  async function view() {
    let snapshot = store.snapshot();
    const { cc: ccState, instances } = await readInstances();
    if (instances) snapshot = await syncLabels(snapshot, instances);
    const reasons = new Map();
    if (instances) {
      const missing = new Set();
      for (const card of snapshot.cards) {
        for (const s of card.sessions) {
          const found = liveInstanceFor(s.sessionId, instances);
          if (found?.live) inactive.forget(s.sessionId);
          else if (!found) missing.add(s.sessionId);
        }
      }
      await Promise.all([...missing].map(async (sid) => reasons.set(sid, await inactive.reason(sid))));
    }
    return {
      cc: ccState,
      cards: snapshot.cards.map((card) => ({
        id: card.id,
        title: card.title,
        description: card.description,
        todos: card.todos,
        attached: card.sessions,
        groups: instances ? attachedGroups(card.sessions, instances, reasons) : null,
      })),
    };
  }

  async function picker() {
    const { cc: ccState, instances } = await readInstances();
    return { cc: ccState, groups: instances ? pickerGroups(instances) : [] };
  }

  const cardView = (card) => ({ id: card.id, title: card.title, description: card.description, todos: card.todos, attached: card.sessions });
  const cardById = (doc, id) => doc.cards.find((c) => c.id === id);

  return {
    view,
    picker,
    createCard: (body) => store.mutate((doc) => cardView(model.createCard(doc, body, newId))),
    updateCard: (id, body) => store.mutate((doc) => cardView(model.updateCard(doc, id, body))),
    deleteCard: (id) => store.mutate((doc) => model.deleteCard(doc, id)),
    moveCard: (id, body) => store.mutate((doc) => model.moveCard(doc, id, body)),
    addTodo: (cardId, body) => store.mutate((doc) => model.addTodo(doc, cardId, body, newId)),
    updateTodo: (cardId, todoId, body) => store.mutate((doc) => model.updateTodo(doc, cardId, todoId, body)),
    deleteTodo: (cardId, todoId) => store.mutate((doc) => model.deleteTodo(doc, cardId, todoId)),
    async attach(cardId, body) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new model.FocusError('INVALID_ARGUMENT', 400, 'body must be an object');
      for (const k of Object.keys(body)) if (k !== 'sessionId') throw new model.FocusError('INVALID_ARGUMENT', 400, `unknown key '${k}'`);
      const sid = model.validSessionId(body.sessionId);
      if (!cardById(store.snapshot(), cardId)) throw new model.FocusError('CARD_UNKNOWN', 404, `no card ${cardId}`);
      const instances = await cc.instances();
      const entry = topLevelEntries(instances).find((e) => e.sessionId === sid);
      if (!entry) throw new NotInTopPane(sid);
      return store.mutate((doc) => {
        const { attachment, created } = model.attach(doc, cardId, sid, entry.label);
        return { attachment: { ...attachment }, created };
      });
    },
    detach: (cardId, sid) => store.mutate((doc) => model.detach(doc, cardId, sid)),
  };
}
