import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../../public/lib/api.js';

function fakeFetch(reply) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return reply(url, init); };
  fn.calls = calls;
  return fn;
}
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('getJson issues a GET to the relative path with no body and returns {ok,status,body}', async () => {
  const f = fakeFetch(() => jsonRes(200, { cards: [] }));
  const r = await createApi(f).getJson('api/view');
  assert.deepEqual(r, { ok: true, status: 200, body: { cards: [] } });
  assert.equal(f.calls[0].url, 'api/view');
  assert.equal(f.calls[0].init.method, 'GET');
  assert.equal(f.calls[0].init.body, undefined);
});

test('send posts, patches and deletes with a JSON content-type and the serialised body; DELETE defaults to {}', async () => {
  for (const [method, body, expectBody] of [['POST', { title: 'x' }, '{"title":"x"}'], ['PATCH', { done: true }, '{"done":true}'], ['DELETE', undefined, '{}']]) {
    const f = fakeFetch(() => jsonRes(200, { id: 'c' }));
    const r = await createApi(f).send(method, 'api/cards/c', body);
    assert.deepEqual(r, { ok: true, status: 200, body: { id: 'c' } }, method);
    const { url, init } = f.calls[0];
    assert.equal(url, 'api/cards/c');
    assert.equal(init.method, method);
    assert.equal(init.headers['Content-Type'], 'application/json', `${method} must declare JSON or the server answers 415`);
    assert.equal(init.body, expectBody);
  }
});

test('a non-2xx reply keeps its status and error body; a 204 has a null body; a network failure is {ok:false,status:0,body:null}', async () => {
  const bad = await createApi(fakeFetch(() => jsonRes(400, { error: 'no', code: 'INVALID_ARGUMENT' }))).send('POST', 'api/cards', {});
  assert.deepEqual(bad, { ok: false, status: 400, body: { error: 'no', code: 'INVALID_ARGUMENT' } });
  const empty = await createApi(fakeFetch(() => ({ ok: true, status: 204, json: async () => { throw new Error('empty'); } }))).send('DELETE', 'api/cards/c');
  assert.deepEqual(empty, { ok: true, status: 204, body: null });
  const down = await createApi(fakeFetch(() => { throw new Error('offline'); })).getJson('api/view');
  assert.deepEqual(down, { ok: false, status: 0, body: null });
});
