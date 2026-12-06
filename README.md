# Code Focus

A code-conductor plugin for keeping track of parallel work. You keep **focus cards** (a title, a description and a todo list) and **attach cc sessions** to them. Each card shows its sessions grouped the way cc's sidebar top pane groups them, plus an **Inactive** group for sessions that are no longer live. Clicking a session row opens it in cc.

It has no MCP tools, depends on no other plugin and links to no project or worktree.

## Using it

- **Cards.** New card, then Edit or Delete (inline confirm) on each card. Drag a card's grip, or use ↑/↓ on it, to reorder. Click a card's title to fold it; a folded card still shows how many sessions wait on you and its todo progress. The header's filter narrows the list; its summary counts cards and sessions waiting on you.
- **Todos.** Add, edit, tick and delete per card. A ticked todo stays listed, struck through.
- **Attach.** *Attach* (in a card's Sessions head) opens a filterable picker of the sessions in cc's sidebar top pane (live conductors and hand-spawned sessions; conducted workers are not offered). Sessions already on the card are disabled. One session may sit on several cards.
- **Groups.** A card's sessions sit under the sidebar headings (Waiting on you, Running, Finished) or Inactive, styled like cc's sidebar Strip; a heading folds its group. Each row shows cc's status dot, a label and why it is in its group; a Finished row with an unseen turn end is bold.
- **Open.** Inside cc, clicking a row calls the bridge's `openSession`; live and ended sessions both open. If cc refuses, the row shows `Couldn't open this session: <code>`. Standalone, rows are display-only.
- **Inactive.** An attachment is never removed because its session left cc; only Detach (×) or deleting the card removes it. Inactive rows show the last label cc gave and a reason: the instance status, `archived`, `ended`, `not found` or `unknown`.

Details: [docs/features.md](docs/features.md).

## Go-live

1. Once the plugin is on the main checkout's default branch (cc reads the manifest from the main checkout), open cc.
2. Settings → Plugins → **Rescan**, then **Enable** on the Code Focus row. Equivalent REST: `POST $CONDUCTOR_URL/api/plugins/rescan`, then `POST $CONDUCTOR_URL/api/plugins/code-focus/enable`.
3. Open **Focus** from the app switcher (under the Plan & track category). The backend starts on first use. No `npm install` is needed: there are no runtime dependencies.
4. After a code change: Settings → Plugins → **Restart** (`POST $CONDUCTOR_URL/api/plugins/code-focus/restart`).

## Data

Everything is in `$CONDUCTOR_PLUGIN_DATA_DIR/focus.json` (cc's plugin data directory for `code-focus`). The server refuses to start without that variable.

## Running and testing

| Task | Command |
|---|---|
| Run standalone | `CONDUCTOR_PLUGIN_DATA_DIR=$(mktemp -d) npm start` (set `CONDUCTOR_URL` to see session status) |
| Install dev dependency | `npm install` (happy-dom, tests only) |
| Tests | `npm test` |
| Gated tests (read cc's source) | `RUN_CC_MIRROR=1 RUN_CC_MANIFEST=1 RUN_CC_STYLE=1 CC_PROJECTS_ROOT=<projects root> npm test` |
| Visual harness | `CC_PROJECTS_ROOT=<projects root> npm run harness` |
| Size-sweep screenshots | `CC_PROJECTS_ROOT=<projects root> [SHOTS_DIR=<dir>] npm run harness:sweep` |

## Defaults

By symbol: `DEFAULT_PORT` (`src/config.js`), `POLL_MS` (`public/app.js`), `LOCATE_TTL_MS` (`src/inactive.js`), `CC_TIMEOUT_MS` and `CC_MAX_BYTES` (`src/ccClient.js`), `BODY_MAX` (`src/http/app.js`), `TITLE_MAX`, `DESCRIPTION_MAX` and `TODO_MAX` (`src/model.js`).

## Layout

```
conductor.plugin.json   manifest        server.js   wiring only
src/                    config, ccMirror, groups, ccClient, inactive, model, store, service, http/app
public/                 index.html, app.js, style.css, lib/ (dom, focus, api), render/ (cards, sessions, picker, search, reorder)
tests/  harness/playwright/  docs/
```

Docs: [features](docs/features.md) · [protocol](docs/protocol.md) · [architecture](docs/architecture.md).

## Known limitations

- Status is polled (`POLL_MS`), so it lags cc by a few seconds.
- Conductor order uses instance activity only; cc also folds in `.conduct` disk-row activity.
- The Inactive reason for an unlisted session can lag by up to `LOCATE_TTL_MS`.
- An Inactive label is the last one seen.
- No archiving.
- Collapse, fold and filter state is per page load.
- While cc is unreachable no status is shown; attachments render as a plain list.
- `GET api/view` refreshes stored labels, so a read can write the file (text copied from cc only).
- cc's top pane labels a row with its conductor title; Code Focus shows `displayLabel`. They differ only for untitled sessions.
