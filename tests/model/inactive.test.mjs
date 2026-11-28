import test from 'node:test';
import assert from 'node:assert/strict';
import { createInactiveResolver, LOCATE_TTL_MS } from '../../src/inactive.js';

function setup(results) {
  let t = 0;
  const calls = [];
  const cc = { locate: async (sid) => { calls.push(sid); const r = results[sid]; if (r instanceof Error) throw r; return r; } };
  const resolver = createInactiveResolver({ cc, now: () => t, log: () => {} });
  return { resolver, calls, advance: (ms) => { t += ms; } };
}

test('locate maps archived:true → archived, archived:false → ended, null → not found', async () => {
  const { resolver } = setup({ a: { archived: true }, e: { archived: false }, n: null });
  assert.deepEqual([await resolver.reason('a'), await resolver.reason('e'), await resolver.reason('n')], ['archived', 'ended', 'not found']);
});

test('a result is cached for LOCATE_TTL_MS and refetched after it (fake clock)', async () => {
  const { resolver, calls, advance } = setup({ a: { archived: true } });
  await resolver.reason('a');
  advance(LOCATE_TTL_MS - 1);
  await resolver.reason('a');
  assert.equal(calls.length, 1);
  advance(1);
  await resolver.reason('a');
  assert.equal(calls.length, 2);
});

test('a locate error reads unknown and is not cached', async () => {
  const { resolver, calls } = setup({ a: new Error('boom') });
  assert.equal(await resolver.reason('a'), 'unknown');
  assert.equal(await resolver.reason('a'), 'unknown');
  assert.equal(calls.length, 2);
});

test('forget drops the cached reason so the next call asks again', async () => {
  const { resolver, calls } = setup({ a: { archived: false } });
  await resolver.reason('a');
  resolver.forget('a');
  await resolver.reason('a');
  assert.equal(calls.length, 2);
});
