import { el, listen, icon } from '../lib/dom.js';

const submitOf = (form, fn) => listen(form, 'submit', (e) => { e.preventDefault(); fn(new FormData(form)); });
const onEscape = (node, fn) => listen(node, 'keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); fn(); } });
const isModEnter = (e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey);

const button = (variant, attrs, ...children) => el('button', { type: 'button', ...attrs, class: `btn ${variant}${attrs.class ? ` ${attrs.class}` : ''}` }, ...children);
const iconButton = (name, label, attrs) => button('btn-ghost btn-icon-sm', { ...attrs, 'aria-label': label, title: label }, icon(name));
// cc's ROW_ACTION: a small icon button revealed on row hover or focus (always shown on touch).
const rowAction = (name, label, attrs) => el('button', { type: 'button', ...attrs, class: 'row-action', 'aria-label': label, title: label.split(' ').slice(0, 2).join(' ') }, icon(name));

/**
 * The card form shared by New card and Edit: labelled title and description, Cancel and a primary submit.
 * Esc cancels; Ctrl/⌘+Enter submits from either field.
 */
function cardForm({ attrs, cls, title = '', description = '', submitLabel, onSubmit, onCancel }) {
  const titleInput = el('input', { class: 'input', name: 'title', value: title, 'aria-label': 'Title', required: true, autocomplete: 'off' });
  const descInput = el('textarea', { class: 'input textarea', name: 'description', rows: 3, 'aria-label': 'Description' }, description);
  const form = el('form', { ...attrs, class: cls },
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Title'), titleInput),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Description'), descInput),
    el('div', { class: 'form-footer' },
      listen(button('btn-ghost btn-sm', { 'data-cancel': true }, 'Cancel'), 'click', onCancel),
      el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, submitLabel)));
  onEscape(form, onCancel);
  listen(form, 'keydown', (e) => { if (isModEnter(e)) { e.preventDefault(); form.requestSubmit(); } });
  return submitOf(form, (d) => onSubmit({ title: d.get('title'), description: d.get('description') }));
}

export function newCardForm(actions) {
  return cardForm({ attrs: { 'data-new-card': true }, cls: 'card card-form', submitLabel: 'Create', onSubmit: (body) => actions.createCard(body), onCancel: () => actions.closeForms() });
}

function editCardForm(card, actions) {
  return cardForm({
    attrs: { 'data-edit-card': card.id }, cls: 'card-form', title: card.title, description: card.description, submitLabel: 'Save',
    onSubmit: (body) => actions.updateCard(card.id, body), onCancel: () => actions.closeForms(),
  });
}

function todoItem(card, todo, ctx) {
  const { actions, ui } = ctx;
  if (ui.editTodo === `${card.id}\0${todo.id}`) {
    const form = el('form', { 'data-edit-todo': todo.id, class: 'todo-form' },
      el('input', { class: 'input input-sm', name: 'text', value: todo.text, 'aria-label': 'Todo text', required: true, autocomplete: 'off' }),
      el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Save'),
      listen(button('btn-ghost btn-sm', { 'data-cancel': true }, 'Cancel'), 'click', () => actions.closeForms()));
    onEscape(form, () => actions.closeForms());
    return el('li', { class: 'todo todo-editing' }, submitOf(form, (d) => actions.editTodoText(card.id, todo.id, d.get('text'))));
  }
  const box = el('input', { type: 'checkbox', class: 'checkbox', 'data-tick': todo.id, checked: todo.done, 'aria-label': `Done: ${todo.text}` });
  listen(box, 'change', () => actions.tickTodo(card.id, todo.id, box.checked));
  return el('li', { class: 'todo', 'data-todo': todo.id, 'data-done': todo.done ? 'true' : null },
    el('label', { class: 'todo-main' }, box, el('span', { class: 'todo-text' }, todo.text)),
    el('div', { class: 'row-actions' },
      listen(rowAction('pencil', `Edit todo ${todo.text}`, { 'data-edit-todo-btn': todo.id }), 'click', () => actions.editTodo(card.id, todo.id)),
      listen(rowAction('trash-2', `Delete todo ${todo.text}`, { 'data-delete-todo': todo.id }), 'click', () => actions.deleteTodo(card.id, todo.id))));
}

