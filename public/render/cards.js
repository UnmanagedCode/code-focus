import { el, listen } from '../lib/dom.js';

const submitOf = (form, fn) => listen(form, 'submit', (e) => { e.preventDefault(); fn(new FormData(form)); });

function cardForm(card, actions) {
  const form = el('form', { 'data-edit-card': card.id },
    el('input', { name: 'title', value: card.title, 'aria-label': 'Title', required: true }),
    el('textarea', { name: 'description', rows: 3, 'aria-label': 'Description' }, card.description),
    el('button', { type: 'submit' }, 'Save'),
    listen(el('button', { type: 'button', 'data-cancel': true }, 'Cancel'), 'click', () => actions.closeForms()));
  return submitOf(form, (d) => actions.updateCard(card.id, { title: d.get('title'), description: d.get('description') }));
}

export function newCardForm(actions) {
  const form = el('form', { 'data-new-card': true },
    el('input', { name: 'title', placeholder: 'Title', 'aria-label': 'Title', required: true }),
    el('textarea', { name: 'description', rows: 3, placeholder: 'Description', 'aria-label': 'Description' }),
    el('button', { type: 'submit' }, 'Create'),
    listen(el('button', { type: 'button', 'data-cancel': true }, 'Cancel'), 'click', () => actions.closeForms()));
  return submitOf(form, (d) => actions.createCard({ title: d.get('title'), description: d.get('description') }));
}

function todoItem(card, todo, ctx) {
  const { actions, ui } = ctx;
  if (ui.editTodo === `${card.id}\0${todo.id}`) {
    const form = el('form', { 'data-edit-todo': todo.id },
      el('input', { name: 'text', value: todo.text, 'aria-label': 'Todo text', required: true }),
      el('button', { type: 'submit' }, 'Save'),
      listen(el('button', { type: 'button', 'data-cancel': true }, 'Cancel'), 'click', () => actions.closeForms()));
    return el('li', null, submitOf(form, (d) => actions.updateTodo(card.id, todo.id, { text: d.get('text') })));
  }
  const box = el('input', { type: 'checkbox', checked: todo.done, 'aria-label': `Done: ${todo.text}` });
  listen(box, 'change', () => actions.updateTodo(card.id, todo.id, { done: box.checked }));
  return el('li', { class: 'todo', 'data-todo': todo.id, 'data-done': todo.done ? 'true' : null },
    box, el('span', { class: 'todo-text' }, todo.text),
    listen(el('button', { type: 'button', 'data-edit-todo-btn': todo.id }, 'Edit'), 'click', () => actions.editTodo(card.id, todo.id)),
    listen(el('button', { type: 'button', 'data-delete-todo': todo.id, 'aria-label': `Delete todo ${todo.text}` }, 'Delete'), 'click', () => actions.deleteTodo(card.id, todo.id)));
}

/** A card: header, description, todos; the sessions container is filled by sessions.js. */
export function renderCard(card, ctx) {
  const { actions, ui } = ctx;
  const head = ui.editCard === card.id
    ? cardForm(card, actions)
    : el('div', { class: 'card-head' },
      el('h2', null, card.title),
      card.description ? el('p', { class: 'description' }, card.description) : null,
      el('div', { class: 'card-actions' },
        listen(el('button', { type: 'button', 'data-edit': card.id }, 'Edit'), 'click', () => actions.editCard(card.id)),
        ui.confirmDelete === card.id
          ? el('span', { 'data-confirm-delete': true }, 'Delete card? ',
            listen(el('button', { type: 'button', 'data-confirm-yes': true }, 'Yes'), 'click', () => actions.deleteCard(card.id)), ' ',
            listen(el('button', { type: 'button', 'data-cancel': true }, 'No'), 'click', () => actions.closeForms()))
          : listen(el('button', { type: 'button', 'data-delete': card.id }, 'Delete'), 'click', () => actions.askDelete(card.id))));
  const addTodo = submitOf(el('form', { 'data-add-todo': card.id },
    el('input', { name: 'text', placeholder: 'Add a todo', 'aria-label': 'New todo', required: true }),
    el('button', { type: 'submit' }, 'Add')), (d) => actions.addTodo(card.id, { text: d.get('text') }));
  return el('article', { 'data-card': card.id, class: 'card' },
    head,
    el('ul', { class: 'todos' }, card.todos.map((t) => todoItem(card, t, ctx))),
    addTodo,
    el('div', { 'data-sessions': card.id, class: 'sessions' }));
}
