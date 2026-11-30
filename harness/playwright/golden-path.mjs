// Golden-path visual check against a fake cc. Screenshots land in harness/playwright/screenshots/ (gitignored).
// Never touches the real data dir, the real projects root or a live cc: all state is sandboxed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVIL } from '../../tests/helpers/fixtures.mjs';
import { browser, startSeededCc, bootPlugin, bootCcDown, seedCards, bridgeStub as stub } from './seed.mjs';
import { POLL_MS } from '../../public/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const { withPage } = browser;

const fake = await startSeededCc();
const srv = await bootPlugin(fake.url, { silent: false });
const extra = [];
const errors = [];
const hostUrl = /pluginBridge|pluginTheme|MIME type|Failed to load resource/;
const watch = (page) => {
  page.on('console', (m) => { if (m.type() === 'error' && !hostUrl.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
};
async function noOverflow(page, where) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  assert.ok(scroll <= inner, `${where}: page is ${scroll}px wide in a ${inner}px viewport`);
}
async function shootBoth(page, name) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
  await page.waitForTimeout(250); // let the theme transitions finish
  await page.screenshot({ path: path.join(shots, `${name}-light.png`), fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, `${name}-dark.png`), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
}
// The clear x sits inside its field: right of the search icon, left of nothing but the field's edge, and clear of the text area.
async function clearFits(page, box, where) {
  const g = await page.$eval(box, (b) => {
    const r = (n) => n.getBoundingClientRect();
    const input = b.querySelector('input');
    const pad = parseFloat(getComputedStyle(input).paddingRight);
    return { textRight: r(input).right - pad, inputRight: r(input).right, clear: r(b.querySelector('[data-clear-search]')), icon: r(b.querySelector('.search-icon')) };
  });
  assert.ok(g.clear.width > 0, `${where}: the clear button is shown`);
  assert.ok(g.icon.right < g.clear.left, `${where}: clear button clears the search icon`);
  assert.ok(g.textRight <= g.clear.left, `${where}: clear button clears the text area`);
  assert.ok(g.clear.right <= g.inputRight, `${where}: clear button sits inside the field`);
}
const visibleCards = (page) => page.$$eval('[data-card]', (n) => n.filter((x) => !x.hidden).length);

// The overhaul's states, each checked for horizontal overflow and screenshot in both themes at `w`.
async function newStates(page, w, card, long) {
  const main = `[data-card="${card.id}"]`;
  const lng = `[data-card="${long.id}"]`;
  for (const t of await page.locator('[data-toggle]').all()) await t.click();
  assert.equal(await page.locator('.card-body:not([hidden])').count(), 0, 'every card collapsed');
  assert.equal((await page.textContent(`${main} [data-badge="waiting"]`)).trim(), '2 waiting', 'a folded card still shows who waits');
  const todos = (await (await fetch(`${srv.url}/api/view`)).json()).cards.find((c) => c.id === card.id).todos;
  assert.equal((await page.textContent(`${main} [data-badge="todos"]`)).trim(), `${todos.filter((t) => t.done).length}/${todos.length}`, 'and its todo progress');
  await noOverflow(page, `${w} collapsed`);
  await shootBoth(page, `${w}-collapsed`);
  for (const t of await page.locator('[data-toggle]').all()) await t.click();

  await page.fill('[data-filter]', 'billing');
  assert.equal(await visibleCards(page), 1, 'the filter keeps only the billing card');
  await clearFits(page, '[data-page-head] .search', `${w} header filter`);
  await noOverflow(page, `${w} filtered`);
  await shootBoth(page, `${w}-filtered`);
  await page.fill('[data-filter]', 'zzzz-no-such-card');
  await page.waitForSelector('[data-clear-filter]');
  await noOverflow(page, `${w} no match`);
  await shootBoth(page, `${w}-no-match`);
  await page.click('[data-clear-filter]');
  assert.equal(await visibleCards(page), 2);

  await page.click(`${lng} [data-edit]`);
  await page.waitForSelector('[data-edit-card]');
  await noOverflow(page, `${w} edit card`);
  await shootBoth(page, `${w}-edit-card`);
  await page.press('[data-edit-card] [name=title]', 'Escape');
  assert.equal(await page.locator('[data-edit-card]').count(), 0, 'Esc closes the edit form');

  await page.click(`${main} [data-delete]`);
  await page.waitForSelector('[data-confirm-delete]');
  await noOverflow(page, `${w} confirm delete`);
  await shootBoth(page, `${w}-confirm-delete`);
  await page.click('[data-confirm-delete] [data-cancel]');

  await page.click(`${lng} [data-edit-todo-btn]`);
  await page.waitForSelector('[data-edit-todo]');
  await noOverflow(page, `${w} edit todo`);
  await shootBoth(page, `${w}-edit-todo`);
  await page.press('[data-edit-todo] [name=text]', 'Escape');

  await page.click(`${main} [data-attach]`);
  await page.waitForSelector('[data-pick]');
  await page.fill('[data-picker-filter]', 'billing');
  assert.equal(await page.locator('[data-pick]:visible').count(), 1, 'the picker filter narrows the entries');
  await clearFits(page, '[data-picker] .search', `${w} picker filter`);
  const pickHeads = await page.$$eval('[data-picker] [data-group]:not([hidden]) .group-head', (n) => n.map((x) => x.textContent));
  assert.deepEqual(pickHeads, ['Running (1 of 7)'], 'a filtered picker heading counts visible of total');
  await page.click('[data-picker] [data-clear-search]');
  assert.equal(await page.inputValue('[data-picker-filter]'), '', 'the clear button empties the picker filter');
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-picker-filter')), true, 'and returns focus to it');
  await page.fill('[data-picker-filter]', 'billing');
  await noOverflow(page, `${w} picker filtered`);
  await shootBoth(page, `${w}-picker-filtered`);
  await page.press('[data-picker-filter]', 'Escape');
  assert.equal(await page.locator('[data-picker]').count(), 0, 'Esc closes the picker');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-attach')), card.id, 'focus returns to Attach');
}

try {
  const { card, long } = await seedCards(srv.url);
  fake.settle();

  await withPage(async (page) => {
    watch(page);
    await page.addInitScript(stub);
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    const heads = await page.$$eval(`[data-card="${card.id}"] [data-sessions] [data-group] > h3`, (n) => n.map((x) => x.textContent));
    assert.deepEqual(heads, ['Waiting on you (2)', 'Running (4)', 'Finished (2 · 1 new)', 'Inactive (3)']);
    assert.equal(await page.locator(`[data-card="${card.id}"] [data-session-row]`).count(), 11);
    assert.equal(await page.textContent(`[data-session-row="f-evil"] .label`), EVIL[0], 'the hostile label is literal text');
    assert.equal(await page.locator('[data-card] img').count(), 0);
    await noOverflow(page, 'wide');
    assert.match(await page.textContent('[data-session-row="f-cond"]'), /plan approval/);
    assert.match(await page.textContent('[data-session-row="f-ask"]'), /asked in text/);
    assert.match(await page.textContent('[data-session-row="f-wake"]'), /on a worker/);
    assert.match(await page.textContent('[data-session-row="f-job"]'), /on a job/);
    assert.match(await page.textContent('[data-session-row="f-unread"]'), /turn ended · unread/);
    assert.match(await page.textContent('[data-session-row="f-archived"]'), /archived/);
    assert.match(await page.textContent('[data-session-row="f-gone"]'), /not found/);
    assert.match(await page.textContent('[data-session-row="f-exited"]'), /exited/);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.screenshot({ path: path.join(shots, '01-card-light.png'), fullPage: true });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    await page.screenshot({ path: path.join(shots, '02-card-dark.png'), fullPage: true });
    await page.emulateMedia({ colorScheme: 'light' });

    await page.click('[data-session-row="f-run"]');
    assert.deepEqual(await page.evaluate(() => window.__opened), ['f-run']);
    await page.click('[data-session-row="f-gone"]');
    await page.waitForSelector('[data-refusal]');
    assert.match(await page.textContent('[data-refusal]'), /SESSION_UNKNOWN/);
    assert.equal(await page.locator('[data-refusal]').count(), 1);
    await page.screenshot({ path: path.join(shots, '03-refusal.png'), fullPage: true });

    await page.click('[data-attach]');
    await page.waitForSelector('[data-pick]');
    const picked = await page.$$eval('[data-pick]', (n) => n.map((x) => x.getAttribute('data-pick')).sort());
    assert.deepEqual(picked, ['f-ask', 'f-cond', 'f-evil', 'f-job', 'f-long', 'f-longspare', 'f-read', 'f-run', 'f-spare', 'f-unread', 'f-wake'].sort(), 'the picker is exactly the live top-pane set (no worker, no ended session)');
    assert.equal(await page.locator('[data-pick="f-spare"]:not([disabled])').count(), 1);
    assert.equal(await page.locator('[data-pick="f-run"][disabled]').count(), 1);
    await noOverflow(page, 'wide with picker');
    await page.screenshot({ path: path.join(shots, '04-picker.png'), fullPage: true });
    await page.click('[data-close-picker]');

    await newStates(page, 900, card, long);

    // Keyboard only: Tab to a session row; a poll rebuilds the rows and focus stays on it.
    await page.click('[data-filter]');
    let tabs = 0;
    while (!await page.evaluate(() => document.activeElement?.hasAttribute('data-session-row'))) {
      assert.ok((tabs += 1) < 80, 'Tab reaches a session row');
      await page.keyboard.press('Tab');
    }
    const focused = await page.evaluate(() => document.activeElement.getAttribute('data-session-row'));
    const before = await page.evaluate(() => { window.__row = document.activeElement; return true; });
    assert.ok(before);
    await page.waitForTimeout(POLL_MS + 500);
    assert.equal(await page.evaluate(() => document.activeElement !== window.__row), true, 'the row node was rebuilt by the poll');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-session-row')), focused, 'focus is still on the same session row');

    // Two todos in a row from the keyboard: focus stays in the add input.
    const add = `[data-card="${card.id}"] [data-add-todo] [name=text]`;
    await page.click(add);
    await page.keyboard.type('Keyboard todo one');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.todo:has-text("Keyboard todo one")');
    await page.keyboard.type('Keyboard todo two');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.todo:has-text("Keyboard todo two")');
  }, { viewport: { width: 900, height: 1100 } });

  // Narrow: long unbroken text must wrap, never widen the page.
  await withPage(async (page) => {
    watch(page);
    await page.addInitScript(stub);
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    await noOverflow(page, 'narrow');
    await page.screenshot({ path: path.join(shots, '06-narrow.png'), fullPage: true });
    await page.click('[data-attach]');
    await page.waitForSelector('[data-pick]');
    await noOverflow(page, 'narrow with picker');
    await page.screenshot({ path: path.join(shots, '07-narrow-picker.png'), fullPage: true });
    await page.click('[data-close-picker]');

    // The strip is capped (35dvh) and scrolls; a poll keeps its scroll position and a focused row inside it.
    const strip = `[data-card="${card.id}"] .strip`;
    assert.ok(await page.$eval(strip, (n) => n.scrollHeight > n.clientHeight), 'the main card’s strip overflows its cap at 380×900');
    await page.$eval(strip, (n) => { n.scrollTop = n.scrollHeight; });
    await page.focus(`${strip} [data-session-row="f-exited"]`);
    const top = await page.$eval(strip, (n) => { window.__row = document.activeElement; return n.scrollTop; });
    assert.ok(top > 0);
    await page.waitForTimeout(POLL_MS + 500);
    assert.equal(await page.evaluate(() => document.activeElement !== window.__row), true, 'the rows were rebuilt by the poll');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-session-row')), 'f-exited', 'focus stayed on the scrolled-to row');
    assert.equal(await page.$eval(strip, (n) => n.scrollTop), top, 'the strip kept its scroll position');

    // Misaligned: focus the top row, then scroll the strip away from it. A poll must not scroll it back.
    await page.$eval(strip, (n) => { n.scrollTop = 0; });
    await page.focus(`${strip} [data-session-row="f-cond"]`);
    await page.$eval(strip, (n) => { n.scrollTop = n.scrollHeight; });
    const away = await page.$eval(strip, (n) => { window.__row = document.activeElement; return n.scrollTop; });
    assert.ok(away > 0);
    await page.waitForTimeout(POLL_MS + 500);
    assert.equal(await page.evaluate(() => document.activeElement !== window.__row), true, 'the rows were rebuilt by the poll');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-session-row')), 'f-cond', 'focus stayed on the top row');
    assert.equal(await page.$eval(strip, (n) => n.scrollTop), away, 'the poll did not scroll the focused row back into view');

    await newStates(page, 380, card, long);
  }, { viewport: { width: 380, height: 900 } });

  // 320: the clear buttons still fit beside the text and the search icon.
  await withPage(async (page) => {
    watch(page);
    await page.addInitScript(stub);
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    await page.fill('[data-filter]', 'billing');
    await clearFits(page, '[data-page-head] .search', '320 header filter');
    await page.click('[data-clear-search]');
    await page.click(`[data-card="${card.id}"] [data-attach]`);
    await page.waitForSelector('[data-pick]');
    await page.fill('[data-picker-filter]', 'billing');
    await clearFits(page, '[data-picker] .search', '320 picker filter');
    await noOverflow(page, '320 picker filtered');
    await shootBoth(page, '320-picker-filtered');
  }, { viewport: { width: 320, height: 900 } });

  // Empty: a fresh server with no cards.
  const empty = await bootPlugin(fake.url);
  extra.push(empty);
  // cc unreachable: attachments exist, cc is gone.
  const down = await bootCcDown();
  extra.push(down);
  for (const width of [900, 380]) {
    await withPage(async (page) => {
      watch(page);
      await page.addInitScript(stub);
      await page.goto(empty.url);
      await page.waitForSelector('[data-empty]');
      assert.equal(await page.locator('[data-new-empty]').count(), 1);
      await noOverflow(page, `${width} empty`);
      await shootBoth(page, `${width}-empty`);
      await page.goto(down.url);
      await page.waitForFunction(() => /^cc unreachable: /.test(document.querySelector('[data-banner]')?.textContent ?? ''));
      assert.doesNotMatch(await page.textContent('[data-banner]'), /cc unreachable: cc unreachable/, 'the prefix shows once');
      assert.equal(await page.getAttribute('[data-banner]', 'data-tone'), 'warning');
      assert.equal(await page.locator('[data-attach]:not([disabled])').count(), 0, 'Attach is disabled while cc is down');
      assert.ok(await page.locator('[data-plain-sessions]').count() > 0);
      await noOverflow(page, `${width} cc down`);
      await shootBoth(page, `${width}-cc-down`);
    }, { viewport: { width, height: 900 } });
  }

  // Standalone: no bridge stub, rows are display-only.
  await withPage(async (page) => {
    watch(page);
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    assert.equal(await page.locator('button[data-session-row]').count(), 0);
    assert.equal(await page.locator('div[data-session-row]').count(), 12);
    await page.screenshot({ path: path.join(shots, '05-standalone.png'), fullPage: true });
  }, { viewport: { width: 900, height: 1100 } });

  // A change made on the page renders at once even though focus stays in the submitted form; a double click makes one card.
  await withPage(async (page) => {
    watch(page);
    const count = async () => (await (await fetch(`${srv.url}/api/view`)).json()).cards.length;
    const before = await count();
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    await page.click('[data-new]');
    await page.fill('[data-new-card] [name=title]', 'Created from the UI');
    await page.dblclick('[data-new-card] button[type=submit]');
    await page.waitForSelector('h2:has-text("Created from the UI")', { timeout: 2000 });
    assert.equal(await page.locator('[data-new-card]').count(), 0, 'the form closed');
    assert.equal(await count(), before + 1, 'one card was created');
    const added = page.locator('[data-card]', { has: page.locator('h2:has-text("Created from the UI")' ) });
    await added.locator('[data-add-todo] [name=text]').fill('First todo');
    await added.locator('[data-add-todo] [name=text]').press('Enter');
    await page.waitForSelector('.todo:has-text("First todo")', { timeout: 2000 });
    await page.screenshot({ path: path.join(shots, '08-created-from-ui.png'), fullPage: true });
  }, { viewport: { width: 900, height: 1100 } });

  assert.deepEqual(errors, [], `unexpected page errors:\n${errors.join('\n')}`);
  console.log('harness: golden path passed');
} finally {
  await Promise.all(extra.map((x) => x.close()));
  await srv.close();
  await fake.close();
}
