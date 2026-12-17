# Architecture

## Module map

| Path | Responsibility |
|---|---|
| `server.js` | Wiring only: config → store → cc client → service → HTTP on `127.0.0.1:$PORT`. Exits non-zero without `CONDUCTOR_PLUGIN_DATA_DIR`. |
| `src/config.js` | `resolveConfig(env)`: `dataDir`, `conductorUrl`, `port`. The only reader of `process.env`; never reads `PROJECTS_ROOT`. |
| `src/ccMirror.js` | Ports of cc's top-pane derivations (see below). DOM-free. |
| `src/groups.js` | `attachedGroups`, `pickerGroups`, `liveInstanceFor`, `dotOf` (each row's `dot`, a port of cc's `derive.ts` `dotState`), `GROUP_ORDER`, `HEADINGS`. |
| `src/ccClient.js` | `createCcClient`: `instances()` (coalesced) and `locate(sid)`, bounded by `CC_TIMEOUT_MS` and `CC_MAX_BYTES`. |
| `src/inactive.js` | `createInactiveResolver`: `reason(sid)` cached per session for `LOCATE_TTL_MS`; `forget(sid)`. |
| `src/model.js` | Pure document ops, validation, `FocusError`. |
| `src/store.js` | `createStore`: load, snapshot, serialised `mutate`. |
| `src/service.js` | Use cases: view, picker, card/todo ops, attach, detach. |
| `src/http/app.js` | Routing, JSON guard, headers, static allowlist, error mapping. |
| `public/` | `index.html`, `app.js` (state, poll, events; builds the page header once), `lib/text.js` (display text shared by the banner and the picker: `ccDownText`), `lib/dom.js` (the only DOM sink; `icon(name)` builds lucide SVGs from the frozen `ICONS`), `lib/focus.js` (focus across rebuilds), `lib/api.js`, `render/{cards,sessions,picker,search,reorder}.js` (`reorder.js`: card order by pointer drag and keyboard on the grip, with the pure `slotFor`/`keyTarget`; `search.js`: the search field with its clear button, used by the header and picker filters), `style.css` (cc tokens and component values). |

## Data flow

Browser poll (`POLL_MS`) → `GET api/view` → `service.view()` → one `ccClient.instances()` + `store.snapshot()` → `attachedGroups` (plus `inactive.reason` for unlisted sessions) → JSON. Mutations go through `service` → `store.mutate`. The backend reads cc; the page never calls cc.

## Store

- `$CONDUCTOR_PLUGIN_DATA_DIR/focus.json`: `{version, cards:[{id,title,description,todos:[{id,text,done}], sessions:[{sessionId,label}]}]}`. The order of `cards` is the card order: `model.moveCard` is the only op that permutes it, `createCard` prepends and `deleteCard` filters. There is no order field. Directory mode `0700`, file `0600`.
- `mutate(op)` runs on one promise queue: clone the latest committed doc, apply `op`, write atomically (temp file in the same directory, sync, rename), then commit the clone in memory. A throwing op or a failed write changes nothing and removes the temp file (`STORE_WRITE_FAILED`).
- `load()`: a missing file is an empty doc and nothing is written until the first mutation; bad JSON or an unsupported version makes every later call throw (`STORE_UNREADABLE`, `STORE_VERSION_UNSUPPORTED`) and the file is never touched.
- Attachments are never pruned by cc state. `label` is the last-seen `displayLabel`; `service.view()` refreshes it for every attachment of a session whose live label changed (a failure is logged and the view still answers).

## cc mirror

`src/ccMirror.js` is a port of cc's grouping, label, unread and top-level-session derivations, keeping cc's names and wording; each function names its cc source file and symbol. The gated test `tests/mirror/ccSync.test.mjs` imports cc's own source and compares every port over the full input cross-product, the top-level set and order, and the Strip headings. `topLevelEntries` fuses cc's live-conductor derivation with its top-level entries, reading `/api/instances` only. See the wiki pages `top-pane-set` and `cc-mirror`.

## Freshness

Polling, not push: each view request does one coalesced cc read, so lag is bounded by `POLL_MS` plus cc's own update. The frontend re-renders session sections and the open picker on every poll, but cards and todos only when their data signature changes, and defers that while focus is inside a form. Only poll refreshes are deferred: `mutate` in `public/app.js` refreshes with `force`, so a change made on the page re-renders at once even though the submitting control still has focus. A change closes and clears the form that submitted it (its key is `submitted` in `mutate`); any form with that same key is treated as the submitted one, even if the user reopened it meanwhile. Every other open form stays open and keeps its typed text across `renderAll` (`captureDrafts`/`restoreDrafts`, keyed by the form's `data-*` attribute); the focused field and caret are restored only when the frame's document had focus at capture time, so a slow change never pulls focus out of cc's UI. If the follow-up view read fails, the submitted form is still closed or cleared. `mutate` also allows one request in flight; calls made meanwhile are dropped without sending.

