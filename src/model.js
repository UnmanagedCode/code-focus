// Pure document operations and validation. Each op mutates the clone it is handed.
import { randomUUID } from 'node:crypto';

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 5000;
export const TODO_MAX = 500;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export class FocusError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const invalid = (message) => new FocusError('INVALID_ARGUMENT', 400, message);

export const emptyDoc = () => ({ version: 1, cards: [] });

function requireText(value, field, max) {
  if (typeof value !== 'string') throw invalid(`${field} must be a string`);
  const v = value.trim();
  if (!v) throw invalid(`${field} must not be empty`);
  if (v.length > max) throw invalid(`${field} must be at most ${max} characters`);
  return v;
}

function description(value) {
  if (typeof value !== 'string') throw invalid('description must be a string');
  if (value.length > DESCRIPTION_MAX) throw invalid(`description must be at most ${DESCRIPTION_MAX} characters`);
  return value;
}

function onlyKeys(body, allowed) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalid('body must be an object');
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw invalid(`unknown key '${k}'`);
}

export function validSessionId(sid) {
  if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid)) throw invalid('sessionId is not a valid session id');
  return sid;
}

function cardOf(doc, id) {
  const card = doc.cards.find((c) => c.id === id);
  if (!card) throw new FocusError('CARD_UNKNOWN', 404, `no card ${id}`);
  return card;
}

function todoOf(card, id) {
  const todo = card.todos.find((t) => t.id === id);
  if (!todo) throw new FocusError('TODO_UNKNOWN', 404, `no todo ${id}`);
  return todo;
}

export function createCard(doc, body, newId = randomUUID) {
  onlyKeys(body, ['title', 'description']);
  const card = { id: newId(), title: requireText(body.title, 'title', TITLE_MAX), description: body.description === undefined ? '' : description(body.description), todos: [], sessions: [] };
  doc.cards.unshift(card);
  return card;
}

export function updateCard(doc, id, body) {
  onlyKeys(body, ['title', 'description']);
  const card = cardOf(doc, id);
  const next = {};
  if ('title' in body) next.title = requireText(body.title, 'title', TITLE_MAX);
  if ('description' in body) next.description = description(body.description);
  Object.assign(card, next);
  return card;
}

export function deleteCard(doc, id) {
  cardOf(doc, id);
  doc.cards = doc.cards.filter((c) => c.id !== id);
}

/** Moves a card before the card `body.before` names, or to the end when it is null. The array order is the card order. */
export function moveCard(doc, id, body) {
  onlyKeys(body, ['before']);
  if (!('before' in body)) throw invalid('before is required (a card id, or null for the end)');
  const { before } = body;
  if (before !== null && typeof before !== 'string') throw invalid('before must be a card id or null');
  const card = cardOf(doc, id);
  if (before === id) throw invalid('a card cannot move before itself');
  if (before !== null && !doc.cards.some((c) => c.id === before)) throw new FocusError('ANCHOR_UNKNOWN', 409, `no card ${before} to move before`);
  const rest = doc.cards.filter((c) => c !== card);
  rest.splice(before === null ? rest.length : rest.findIndex((c) => c.id === before), 0, card);
  doc.cards = rest;
}

export function addTodo(doc, cardId, body, newId = randomUUID) {
  onlyKeys(body, ['text']);
  const card = cardOf(doc, cardId);
  const todo = { id: newId(), text: requireText(body.text, 'text', TODO_MAX), done: false };
  card.todos.push(todo);
  return todo;
}

export function updateTodo(doc, cardId, todoId, body) {
  onlyKeys(body, ['text', 'done']);
  const todo = todoOf(cardOf(doc, cardId), todoId);
  const next = {};
  if ('text' in body) next.text = requireText(body.text, 'text', TODO_MAX);
  if ('done' in body) {
    if (typeof body.done !== 'boolean') throw invalid('done must be a boolean');
    next.done = body.done;
  }
  Object.assign(todo, next);
  return todo;
}

export function deleteTodo(doc, cardId, todoId) {
  const card = cardOf(doc, cardId);
  todoOf(card, todoId);
  card.todos = card.todos.filter((t) => t.id !== todoId);
}

/** Idempotent: an existing attachment is returned with created:false. */
export function attach(doc, cardId, sessionId, label) {
  validSessionId(sessionId);
  const card = cardOf(doc, cardId);
  const existing = card.sessions.find((s) => s.sessionId === sessionId);
  if (existing) return { attachment: existing, created: false };
  const attachment = { sessionId, label: String(label ?? '') };
  card.sessions.push(attachment);
  return { attachment, created: true };
}

export function detach(doc, cardId, sessionId) {
  const card = cardOf(doc, cardId);
  if (!card.sessions.some((s) => s.sessionId === sessionId)) throw new FocusError('SESSION_NOT_ATTACHED', 404, `session ${sessionId} is not attached to this card`);
  card.sessions = card.sessions.filter((s) => s.sessionId !== sessionId);
}

/** map: sessionId → label. Returns true when anything changed. */
export function refreshLabels(doc, map) {
  let changed = false;
  for (const card of doc.cards) {
    for (const s of card.sessions) {
      const label = map.get(s.sessionId);
      if (label !== undefined && label !== s.label) { s.label = label; changed = true; }
    }
  }
  return changed;
}
