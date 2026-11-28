# Features

## Cards

- A card has a title (required, trimmed, at most `TITLE_MAX` characters), a description (verbatim, at most `DESCRIPTION_MAX`) and a todo list (`src/model.js`).
- Header: **New card** opens an inline form (title, description). A banner line shows backend or cc errors, e.g. `cc unreachable: <error>`.
- Per card: Edit (inline form), Delete (inline `Delete card? Yes / No`).
- Cards are listed in creation order; there is no reordering or archive.

## Todos

- Checkbox, text, Edit (inline) and Delete per item; an add form follows the list. Text is at most `TODO_MAX` characters.
- A ticked todo stays in the list, struck through.

## Attached sessions

- **Attach session** opens the picker: the sessions of cc's sidebar top pane, grouped as the sidebar groups them, one button per session. Sessions already attached to this card are disabled and tagged `attached`. The picker closes after an attach or on Close.
- Offered: live conductors and hand-spawned sessions that have a session id. Not offered: conducted workers, section leads, exited or crashed sessions.
- A session can be attached to several cards; Detach (×) removes it from one card only.
- Attachments are never pruned automatically.

### Groups

Groups follow `GROUP_ORDER` in `src/groups.js`; empty groups are hidden and each heading shows its count.

| Group | Members | Row reason |
|---|---|---|
| Waiting on you | live, asking you something | ask kind and source, then run state, e.g. `plan approval · running`, `asked in text · idle` |
| Running | live, working or waiting on a worker or job | `working`, `on a worker`, `on a job` |
| Finished | live, idle, turn ended | `turn ended`, or `turn ended · unread` (row bold) |
| Inactive | not live | `exited`, `crashed` (listed dead instance), else `archived`, `ended`, `not found`, `unknown` |

- The three live groups use cc's sidebar headings and wording (see [architecture](architecture.md), "cc mirror").
- A live session wins over an ended one sharing its id.
- Live rows follow top-pane order (conductors first, newest activity first); Inactive rows follow attach order.
- Inactive means not live: a live session cannot be archived. `archived` / `ended` / `not found` come from cc's session locate and are cached per session for `LOCATE_TTL_MS`.

### Opening a row

- Embedded in cc, a row is a button: click calls `window.ccBridge.openSession(sessionId)`. Live and ended sessions open.
- If the result is `ok:false` (or the call throws) the row shows `Couldn't open this session: <code>` (`refused` when no code). The message survives refreshes and clears on the next successful open or on Detach.
- Standalone (no `ccBridge`), rows are plain text and clicking does nothing; Detach still works.
- A row's tooltip and accessible name are `<label> — <reason>`.

### cc unavailable

When `CONDUCTOR_URL` is unset or cc is unreachable, the banner says so, attachments render as one plain list without groups, and attaching is refused.

## Freshness

The page polls the plugin backend every `POLL_MS` (`public/app.js`) and refreshes right after each change. Session sections and an open picker refresh on every poll; cards and todos re-render only when their data changed, and not while focus is in a form. That wait applies to background polls only: a change you make re-renders at once and closes or clears the form you submitted (and any form with the same identity, such as the same card's edit form reopened meanwhile), even if the refresh fails; every other open form keeps what you typed and, when the page has focus, your cursor. Only one change is sent at a time; clicks while one is in flight are ignored.

## Untrusted text

Titles, descriptions, todo text and session labels render as text only.
