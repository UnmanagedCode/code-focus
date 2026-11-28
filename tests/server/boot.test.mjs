import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startFakeCc } from '../helpers/fakeCc.mjs';

const server = path.resolve(import.meta.dirname, '../../server.js');

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

async function spawnServer(env) {
  const port = await freePort();
  const child = spawn(process.execPath, [server], { env: { PATH: process.env.PATH, PORT: String(port), ...env }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && child.exitCode == null) {
    try { if ((await fetch(`${url}/api/health`)).ok) return { child, url }; } catch { await new Promise((r) => setTimeout(r, 25)); }
  }
  child.kill('SIGTERM');
  throw new Error('server did not come up');
}
const stop = (child) => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });

test('server.js exits non-zero naming CONDUCTOR_PLUGIN_DATA_DIR when it is unset', () => {
  const r = spawnSync(process.execPath, [server], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /CONDUCTOR_PLUGIN_DATA_DIR/);
});

test('a card created through a booted server is still there after the server is killed and respawned', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'focus-boot-'));
  const fake = await startFakeCc();
  t.after(async () => { await fake.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const env = { CONDUCTOR_PLUGIN_DATA_DIR: path.join(dir, 'data'), CONDUCTOR_URL: fake.url };

  const first = await spawnServer(env);
  const res = await fetch(`${first.url}/api/cards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'survives' }) });
  assert.equal(res.status, 201);
  await stop(first.child);

  const second = await spawnServer(env);
  t.after(() => stop(second.child));
  const view = await (await fetch(`${second.url}/api/view`)).json();
  assert.deepEqual(view.cards.map((c) => c.title), ['survives']);
  assert.equal(view.cc.ok, true);
});

test('with CONDUCTOR_URL unset the server still serves, reporting cc unavailable', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'focus-boot-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const s = await spawnServer({ CONDUCTOR_PLUGIN_DATA_DIR: dir });
  t.after(() => stop(s.child));
  assert.equal((await (await fetch(`${s.url}/api/view`)).json()).cc.ok, false);
});
