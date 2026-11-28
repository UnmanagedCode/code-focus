# Architecture

## Module map

| Path | Responsibility |
|---|---|
| `server.js` | Wiring only: config → store → cc client → service → HTTP on `127.0.0.1:$PORT`. Exits non-zero without `CONDUCTOR_PLUGIN_DATA_DIR`. |
| `src/config.js` | `resolveConfig(env)`: `dataDir`, `conductorUrl`, `port`. The only reader of `process.env`; never reads `PROJECTS_ROOT`. |
| `src/ccMirror.js` | Ports of cc's top-pane derivations (see below). DOM-free. |
| `src/groups.js` | `attachedGroups`, `pickerGroups`, `liveInstanceFor`, `GROUP_ORDER`, `HEADINGS`. |
| `src/ccClient.js` | `createCcClient`: `instances()` (coalesced) and `locate(sid)`, bounded by `CC_TIMEOUT_MS` and `CC_MAX_BYTES`. |
| `src/inactive.js` | `createInactiveResolver`: `reason(sid)` cached per session for `LOCATE_TTL_MS`; `forget(sid)`. |
| `src/model.js` | Pure document ops, validation, `FocusError`. |
| `src/store.js` | `createStore`: load, snapshot, serialised `mutate`. |
| `src/service.js` | Use cases: view, picker, card/todo ops, attach, detach. |
| `src/http/app.js` | Routing, JSON guard, headers, static allowlist, error mapping. |
| `public/` | `index.html`, `app.js` (state, poll, events), `lib/dom.js` (the only DOM sink), `lib/api.js`, `render/{cards,sessions,picker}.js`. |

## Data flow

Browser poll (`POLL_MS`) → `GET api/view` → `service.view()` → one `ccClient.instances()` + `store.snapshot()` → `attachedGroups` (plus `inactive.reason` for unlisted sessions) → JSON. Mutations go through `service` → `store.mutate`. The backend reads cc; the page never calls cc.

## Store

- `$CONDUCTOR_PLUGIN_DATA_DIR/focus.json`: `{version, cards:[{id,title,description,todos:[{id,text,done}], sessions:[{sessionId,label}]}]}`. Arrays keep insertion order. Directory mode `0700`, file `0600`.
- `mutate(op)` runs on one promise queue: clone the latest committed doc, apply `op`, write atomically (temp file in the same directory, sync, rename), then commit the clone in memory. A throwing op or a failed write changes nothing and removes the temp file (`STORE_WRITE_FAILED`).
- `load()`: a missing file is an empty doc and nothing is written until the first mutation; bad JSON or an unsupported version makes every later call throw (`STORE_UNREADABLE`, `STORE_VERSION_UNSUPPORTED`) and the file is never touched.
- Attachments are never pruned by cc state. `label` is the last-seen `displayLabel`; `service.view()` refreshes it for every attachment of a session whose live label changed (a failure is logged and the view still answers).

## cc mirror

`src/ccMirror.js` is a port of cc's grouping, label, unread and top-level-session derivations, keeping cc's names and wording; each function names its cc source file and symbol. The gated test `tests/mirror/ccSync.test.mjs` imports cc's own source and compares every port over the full input cross-product, the top-level set and order, and the Strip headings. `topLevelEntries` fuses cc's live-conductor derivation with its top-level entries, reading `/api/instances` only. See the wiki pages `top-pane-set` and `cc-mirror`.

## Freshness

Polling, not push: each view request does one coalesced cc read, so lag is bounded by `POLL_MS` plus cc's own update. The frontend re-renders session sections and the open picker on every poll, but cards and todos only when their data signature changes, and defers that while focus is inside a form. Only poll refreshes are deferred: `mutate` in `public/app.js` refreshes with `force`, so a change made on the page re-renders at once even though the submitting control still has focus. A change closes and clears the form that submitted it (its key is `submitted` in `mutate`); any form with that same key is treated as the submitted one, even if the user reopened it meanwhile. Every other open form stays open and keeps its typed text across `renderAll` (`captureDrafts`/`restoreDrafts`, keyed by the form's `data-*` attribute); the focused field and caret are restored only when the frame's document had focus at capture time, so a slow change never pulls focus out of cc's UI. If the follow-up view read fails, the submitted form is still closed or cleared. `mutate` also allows one request in flight; calls made meanwhile are dropped without sending.

## Security

- CSP, nosniff and no-store on every response, including errors and `clientError`.
- State-changing routes require a JSON content type; bodies are capped by `BODY_MAX`.
- Text-only DOM sink (`public/lib/dom.js` refuses `on*`, `style`, `href`, `src` and script-like elements); no `innerHTML`.
- Binds loopback only. Outbound cc calls have a timeout and a byte cap.
- Static serving is an allowlist; the host URLs 404 standalone.

## Tests

Run with `npm test` (`node --test`, no network, no real data dir; the script unsets `PROJECTS_ROOT`, `CONDUCTOR_URL` and `CONDUCTOR_PLUGIN_DATA_DIR`).

| Area | Files |
|---|---|
| Mirror, grouping | `tests/mirror/`, `tests/model/groups.test.mjs` |
| Ops, store | `tests/model/ops.test.mjs`, `tests/store/store.test.mjs` |
| cc client, inactive reasons | `tests/model/ccClient.test.mjs`, `tests/model/inactive.test.mjs` |
| HTTP, boot | `tests/server/` (a `createApp` over a fake cc and a temp dir; a spawned `server.js`) |
| UI | `tests/ui/render.test.mjs` (happy-dom, stub `api`/`bridge`, manual scheduler) |
| Source scans, identity, config | `tests/safety/`, `tests/core/` |
| Gated | `RUN_CC_MIRROR=1` (`ccSync`), `RUN_CC_MANIFEST=1` (`tests/gated/ccManifest.test.mjs`), both with `CC_PROJECTS_ROOT` |

Helpers: `tests/helpers/fakeCc.mjs` (a fake cc with mutable instances and locate answers), `tests/helpers/fixtures.mjs`. Every test makes and removes its own temp dir.

## Visual harness

`npm run harness` (`harness/playwright/golden-path.mjs`) boots the server with a sandboxed data dir against the fake cc, seeds a card over the API, stubs `window.ccBridge`, asserts the groups, picker set, open/refusal behaviour and inert hostile text, and asserts the page never scrolls horizontally at narrow and normal widths with very long unbroken text, and writes screenshots (light, dark, refusal, picker, standalone, narrow, narrow picker) to the gitignored `harness/playwright/screenshots/`. It needs `CC_PROJECTS_ROOT` to find the shared code-playwright harness.
