import assert from 'node:assert/strict';
import test from 'node:test';

let deleteLegacyXingchiLoginRecords;
try {
  ({ deleteLegacyXingchiLoginRecords } = await import('../lib/legacy-xingchi-credential-cleanup.js'));
} catch {}

test('cleanup deletes only valid Xingchi login credential keys without reading values', async () => {
  assert.equal(typeof deleteLegacyXingchiLoginRecords, 'function', 'cleanup helper must be exported');
  const keys = [
    'octopus/xingchi-login-43',
    'octopus/xingchi-login-42',
    'octopus/xingchi-login-0',
    'octopus/xingchi-login-01',
    'octopus/xingchi-login-unsafe',
    'octopus/xingchi-login-9007199254740992',
    'octopus/xingchi-login-42/extra',
    'other/xingchi-login-3',
  ];
  const deleted = [];
  let reads = 0;
  const result = await deleteLegacyXingchiLoginRecords({
    async listRecords() { return keys.map(key => ({ key, kind: 'grant' })); },
    async deleteRecord(key) { deleted.push(key); },
    async readRecord() { reads++; throw new Error('credential values must not be read'); },
  });
  assert.deepEqual(deleted, ['octopus/xingchi-login-43', 'octopus/xingchi-login-42']);
  assert.equal(reads, 0);
  assert.deepEqual(result, { deleted: 2, failed: 0 });
});

test('cleanup reports missing or unavailable credential enumeration without throwing', async () => {
  assert.equal(typeof deleteLegacyXingchiLoginRecords, 'function', 'cleanup helper must be exported');
  assert.deepEqual(await deleteLegacyXingchiLoginRecords(undefined), { deleted: 0, failed: 1 });
  assert.deepEqual(await deleteLegacyXingchiLoginRecords({ async listRecords() { throw new Error('private backend detail'); } }), { deleted: 0, failed: 1 });
});

test('cleanup continues after one record deletion fails and reports counts only', async () => {
  assert.equal(typeof deleteLegacyXingchiLoginRecords, 'function', 'cleanup helper must be exported');
  const attempted = [];
  const result = await deleteLegacyXingchiLoginRecords({
    async listRecords() { return ['octopus/xingchi-login-7', 'octopus/xingchi-login-8'].map(key => ({ key, kind: 'grant' })); },
    async deleteRecord(key) { attempted.push(key); if (key.endsWith('-7')) throw new Error('private deletion detail'); },
  });
  assert.deepEqual(attempted, ['octopus/xingchi-login-7', 'octopus/xingchi-login-8']);
  assert.deepEqual(result, { deleted: 1, failed: 1 });
});
