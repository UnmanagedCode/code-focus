import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCcClient } from '../../src/ccClient.js';
import { startFakeCc } from '../helpers/fakeCc.mjs';

test('an empty or non-http CONDUCTOR_URL is unavailable and every call throws CC_UNAVAILABLE', async () => {
  for (const baseUrl of ['', 'not a url', 'ftp://x']) {
    const cc = createCcClient({ baseUrl });
    assert.equal(cc.available, false);
    await assert.rejects(cc.instances(), { code: 'CC_UNAVAILABLE' });
    await assert.rejects(cc.locate('s'), { code: 'CC_UNAVAILABLE' });
  }
});

test('concurrent instances() callers share one request', async (t) => {
  const fake = await startFakeCc({ instances: [{ id: 'a' }] });
  fake.delayMs = 30;
  t.after(() => fake.close());
  const cc = createCcClient({ baseUrl: fake.url });
  const [a, b, c] = await Promise.all([cc.instances(), cc.instances(), cc.instances()]);
  assert.deepEqual([a, b, c], [[{ id: 'a' }], [{ id: 'a' }], [{ id: 'a' }]]);
  assert.equal(fake.count('/api/instances'), 1);
  await cc.instances();
  assert.equal(fake.count('/api/instances'), 2, 'a later call fetches afresh');
});

test('a non-array body, a non-200 and an oversize body all throw CC_UNAVAILABLE', async (t) => {
  const fake = await startFakeCc({ instances: { not: 'an array' } });
  t.after(() => fake.close());
  assert.equal((await createCcClient({ baseUrl: fake.url }).instances().catch((e) => e)).code, 'CC_UNAVAILABLE');
  fake.instances = [];
  fake.instancesStatus = 500;
  assert.equal((await createCcClient({ baseUrl: fake.url }).instances().catch((e) => e)).code, 'CC_UNAVAILABLE');
  fake.instancesStatus = 200;
  fake.instances = [{ pad: 'x'.repeat(2000) }];
  await assert.rejects(createCcClient({ baseUrl: fake.url, maxBytes: 100 }).instances(), /exceeds/);
});

test('a black-holed cc is cut off by the timeout', async () => {
  const hole = http.createServer(() => {});
  await new Promise((r) => hole.listen(0, '127.0.0.1', r));
  try {
    const cc = createCcClient({ baseUrl: `http://127.0.0.1:${hole.address().port}`, timeoutMs: 50 });
    await assert.rejects(cc.instances(), { code: 'CC_UNAVAILABLE' });
  } finally {
    hole.closeAllConnections();
    await new Promise((r) => hole.close(r));
  }
});

test('locate: 200 gives {archived}, 404 gives null, another status throws', async (t) => {
  const fake = await startFakeCc({ locate: { a: { archived: true }, e: { archived: false }, boom: 500 } });
  t.after(() => fake.close());
  const cc = createCcClient({ baseUrl: fake.url });
  assert.deepEqual(await cc.locate('a'), { archived: true });
  assert.deepEqual(await cc.locate('e'), { archived: false });
  assert.equal(await cc.locate('missing'), null);
  await assert.rejects(cc.locate('boom'), { code: 'CC_UNAVAILABLE' });
});
