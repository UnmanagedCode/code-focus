import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'conductor.plugin.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

test('title triple: manifest name, navLabel, <title> and <h1> all read "Code Focus"', () => {
  assert.equal(manifest.name, 'Code Focus');
  assert.equal(manifest.frontend.navLabel, 'Code Focus');
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], 'Code Focus');
  assert.equal(html.match(/<h1>([^<]*)<\/h1>/)[1], 'Code Focus');
});

test('the plugin offers no MCP tools (manifest has no mcp key)', () => {
  assert.equal('mcp' in manifest, false);
});

test('the plugin has no runtime dependencies (go-live needs no npm install)', () => {
  assert.equal('dependencies' in pkg, false);
});
