import assert from 'node:assert/strict';
import test from 'node:test';
import { providerIdsInDisplayOrder } from '../lib/index.js';

test('registers groups in case-insensitive alphabetical order, then Han names', () => {
  const groups = Object.freeze([
    { id: 3, name: 'DeepSeek' },
    { id: 2, name: 'ShiHui' },
    { id: 4, name: 'TokenShop' },
    { id: 5, name: 'deepseek' },
    { id: 7, name: '中转' },
    { id: 6, name: '星驰' },
  ]);
  assert.deepEqual(providerIdsInDisplayOrder(groups), [
    'octo-g3', 'octo-g5', 'octo-g2', 'octo-g4', 'octo-g6', 'octo-g7',
  ]);
});
