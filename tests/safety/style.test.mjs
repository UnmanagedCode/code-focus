import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ICONS } from '../../public/lib/dom.js';

// Guards public/style.css: tokens only, cc's fonts, no CSP-blocked loads. The gated half (RUN_CC_STYLE=1 with
// CC_PROJECTS_ROOT) compares the palette, derived tokens, component values and icons with cc's own source.
const root = path.resolve(import.meta.dirname, '../..');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const css = stripComments(fs.readFileSync(path.join(root, 'public/style.css'), 'utf8'));

/** The text inside the braces that open at `start` (an index of '{'). */
function blockAt(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return { body: text.slice(start + 1, i), end: i + 1 };
  }
  throw new Error('unbalanced braces');
}
const fallbackAt = css.indexOf('@layer fallback');
assert.ok(fallbackAt >= 0, 'style.css has an @layer fallback block');
const fallback = blockAt(css, css.indexOf('{', fallbackAt));
const outside = css.slice(0, fallbackAt) + css.slice(fallback.end);

/** `--name: value` declarations of the first rule whose selector is `selector`, as a Map. */
function tokens(text, selector) {
  const m = text.match(new RegExp(`(^|[}\\s])${selector.replace('.', '\\.')}\\s*\\{`));
  assert.ok(m, `no ${selector} rule`);
  const { body } = blockAt(text, m.index + m[0].length - 1);
  return new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((x) => [x[1], x[2].trim()]));
}
const declared = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));

/** Every rule as {selector, media, decls: Map<prop, value[]>}; `media` is the enclosing @media condition or null. */
function parseRules(text, media) {
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
    const decls = new Map();
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      const prop = d.slice(0, i).trim();
      decls.set(prop, [...(decls.get(prop) ?? []), d.slice(i + 1).trim()]);
    }
    return { selector: m[1].trim().replace(/\s+/g, ' '), media, decls };
  });
}
const rules = [];
let rest = outside;
for (let at = rest.indexOf('@media'); at >= 0; at = rest.indexOf('@media')) {
  const open = rest.indexOf('{', at);
  const { body, end } = blockAt(rest, open);
  rules.push(...parseRules(body, rest.slice(at + '@media'.length, open).trim()));
  rest = rest.slice(0, at) + rest.slice(end);
}
rules.push(...parseRules(rest, null));
/** Whether a rule for `selector` declares `prop: value`; with `media` (undefined: any), only inside that @media (null: outside every @media). */
const declares = (selector, prop, value, media) => rules.some((r) => r.selector === selector && (media === undefined || r.media === media) && (r.decls.get(prop) ?? []).includes(value));
const lastIndexOf = (selector, prop, media) => rules.findLastIndex((r) => r.selector === selector && r.media === media && r.decls.has(prop));

test('the fallback palette declares the same token names for light and dark (only --radius is light-only)', () => {
  const light = tokens(fallback.body, ':root');
  const dark = tokens(fallback.body, '.dark');
  assert.deepEqual([...light.keys()].filter((k) => k !== '--radius').sort(), [...dark.keys()].sort());
  assert.ok(light.has('--radius') && !dark.has('--radius'));
});

test('every var(--x) used in style.css is declared there or is cc’s --cc-session-width', () => {
  const used = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((v) => !declared.has(v) && v !== '--cc-session-width'), []);
});

