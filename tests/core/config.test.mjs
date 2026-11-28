import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, DEFAULT_PORT } from '../../src/config.js';

test('a missing data dir throws an error naming CONDUCTOR_PLUGIN_DATA_DIR', () => {
  assert.throws(() => resolveConfig({}), /CONDUCTOR_PLUGIN_DATA_DIR is not set/);
});

test('PORT is respected, else DEFAULT_PORT', () => {
  assert.equal(resolveConfig({ CONDUCTOR_PLUGIN_DATA_DIR: '/d', PORT: '4123' }).port, 4123);
  assert.equal(resolveConfig({ CONDUCTOR_PLUGIN_DATA_DIR: '/d' }).port, DEFAULT_PORT);
});

test('PROJECTS_ROOT is never read: an env holding only it still fails on the data dir', () => {
  assert.throws(() => resolveConfig({ PROJECTS_ROOT: '/somewhere' }), /CONDUCTOR_PLUGIN_DATA_DIR/);
});

test('an unset CONDUCTOR_URL resolves to the empty string (cc unavailable, not a crash)', () => {
  assert.equal(resolveConfig({ CONDUCTOR_PLUGIN_DATA_DIR: '/d' }).conductorUrl, '');
});
