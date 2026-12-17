# Protocol

## Plugin HTTP API

Served by `src/http/app.js` under the plugin's URL prefix (`/plugins/code-focus/`), on `127.0.0.1`. Errors are `{error, code}`.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/api/health` | | `200 {ok:true}` |
| GET | `/api/view` | | `200 {cc, cards}` |
| GET | `/api/picker` | | `200 {cc, groups}` |
| POST | `/api/cards` | `{title, description?}` | `201` card |
| PATCH | `/api/cards/:id` | `{title?, description?}` | `200` card |
| DELETE | `/api/cards/:id` | `{}` | `204` |
| POST | `/api/cards/:id/move` | `{before: id\|null}` (required) | `204` |
| POST | `/api/cards/:id/todos` | `{text}` | `201` todo |
| PATCH | `/api/cards/:id/todos/:todoId` | `{text?, done?}` | `200` todo |
| DELETE | `/api/cards/:id/todos/:todoId` | `{}` | `204` |
| POST | `/api/cards/:id/sessions` | `{sessionId}` | `201 {sessionId, label}`; `200` when already attached |
| DELETE | `/api/cards/:id/sessions/:sessionId` | `{}` | `204` |

Shapes:
- `cc`: `{ok:true}` or `{ok:false, error}`.
- View card: `{id, title, description, todos:[{id,text,done}], attached:[{sessionId,label}], groups}`; `groups` is `null` when cc is unavailable, else `[{key, heading, rows:[{sessionId,label,reason,unread,dot}]}]` with `key` in `waiting|running|finished|inactive`.
- `dot` (additive): `{status, waiting:'worker'|'job'|null, needsYou:boolean}`, the row's status dot as cc's sidebar `dotState` derives it (`dotOf` in `src/groups.js`). `status` is the instance's display status; a listed dead instance gives `exited`/`crashed`, an unlisted attachment `offline`.
- Picker `groups` use the same shape (live groups only); `[]` when cc is unavailable.
- `cards` in the view are in manual order: the order of the stored list; a created card is first. `move` puts the card before the card `before` names, or last when `before` is `null`; moving to the place it already holds is a valid no-op.
- Card (mutation results): the view card without `groups`.

Rules for every non-GET request:
- `Content-Type: application/json`, else `415 UNSUPPORTED_MEDIA_TYPE`.
- Body at most `BODY_MAX` bytes, else `413 BODY_TOO_LARGE`.
- Valid JSON, else `400 INVALID_ARGUMENT`. DELETE sends `{}`.
- A PATCH or POST body with an unknown key is `400 INVALID_ARGUMENT`.

Other statuses and codes:

| Code | Status | When |
|---|---|---|
| `INVALID_ARGUMENT` | 400 | validation (title/text empty or too long, bad `done`, bad session id, unknown key, move with `before` missing, not a string or null, or equal to the card itself) |
| `CARD_UNKNOWN` | 404 | no such card |
| `TODO_UNKNOWN` | 404 | no such todo |
| `SESSION_NOT_ATTACHED` | 404 | detach of a session not on the card |
| `NOT_FOUND` | 404 | unknown `/api/*` path |
| `METHOD_NOT_ALLOWED` | 405 | known path, other method (non-API paths: plain-text 405) |
| `ANCHOR_UNKNOWN` | 409 | move's `before` names no card (e.g. deleted by another client); nothing changes |
| `NOT_IN_TOP_PANE` | 409 | attach of a session not live in the top pane, checked against a fresh cc read |
| `CC_UNAVAILABLE` | 503 | attach while cc is unset, unreachable or answers badly |
| `STORE_UNREADABLE`, `STORE_VERSION_UNSUPPORTED`, `STORE_WRITE_FAILED` | 500 | store problems |

Static files: `public/**/*.{html,js,css}` only; `/` is `index.html`. Anything else, including `/pluginBridge.js` and `/pluginTheme.css`, is a plain-text 404 (those two exist only on cc's host origin).

Every response carries `Content-Security-Policy` (`CSP` in `src/http/app.js`), `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.

## cc REST calls consumed (backend only)

| Call | Used for | Fields read |
|---|---|---|
| `GET $CONDUCTOR_URL/api/instances` | the top-pane set, groups, labels, unread | `id, sessionId, project, status, displayStatus, conducted, awaitingWake, waitingOnJob, awaitingUser, awaitingUserSource, displayLabel, turnEndSeq, viewedSeq, lastResponseAt, createdAt` |
| `GET $CONDUCTOR_URL/api/sessions/:sid/locate` | reason for an unlisted attachment | status `200` with `archived`, or `404` |

One `/api/instances` read per view, picker or attach (concurrent reads share one request). `locate` runs only for attachments missing from the list.

## Bridge call used (frontend only)

`window.ccBridge.openSession(sessionId)` → `Promise<{ok, live?, code?}>`; it never rejects. `ok:false` surfaces as the row's refusal line with `code`. Nothing else on the bridge is used.