function addTodoForm(card, actions) {
  const form = el('form', { 'data-add-todo': card.id, class: 'add-todo' },
    icon('plus', 'add-todo-icon'),
    el('input', { class: 'input input-sm input-ghost', name: 'text', placeholder: 'Add a todo', 'aria-label': 'New todo', required: true, autocomplete: 'off' }),
    el('button', { type: 'submit', class: 'btn btn-outline btn-sm' }, 'Add'));
  return submitOf(form, (d) => actions.addTodo(card.id, { text: d.get('text') }));
}

/** Rows in the card's Waiting on you group: what the folded header must still show. */
export const waitingCount = (card) => card.groups?.find((g) => g.key === 'waiting')?.rows.length ?? 0;

function badges(card) {
  const waiting = waitingCount(card);
  const done = card.todos.filter((t) => t.done).length;
  const total = card.todos.length;
  return el('div', { class: 'card-badges' },
    waiting ? el('span', { class: 'badge badge-warning', 'data-badge': 'waiting', 'aria-label': `${waiting} ${waiting === 1 ? 'session' : 'sessions'} waiting on you` }, el('span', { class: 'badge-dot' }), `${waiting} waiting`) : null,
    total ? el('span', { class: `badge ${done === total ? 'badge-success' : 'badge-secondary'}`, 'data-badge': 'todos', 'aria-label': `${done} of ${total} todos done` }, icon('check'), `${done}/${total}`) : null);
}

function cardActions(card, ctx) {
  const { actions, ui } = ctx;
  if (ui.confirmDelete === card.id) {
    const confirm = el('div', { class: 'confirm-delete', 'data-confirm-delete': true, role: 'group', 'aria-label': 'Confirm delete' },
      el('span', { class: 'confirm-text' }, 'Delete card?'),
      listen(button('btn-destructive btn-sm', { 'data-confirm-yes': true }, 'Delete'), 'click', () => actions.deleteCard(card.id)),
      listen(button('btn-ghost btn-sm', { 'data-cancel': true }, 'Cancel'), 'click', () => actions.closeForms()));
    return onEscape(confirm, () => actions.closeForms());
  }
  return el('div', { class: 'card-actions' },
    ctx.reorder.handle(card.id),
    listen(iconButton('pencil', 'Edit card', { 'data-edit': card.id }), 'click', () => actions.editCard(card.id)),
    listen(iconButton('trash-2', 'Delete card', { 'data-delete': card.id }), 'click', () => actions.askDelete(card.id)));
}

/** A card: a foldable head (title, actions, badges) and a body (description, todos, sessions). sessions.js fills `data-sessions`. */
export function renderCard(card, ctx) {
  const { actions, ui, collapsed } = ctx;
  const editing = ui.editCard === card.id;
  const open = editing || !collapsed.has(card.id);
  const bodyId = `card-body-${card.id}`;
  const head = editing
    ? editCardForm(card, actions)
    : el('div', { class: 'card-head' },
      el('h2', { class: 'card-title' },
        listen(el('button', { type: 'button', class: 'card-toggle', 'data-toggle': card.id, 'aria-expanded': String(open), 'aria-controls': bodyId },
          icon('chevron-right', 'chevron'), el('span', { class: 'card-title-text' }, card.title)), 'click', () => actions.toggleCard(card.id))),
      cardActions(card, ctx),
      badges(card));
  return el('article', { 'data-card': card.id, class: 'card', 'data-collapsed': open ? null : 'true', 'data-attention': waitingCount(card) ? 'true' : null },
    head,
    el('div', { class: 'card-body', id: bodyId, hidden: !open },
      !editing && card.description ? el('p', { class: 'description' }, card.description) : null,
      el('section', { class: 'todos-section' },
        el('h3', { class: 'section-label' }, 'Todos'),
        card.todos.length ? el('ul', { class: 'todos' }, card.todos.map((t) => todoItem(card, t, ctx))) : null,
        addTodoForm(card, actions)),
      el('section', { 'data-sessions': card.id, class: 'sessions-section' })));
}
