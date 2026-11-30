# Features

## Page header

- A sticky bar: the title (visually hidden when embedded, where cc's own header names the plugin), a summary line, a card filter and **New card**.
- Summary: `N cards`, then `· M waiting on you` (distinct sessions in any card's Waiting on you group), then `· showing K` while a filter is active.
- **Filter cards**: case-insensitive substring over each card's title, description, todo text and attached session labels. Esc, or the field's `x` button (shown only while it has text; it returns focus to the field), clears it. With no match, the list says so and offers **Clear filter**. An open New card form is never hidden.
- The banner sits under the bar, so it stays in view at any scroll position. Tone `error` for backend or change failures (e.g. `Code Focus backend unreachable`, a refused change's message); tone `warning` for cc being unavailable: `cc unreachable: <reason>`, the prefix shown once (the server's own message, e.g. `cc unreachable: fetch failed`, already carries it).

## Cards

- A card has a title (required, trimmed, at most `TITLE_MAX` characters), a description (verbatim, at most `DESCRIPTION_MAX`) and a todo list (`src/model.js`).
- **New card** (header, or the empty state's button) opens a form at the top of the list: Title, Description, Cancel, **Create**. The header button is disabled while it is open.
- Per card: Edit (pencil) opens the same form in place of the head and description, with **Save**. Delete (trash) asks inline `Delete card?` with a destructive **Delete** and Cancel.
- **Collapse**: the title is a button that folds the card to its head. A folded head still shows the badges: `n waiting` (rows in Waiting on you; hidden at 0) and todo progress `done/total` (hidden without todos). A card with anyone waiting gets a warning-tinted border. Editing a folded card unfolds it.
- Collapse state, group folds and the filter live in page memory only: they reset on reload.
- **Reorder**: each card head has a grip (`Move card`, left of Edit) and the list is one manual order. A new card goes at the end; deleting keeps the others' order; there is no archive.
  - Drag the grip: after a few pixels of movement the card dims and a line marks where it would land; releasing moves it. Dropping where it already sits, Esc, or a cancelled pointer sends nothing. Near the top (under the sticky header) or bottom edge of the viewport the page scrolls by itself. Touch drags work from the grip without a long press; the rest of the page still pans.
  - Keyboard on the focused grip: ↑/↓ move one place, Home/End move to the top/bottom. A key at an end keeps its default.
  - The move shows at once and the server's order replaces it; a refused move (e.g. the card it was placed before was deleted elsewhere) shows the error and restores the server's order. After a move the live region announces `Moved to position N of M`.
  - The grips are disabled while the filter has text (tooltip `Clear the filter to move cards`) and when there is one card. They are absent while a card is being edited or confirming a delete.
- Page states: `Loading focus cards…` before the first view; an error message if the first view fails; an empty state explaining cards with a **New card** button.

## Todos

- Checkbox and text per item; clicking the text ticks it. A ticked todo stays in the list, struck through. Text is at most `TODO_MAX` characters.
- Edit (pencil) and Delete (trash) appear on row hover or keyboard focus, and always on touch screens. Edit opens an inline form with Save and Cancel.
- The add field (`Add a todo`) is below the list; its **Add** button shows once something is typed. After adding, focus stays in the cleared field, so several todos can be entered in a row.

## Attached sessions

- The Sessions head carries **Attach**, which opens the picker right below it: the sessions of cc's sidebar top pane, grouped as the sidebar groups them, with a **Filter sessions** field (label and reason, case-insensitive; an `x` button, cc's filter clear, empties it and returns focus to it) that takes focus on open. While it filters, each group heading counts visible of total, e.g. `Running (1 of 7)`; otherwise `Running (7)`. Sessions already on this card are disabled and marked `Attached`. The picker closes after an attach, on Close, or on Esc; focus returns to Attach.
- Offered: live conductors and hand-spawned sessions that have a session id. Not offered: conducted workers, section leads, exited or crashed sessions.
- A session can be attached to several cards; Detach (×, revealed on row hover or focus) removes it from one card only.
- Attachments are never pruned automatically.
- With no attachments the section says `No sessions attached.`

### Groups

Groups follow `GROUP_ORDER` in `src/groups.js`; empty groups are hidden and each heading shows its count; Finished adds ` · k new` when k rows are unread. The groups sit in one box styled as cc's sidebar Strip (warning-tinted while anyone waits), capped at 35% of the viewport height and scrolling inside. While a card is shown, its strip and an open picker list keep their own scroll position through every poll and every change that rebuilds the cards (an edit, another client's change, a label update); a focused row keeps focus and is not scrolled back into view. A card collapsed, or hidden by the filter across a rebuild, reopens its strip at the top. A group heading folds and unfolds its group, per card.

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
- A row is one line: status dot, label and reason, each truncated; the tooltip and accessible name carry the full `<label> — <reason>`. Inactive rows are dimmed.

### Status dot

Each row's dot follows cc's sidebar `Dot` (from the row's `dot` field, see [protocol](protocol.md)):

| Dot | Meaning |
|---|---|
| green, pulsing | running (a turn in progress) |
| blue | idle, waiting on a worker or a job |
| amber | asking you something; an amber ring marks "needs you" (over a running green when mid-turn) |
| blue ring | unread turn end (Finished) |
| grey | idle |
| hollow red | exited |
| solid red | crashed |
| hollow grey | gone from cc (offline) |

With cc unavailable the plain list has no dots.

### cc unavailable

When `CONDUCTOR_URL` is unset or cc is unreachable, the banner says so (warning tone), attachments render as one plain list without groups, Attach is disabled (`cc is unreachable`), and the server refuses attaching.

## Keyboard

| Where | Key | Effect |
|---|---|---|
| any card or todo form, the delete confirm | Esc | cancel; focus returns to the control that opened it |
| card form (title or description) | Ctrl/⌘+Enter | submit |
| todo add/edit field, card title field | Enter | submit |
| picker | Esc | close; focus returns to Attach |
| header filter | Esc | clear the filter |
| card title | Enter/Space | collapse/expand |
| card grip | ↑ / ↓ | move the card one place up / down |
| card grip | Home / End | move the card to the top / bottom |
| card grip, mid-drag | Esc | cancel the drag |
| group heading | Enter/Space | fold/unfold the group |
| anywhere | Tab | row actions are revealed on focus |

Focus follows the work: Edit focuses the title field, Delete the confirm's Cancel, adding a todo keeps focus in the add field, ticking keeps it on the checkbox, Detach moves it to Attach, a new card's title button gets it after Create, and after a move it stays on that card's grip. A poll never moves focus, and focus is only moved while the page's document has focus.

## Freshness

The page polls the plugin backend every `POLL_MS` (`public/app.js`) and refreshes right after each change. Session sections and an open picker refresh on every poll; cards and todos re-render only when their data changed, and not while focus is in a form or a card is being dragged. That wait applies to background polls only: a change you make re-renders at once and closes or clears the form you submitted (and any form with the same identity, such as the same card's edit form reopened meanwhile), even if the refresh fails; every other open form keeps what you typed and, when the page has focus, your cursor. Only one change is sent at a time; clicks while one is in flight are ignored, and submit buttons look busy meanwhile. A focused session row, Detach, Attach, group heading or picker filter keeps focus through every poll.

## Untrusted text

Titles, descriptions, todo text and session labels render as text only.
