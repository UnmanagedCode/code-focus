import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'conductor.plugin.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

test('manifest name and page title/header read "Code Focus"; the Apps-menu navLabel is the bare "Focus"', () => {
  assert.equal(manifest.name, 'Code Focus');
  assert.equal(manifest.frontend.navLabel, 'Focus');
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], 'Code Focus');
  // The h1 is built once by mount() in public/app.js, in the page header.
  assert.equal(app.match(/el\('h1', \{[^}]*\}, '([^']*)'\)/)[1], 'Code Focus');
});

test('the plugin offers no MCP tools (manifest has no mcp key)', () => {
  assert.equal('mcp' in manifest, false);
});

test('the plugin has no runtime dependencies (go-live needs no npm install)', () => {
  assert.equal('dependencies' in pkg, false);
});
