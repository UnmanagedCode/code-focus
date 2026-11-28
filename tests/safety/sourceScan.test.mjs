import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((x) => p.endsWith(x))) out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(root, p);
const read = (p) => fs.readFileSync(p, 'utf8');

test('public/ has no HTML-injection or dynamic-code sinks', () => {
  const files = walk(path.join(root, 'public'), ['.js', '.html']);
  assert.ok(files.length > 0);
  const re = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|srcdoc|\beval\s*\(|new Function|\.style\.|setAttribute\(\s*['"]on/;
  assert.deepEqual(files.filter((f) => re.test(read(f))).map(rel), []);
});

test('public/ scripts use no root-relative URL literals', () => {
  const files = walk(path.join(root, 'public'), ['.js']);
  const re = /fetch\(\s*['"`]\/|EventSource\(\s*['"`]\/|['"`]\/api/;
  assert.deepEqual(files.filter((f) => re.test(read(f))).map(rel), []);
});

test('index.html: the bridge is the blocking first head element, the theme sheet follows, no root-absolute URLs', () => {
  const html = read(path.join(root, 'public/index.html'));
  const head = html.match(/<head>([\s\S]*?)<\/head>/)[1];
  const first = head.match(/<(script|link|meta|title)\b[^>]*>/);
  assert.ok(first[0].startsWith('<script'), 'first head element is a script');
  assert.match(first[0], /src="\.\.\/\.\.\/pluginBridge\.js"/);
  assert.doesNotMatch(first[0], /\b(defer|async)\b/);
  const urls = [...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(urls.filter((u) => u.startsWith('/')), []);
  assert.deepEqual(urls.filter((u) => /pluginBridge\.js|pluginTheme\.css/.test(u)), ['../../pluginBridge.js', '../../pluginTheme.css']);
});

test('public/ keeps no state in localStorage', () => {
  const files = walk(path.join(root, 'public'), ['.js']);
  assert.deepEqual(files.filter((f) => /localStorage|sessionStorage/.test(read(f))).map(rel), []);
});

test('src/ and server.js never read PROJECTS_ROOT', () => {
  const files = [...walk(path.join(root, 'src'), ['.js']), path.join(root, 'server.js')];
  assert.ok(files.length > 1);
  assert.deepEqual(files.filter((f) => /PROJECTS_ROOT/.test(read(f))).map(rel), []);
});
