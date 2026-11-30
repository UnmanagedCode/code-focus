// Size sweep: every page state at every width, light and dark, for before/after review. No assertions on
// the UI: states are reached through the stable data-* hooks only, so the same script runs on any version.
// Output: ${SHOTS_DIR ?? harness/playwright/screenshots/sweep}/<state>/<width>-<theme>.png plus index.md.
import fs from 'node:fs';
import path from 'node:path';
import { browser, repoRoot, startSeededCc, bootPlugin, seedCards, bridgeStub, bootCcDown } from './seed.mjs';

const out = path.resolve(repoRoot, process.env.SHOTS_DIR ?? 'harness/playwright/screenshots/sweep');
const WIDTHS = [320, 380, 600, 900, 1280];
const THEMES = ['light', 'dark'];
const EMBEDDED_WIDTH = '720px'; // the 1280-embedded variant's --cc-session-width

const fake = await startSeededCc();
const main = await bootPlugin(fake.url);
const empty = await bootPlugin(fake.url);
const down = await bootCcDown();
const files = [];

const ready = (page) => page.waitForSelector('[data-card] [data-group], [data-card] [data-plain-sessions]');
const settle = (page) => page.waitForTimeout(150);
const clickFirst = async (page, sel) => { await page.locator(sel).first().click(); };

// name → { server, bridge, drive(page) } ; drive returns false when the state does not exist in this UI.
const STATES = {
  cards: { srv: main, drive: async (p) => { await ready(p); } },
  refusal: { srv: main, drive: async (p) => { await ready(p); await p.click('[data-session-row="f-gone"]'); await p.waitForSelector('[data-refusal]'); } },
  picker: { srv: main, drive: async (p) => { await ready(p); await clickFirst(p, '[data-attach]'); await p.waitForSelector('[data-pick]'); } },
  'edit-card': { srv: main, drive: async (p) => { await ready(p); await clickFirst(p, '[data-edit]'); await p.waitForSelector('[data-edit-card]'); } },
  'confirm-delete': { srv: main, drive: async (p) => { await ready(p); await clickFirst(p, '[data-delete]'); await p.waitForSelector('[data-confirm-delete]'); } },
  'edit-todo': { srv: main, drive: async (p) => { await ready(p); await clickFirst(p, '[data-edit-todo-btn]'); await p.waitForSelector('[data-edit-todo]'); } },
  'new-card': { srv: main, drive: async (p) => { await ready(p); await p.click('[data-new]'); await p.waitForSelector('[data-new-card]'); } },
  standalone: { srv: main, bridge: false, drive: async (p) => { await ready(p); } },
  empty: { srv: empty, drive: async (p) => { await p.waitForFunction(() => /No focus cards yet/.test(document.body.textContent)); } },
  'cc-down': { srv: down, drive: async (p) => { await ready(p); await p.waitForFunction(() => /cc unreachable/.test(document.querySelector('[data-banner]')?.textContent ?? '')); } },
  // New-UI-only states: skipped when the hook does not exist.
  collapsed: { srv: main, drive: async (p) => { await ready(p); if (!await p.locator('[data-toggle]').count()) return false; for (const t of await p.locator('[data-toggle]').all()) await t.click(); } },
  filtered: { srv: main, drive: async (p) => { await ready(p); if (!await p.locator('[data-filter]').count()) return false; await p.fill('[data-filter]', 'billing'); } },
  // Presses the last card's grip and holds the mouse over the first card, so the drop indicator and the dimmed card show.
  dragging: {
    srv: main,
    drive: async (p) => {
      await ready(p);
      if (!await p.locator('[data-move]').count()) return false;
      for (const t of await p.locator('[data-toggle]').all()) await t.click();
      const grip = await p.locator('[data-card]').last().locator('[data-move]').boundingBox();
      const first = await p.locator('[data-card]').first().boundingBox();
      await p.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await p.mouse.down();
      await p.mouse.move(grip.x + grip.width / 2, first.y + 6, { steps: 10 });
      await p.waitForSelector('[data-drop]');
    },
  },
  'picker-filtered': { srv: main, drive: async (p) => { await ready(p); await clickFirst(p, '[data-attach]'); await p.waitForSelector('[data-pick]'); if (!await p.locator('[data-picker-filter]').count()) return false; await p.fill('[data-picker-filter]', 'billing'); } },
  'no-match': { srv: main, drive: async (p) => { await ready(p); if (!await p.locator('[data-filter]').count()) return false; await p.fill('[data-filter]', 'zzzz-no-such-card'); } },
};

async function shoot(ctx, state, variant, theme, embedded) {
  const def = STATES[state];
  const page = await ctx.newPage();
  try {
    if (def.bridge !== false) await page.addInitScript(bridgeStub);
    if (embedded) {
      // Embedded in cc, the bridge (the page's first, blocking head script) owns the theme and the column width.
      const js = `(() => { const r = document.documentElement; r.setAttribute('data-cc-theme', ${JSON.stringify(theme)}); r.classList.toggle('dark', ${theme === 'dark'}); r.style.setProperty('--cc-session-width', '${EMBEDDED_WIDTH}'); })();`;
      await page.route('**/pluginBridge.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: js }));
    }
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(def.srv.url);
    if (!embedded) await page.waitForFunction((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'dark');
    if (await def.drive(page) === false) return;
    await settle(page);
    const file = path.join(out, state, `${variant}-${theme}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, fullPage: true });
    files.push(path.relative(out, file));
  } finally {
    await page.close();
  }
}

const b = await browser.launchBrowser();
try {
  await seedCards(main.url);
  fake.settle();
  const variants = [...WIDTHS.map((w) => ({ name: String(w), width: w, embedded: false })), { name: '1280-embedded', width: 1280, embedded: true }];
  for (const v of variants) {
    const ctx = await b.newContext({ viewport: { width: v.width, height: 900 }, deviceScaleFactor: 1 });
    for (const theme of THEMES) for (const state of Object.keys(STATES)) await shoot(ctx, state, v.name, theme, v.embedded);
    await ctx.close();
  }
  files.sort();
  fs.writeFileSync(path.join(out, 'index.md'), `# Sweep screenshots\n\nState × width × theme, \`<state>/<width>-<theme>.png\`.\n\n${files.map((f) => `- [${f}](${f})`).join('\n')}\n`);
  console.log(`harness: sweep wrote ${files.length} screenshots to ${path.relative(repoRoot, out)}`);
} finally {
  await b.close();
  await Promise.all([main.close(), empty.close(), down.close(), fake.close()]);
}