Reorder: `moveCard` in `public/app.js` ignores calls while a change is in flight, moves the card node at once (DOM only; the order rule lives in `model.moveCard`), refocuses its grip, then sends `POST …/move` through `mutate`; the forced refresh rebuilds from the server's order. A refused move runs a forced refresh too, then shows the refusal again (a successful view read clears `error`). `reorder.active()` (a drag past the slop) joins the focus-in-form rule that defers poll rebuilds, and `onEnd` flushes the deferred rebuild unless the drag sent a move. `canReorder` (no filter text, more than one card, nothing in flight) gates starting a drag or acting on a key; `applyFilter` separately sets each grip's `disabled` and tooltip from the filter text and the card count only, so a grip stays enabled while a change is in flight and its presses are ignored. A drop re-checks the in-flight lock in `moveCard`, because a key pressed during a drag can start a change.

Page structure: `mount` builds the sticky header (`data-page-head`: title, `data-summary`, `data-filter`, `data-new`, `data-banner`) once, and a `data-cards` list; `renderAll` clears and rebuilds only the list, while `renderBanner`/`renderSummary`/`applyFilter` update the header and toggle `hidden` on cards in place. So the filter keeps its value, focus and caret through every poll, and since it sits outside every `<form>` it never defers a poll. Page-memory state in `mount`: `collapsed` (card ids) and `folded` (`foldKey(cardId, group)`) are separate from `ui`, so `closeForms` never resets them; `picker.query` survives picker rebuilds.

Focus across rebuilds (`public/lib/focus.js`): a focused node is keyed by its card (`data-card` of the closest card, `''` outside one) plus its first `data-*` attribute and value, because one session can sit on several cards. `renderSessions` captures and restores it around every rebuild; `restoreFocus` uses `focus({ preventScroll: true })` so a restored row is not scrolled into view, while explicit action targets (`focusTarget`) use plain `focus()`. Scroll: `fillSessions` puts back the `scrollTop` of the strip and the picker list (`SCROLLERS`, read by `scrollOf`); `renderAll` reads `scrollOf` for every card before it clears the list and passes each card's own values through `renderSessions`. `scrollTop` reads 0 inside a `hidden` ancestor, so a card hidden by the filter or collapsed during a rebuild reopens its strip at the top; `renderAll` keeps `captureDrafts`/`restoreDrafts` for form fields and restores any other focused node by key. Each action may name a focus target (`T` in `app.js`), passed through `mutate`'s `via.focus` and `refresh` to `renderAll`. Both capture and targets apply only when `document.hasFocus()` held; a target set by a landed change also yields when focus went back into a draft the user was typing in elsewhere. `mutate` sets `aria-busy` on `data-cards` while a change is in flight.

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
| UI reorder | `tests/ui/reorder.test.mjs` (happy-dom; stubbed `getBoundingClientRect` and dispatched `PointerEvent`s) |
| UI focus module | `tests/ui/focus.test.mjs` (happy-dom) |
| Source scans, style guard, identity, config | `tests/safety/` (`style.test.mjs`: tokens, colour literals, font, CSP), `tests/core/` |
| Gated | `RUN_CC_MIRROR=1` (`ccSync`), `RUN_CC_MANIFEST=1` (`tests/gated/ccManifest.test.mjs`), `RUN_CC_STYLE=1` (`tests/safety/style.test.mjs`: the fallback palette vs cc's `themeTokens.css`, derived tokens vs `index.css`, the `COPIED` component values vs their cc class tokens, `ICONS` vs cc's lucide-react), all with `CC_PROJECTS_ROOT` |

Helpers: `tests/helpers/fakeCc.mjs` (a fake cc with mutable instances and locate answers), `tests/helpers/fixtures.mjs`, `tests/helpers/ui.mjs` (the happy-dom page harness: `setup`, `boot`, `card`, `view`, `q`, `qa`). Every test makes and removes its own temp dir.

## Visual harness

Both scripts need `CC_PROJECTS_ROOT` to find the shared code-playwright harness, share `harness/playwright/seed.mjs` (fake cc, sandboxed server, seeded cards, `ccBridge` stub, `bootCcDown`), and never touch a real data dir, projects root or cc.

- `npm run harness` (`golden-path.mjs`): asserts the groups, picker set, open/refusal behaviour and inert hostile text; that the page never scrolls horizontally at 900px and 380px with very long unbroken text, in every state (cards, picker, collapsed, filtered, no match, edit card, delete confirm, edit todo, filtered picker, empty, cc unreachable); that a folded card still shows its badges; that a Tab-focused session row keeps focus through a poll; that at 380px a strip row keeps focus and the strip keeps its scroll through a poll, including when the focused row is scrolled out of view; that the filters' clear buttons fit beside the text and search icon at 900, 380 and 320px; that two todos can be added from the keyboard in a row; that Esc closes the picker; card reorder at 900, 380 and 320px (a mouse drag shows the indicator without horizontal overflow and the order persists across a reload; at 900px ↓ keeps focus on the grip through a poll and the filter disables every grip); a real touch drag at 380px that reorders without panning the page; and edge auto-scroll with every card expanded. Screenshots (each new state light and dark) go to the gitignored `harness/playwright/screenshots/`.
- `npm run harness:sweep` (`sweep.mjs`): every state (including `picker-filtered` and `dragging`, which holds a grip drag over the first card) at 320, 380, 600, 900 and 1280px in light and dark, plus `1280-embedded` (`data-cc-theme` set and `--cc-session-width: 720px`), to `$SHOTS_DIR` (default `harness/playwright/screenshots/sweep`) as `<state>/<width>-<theme>.png` with an `index.md`. States are reached through the stable `data-*` hooks only, so the same script captures any version for before/after review; states a version lacks are skipped. No assertions.
