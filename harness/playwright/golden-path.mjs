// Golden-path visual check against a fake cc. Screenshots land in harness/playwright/screenshots/ (gitignored).
// Never touches the real data dir, the real projects root or a live cc: all state is sandboxed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVIL } from '../../tests/helpers/fixtures.mjs';
import { browser, startSeededCc, bootPlugin, seedCards, bridgeStub as stub } from './seed.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const { withPage } = browser;

const fake = await startSeededCc();
const srv = await bootPlugin(fake.url, { silent: false });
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
try {
  const { card } = await seedCards(srv.url);
  fake.settle();

  await withPage(async (page) => {
    watch(page);
    await page.addInitScript(stub);
    await page.goto(srv.url);
    await page.waitForSelector('[data-card] [data-group]');
    const heads = await page.$$eval(`[data-card="${card.id}"] > [data-sessions] > section > h3`, (n) => n.map((x) => x.textContent));
    assert.deepEqual(heads, ['Waiting on you (2)', 'Running (4)', 'Finished (2)', 'Inactive (3)']);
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
  }, { viewport: { width: 380, height: 900 } });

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
    await page.waitForSelector('h2:text("Created from the UI")', { timeout: 2000 });
    assert.equal(await page.locator('[data-new-card]').count(), 0, 'the form closed');
    assert.equal(await count(), before + 1, 'one card was created');
    const added = page.locator('[data-card]', { has: page.locator('h2:text("Created from the UI")' ) });
    await added.locator('[data-add-todo] [name=text]').fill('First todo');
    await added.locator('[data-add-todo] [name=text]').press('Enter');
    await page.waitForSelector('.todo:has-text("First todo")', { timeout: 2000 });
    await page.screenshot({ path: path.join(shots, '08-created-from-ui.png'), fullPage: true });
  }, { viewport: { width: 900, height: 1100 } });

  assert.deepEqual(errors, [], `unexpected page errors:\n${errors.join('\n')}`);
  console.log('harness: golden path passed');
} finally {
  await srv.close();
  await fake.close();
}
