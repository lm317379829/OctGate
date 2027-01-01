import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeRelayConfig } from '../lib/constants.js';
import { parseRetryStatuses } from '../lib/retry-statuses.js';

test('retry status parser sorts, expands and deduplicates allowed statuses', () => {
  assert.deepEqual(parseRetryStatuses('408, 429, 500, 502-504, 503'), [408, 429, 500, 502, 503, 504]);
  assert.deepEqual(parseRetryStatuses(''), []);
  assert.deepEqual(parseRetryStatuses('   '), []);
});

test('retry status parser rejects unsafe input', () => {
  for (const input of ['399', '600', '504-502', '*', '401', '403', '500-600', '']) {
    if (input === '') continue;
    assert.throws(() => parseRetryStatuses(input), /retry status|invalid/);
  }
});

test('relay normalization accepts blank and array retry status values', () => {
  assert.deepEqual(normalizeRelayConfig({ custom_retry_statuses: '' }).custom_retry_statuses, []);
  assert.deepEqual(normalizeRelayConfig({ custom_retry_statuses: [500, 502, 502] }).custom_retry_statuses, [500, 502]);
});