test('no colour literal outside the fallback palette (shadows may use rgb(0 0 0 / …))', () => {
  const literal = /oklch\(|hsla?\(|#[0-9a-fA-F]{3,8}\b|rgba?\((?!0 0 0 \/)/g;
  assert.deepEqual([...outside.matchAll(literal)].map((m) => outside.slice(m.index, m.index + 30)), []);
});

test('the body uses cc’s Geist font stack through --font-sans', () => {
  assert.ok(declares('body', 'font-family', 'var(--font-sans)'));
  const sans = [...css.matchAll(/--font-sans\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(sans.length, 1);
  assert.match(sans[0], /^'Geist Variable'/);
});

test('the native search clear is hidden (search fields use their own clear button)', () => {
  const sel = "input[type='search']::-webkit-search-cancel-button";
  assert.ok(declares(sel, 'display', 'none'), 'display: none');
  assert.ok(declares(sel, 'appearance', 'none') && declares(sel, '-webkit-appearance', 'none'), 'appearance: none');
});

test('on a coarse pointer inputs stay 16px at every width: the coarse rule follows the md rule', () => {
  assert.ok(declares('.input', 'font-size', '1rem', '(pointer: coarse)'));
  assert.ok(lastIndexOf('.input', 'font-size', '(pointer: coarse)') > lastIndexOf('.input', 'font-size', '(min-width: 48rem)'), 'source order lets the coarse rule win at ≥48rem');
});

test('no url() and no @import: the CSP allows neither', () => {
  assert.doesNotMatch(css, /url\(/);
  assert.doesNotMatch(css, /@import/);
});

// ── Gated: compare with cc's source ──
const run = process.env.RUN_CC_STYLE === '1';
const ccRoot = () => path.join(process.env.CC_PROJECTS_ROOT, 'code-conductor');
const ccFile = (rel) => stripComments(fs.readFileSync(path.join(ccRoot(), rel), 'utf8'));

test('the fallback palette equals cc’s web/src/themeTokens.css, name for name and value for value', { skip: !run }, () => {
  const cc = ccFile('web/src/themeTokens.css');
  assert.deepEqual(tokens(fallback.body, ':root'), tokens(cc, ':root'));
  assert.deepEqual(tokens(fallback.body, '.dark'), tokens(cc, '.dark'));
});

test('--radius-* and --font-sans equal cc’s web/src/index.css @theme inline entries', { skip: !run }, () => {
  const cc = ccFile('web/src/index.css');
  const theme = blockAt(cc, cc.indexOf('{', cc.indexOf('@theme inline')));
  const want = new Map([...theme.body.matchAll(/(--(?:radius-\w+|font-sans))\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  assert.ok(want.size >= 5);
  const ours = tokens(outside, ':root');
  for (const [k, v] of want) assert.equal(ours.get(k), v, k);
});

// selector, property, value in style.css ↔ the cc file and class token it copies; a 6th element pins the
// @media condition (null: outside every @media), otherwise any context counts.
const UI = 'web/src/components/ui';
const STRIP = 'web/src/features/sidebar/Strip.tsx';
const ROWS = 'web/src/features/sidebar/rows.tsx';
const FILTER = 'web/src/features/sidebar/FilterBar.tsx';
const COPIED = [
  ['.btn', 'height', '2.25rem', `${UI}/button.tsx`, 'h-9'],
  ['.btn-sm', 'height', '2rem', `${UI}/button.tsx`, 'h-8'],
  ['.btn-icon-sm', 'width', '2rem', `${UI}/button.tsx`, 'size-8'],
  ['.btn', 'border-radius', 'var(--radius-md)', `${UI}/button.tsx`, 'rounded-md'],
  ['.btn:focus-visible', 'box-shadow', '0 0 0 3px var(--ring)', `${UI}/button.tsx`, 'focus-visible:ring-[3px]'],
  ['.btn:disabled', 'opacity', '0.5', `${UI}/button.tsx`, 'disabled:opacity-50'],
  ['.input', 'height', '2.25rem', `${UI}/input.tsx`, 'h-9'],
  ['.input:focus-visible', 'border-color', 'var(--ring)', `${UI}/input.tsx`, 'focus-visible:border-ring'],
  ['.input', 'font-size', '1rem', `${UI}/input.tsx`, 'text-base', null],
  ['.input', 'font-size', '0.875rem', `${UI}/input.tsx`, 'md:text-sm', '(min-width: 48rem)'],
  ['.input', 'font-size', '1rem', 'web/src/lib/textEntry.ts', "TOUCH_FIELD_TEXT = 'pointer-coarse:text-base'", '(pointer: coarse)'],
  ['.search-clear', 'width', '1.5rem', FILTER, 'size-6'],
  ['.search-clear', 'border-radius', 'var(--radius-md)', FILTER, 'rounded-md'],
  ['.search-clear', 'color', 'var(--muted-foreground)', FILTER, 'text-muted-foreground'],
  ['.search-clear:hover', 'color', 'var(--foreground)', FILTER, 'hover:text-foreground'],
  ['.search-clear:focus-visible', 'box-shadow', '0 0 0 2px var(--ring)', FILTER, 'focus-visible:ring-2 focus-visible:ring-ring'],
  ['.search-clear .icon', 'width', '0.875rem', FILTER, '<XIcon className="size-3.5" />'],
  ['.dark .input', 'background', 'color-mix(in oklab, var(--input) 30%, transparent)', `${UI}/input.tsx`, 'dark:bg-input/30'],
  ['.card', 'border-radius', 'var(--radius-xl)', `${UI}/card.tsx`, 'rounded-xl'],
  ['.card', 'box-shadow', 'var(--shadow-xs)', `${UI}/card.tsx`, 'shadow-xs'],
  ['.badge', 'border-radius', '9999px', `${UI}/badge.tsx`, 'rounded-full'],
  ['.badge', 'padding', '0.125rem 0.5rem', `${UI}/badge.tsx`, 'px-2 py-0.5 text-xs font-medium'],
  ['.badge', 'font-size', '0.75rem', `${UI}/badge.tsx`, 'px-2 py-0.5 text-xs font-medium'],
  ['.badge-warning', 'background', 'color-mix(in oklab, var(--warning) 15%, transparent)', `${UI}/badge.tsx`, 'bg-warning/15 text-warning'],
  ['.checkbox', 'border-radius', '4px', `${UI}/checkbox.tsx`, 'rounded-[4px]'],
  ['.group-head', 'font-size', '10px', STRIP, 'text-[10px] font-semibold tracking-wide uppercase'],
  ['.group-head', 'text-transform', 'uppercase', STRIP, 'text-[10px] font-semibold tracking-wide uppercase'],
  ['.row-main', 'height', '1.75rem', STRIP, 'h-7'],
  ['.row-main', 'height', '1.5rem', STRIP, 'md:h-6', '(min-width: 48rem)'],
  ['.row-main', 'font-size', '13px', STRIP, 'text-[13px]'],
  ['button.row-main:hover', 'background', 'var(--sidebar-accent)', STRIP, 'hover:bg-sidebar-accent'],
  ['.strip', 'border-radius', 'var(--radius-xl)', STRIP, 'rounded-xl'],
  ['.strip', 'max-height', '35dvh', STRIP, 'max-h-[35dvh]'],
  ['.strip', 'overflow-y', 'auto', STRIP, 'overflow-y-auto'],
  ['.strip', 'overscroll-behavior', 'contain', STRIP, 'overscroll-contain'],
  ['.strip[data-waiting]', 'border-color', 'color-mix(in oklab, var(--warning) 35%, transparent)', STRIP, 'border-warning/35 bg-warning/6'],
  ['.strip[data-waiting]', 'background', 'color-mix(in oklab, var(--warning) 6%, transparent)', STRIP, 'border-warning/35 bg-warning/6'],
  ['.tone-waiting', 'color', 'var(--warning)', STRIP, "waiting: 'text-warning'"],
  ['.tone-running', 'color', 'var(--success)', STRIP, "running: 'text-success'"],
  ['.tone-finished, .tone-inactive', 'color', 'var(--muted-foreground)', STRIP, "finished: 'text-muted-foreground'"],
  ['.dot', 'width', '0.5rem', ROWS, 'size-2'],
  ['.dot', 'background', 'color-mix(in oklab, var(--muted-foreground) 45%, transparent)', ROWS, 'bg-muted-foreground/45'],
  [".dot[data-fill='running']", 'background', 'var(--success)', ROWS, 'bg-success'],
  [".dot[data-fill='running']:not([data-ring='needs-you'])", 'animation', 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite', ROWS, 'animate-pulse'],
  [".dot[data-fill='waiting']", 'background', 'var(--info)', ROWS, 'bg-info'],
  [".dot[data-fill='exited']", 'box-shadow', 'inset 0 0 0 1px color-mix(in oklab, var(--destructive) 70%, transparent)', ROWS, 'ring-destructive/70'],
  [".dot[data-fill='offline']", 'box-shadow', 'inset 0 0 0 1px color-mix(in oklab, var(--muted-foreground) 50%, transparent)', ROWS, 'ring-muted-foreground/50'],
  ['.row-action', 'width', '1.5rem', ROWS, 'size-6'],
  ['.alert', 'padding', '0.75rem 1rem', `${UI}/alert.tsx`, 'px-4 py-3'],
  [".alert[data-tone='error']", 'border-color', 'color-mix(in oklab, var(--destructive) 30%, transparent)', `${UI}/alert.tsx`, 'border-destructive/30 bg-destructive/5'],
  [".alert[data-tone='error']", 'background', 'color-mix(in oklab, var(--destructive) 5%, transparent)', `${UI}/alert.tsx`, 'border-destructive/30 bg-destructive/5'],
  ['.view-message', 'border', '1px dashed var(--border)', 'web/src/features/views/ViewShell.tsx', 'border-dashed'],
];

test('each component value copied from cc is still declared here and its cc class token still exists', { skip: !run }, () => {
  const missingHere = COPIED.filter(([sel, prop, value, , , media]) => !declares(sel, prop, value, media)).map((r) => [...r.slice(0, 3), r[5] ?? ''].join(' ').trim());
  const missingInCc = COPIED.filter(([, , , file, token]) => !fs.readFileSync(path.join(ccRoot(), file), 'utf8').includes(token)).map((r) => `${r[3]}: ${r[4]}`);
  assert.deepEqual({ missingHere, missingInCc }, { missingHere: [], missingInCc: [] });
});

test('ICONS equals each lucide-react icon’s __iconData.node in cc’s node_modules (without keys)', { skip: !run }, async () => {
  const dir = path.join(ccRoot(), 'node_modules/lucide-react/dist/esm/icons');
  for (const [name, shapes] of Object.entries(ICONS)) {
    let file = path.join(dir, `${name}.mjs`);
    const alias = fs.readFileSync(file, 'utf8').match(/export \{ default \} from '\.\/([\w-]+\.mjs)'/);
    if (alias) file = path.join(dir, alias[1]);
    const { __iconData } = await import(pathToFileURL(file).href);
    const theirs = __iconData.node.map(([tag, { key, ...attrs }]) => [tag, attrs]);
    assert.deepEqual(shapes, theirs, name);
  }
});
