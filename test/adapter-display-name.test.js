import assert from 'node:assert/strict';
import test from 'node:test';
import { createOctopusAdapter, groupMemberEntries } from '../lib/adapter.js';
import { createStore } from '../lib/store.js';

test('channel model display names change labels but preserve routed model identity', () => {
  const [member] = groupMemberEntries({ items: [{
    id: 7, available: true, model_name: 'vendor/actual', display_name: 'Friendly Model',
    channel_name: 'north', key_name: 'primary', channel_id: 4,
  }] });
  assert.equal(member.id, 'vendor/actual');
  assert.equal(member.legacyId, 'vendor/actual@north');
  assert.equal(member.name, 'Friendly Model');
  assert.equal(member.item.model_name, 'vendor/actual');
});

test('duplicate actual model labels use display names while keeping legacy ids', () => {
  const members = groupMemberEntries({ items: [
    { id: 1, available: true, model_name: 'actual', display_name: 'Friendly', channel_name: 'one', key_name: 'key', channel_id: 1 },
    { id: 2, available: true, model_name: 'actual', display_name: 'Friendly', channel_name: 'two', key_name: 'key', channel_id: 2 },
  ] });
  assert.deepEqual(members.map(x => x.id), ['actual@one', 'actual@two']);
  assert.deepEqual(members.map(x => x.legacyId), ['actual@one', 'actual@two']);
  assert.deepEqual(members.map(x => x.name), ['Friendly · one', 'Friendly · two']);
});

test('different models with the same display label on one channel remain distinguishable', () => {
  const members = groupMemberEntries({ items: [
    { id: 10, available: true, model_name: 'actual-a', display_name: 'Friendly', channel_name: 'same', key_name: 'key' },
    { id: 11, available: true, model_name: 'actual-b', display_name: 'Friendly', channel_name: 'same', key_name: 'key' },
  ] });
  assert.equal(new Set(members.map(member => member.name)).size, 2);
  assert.deepEqual(members.map(member => member.id), ['actual-a', 'actual-b']);
});

test('group provider names use the Chinese gateway brand', () => {
  const store = createStore(':memory:');
  try {
    const channel = store.channelCreate({
      name: 'display-name-fixture',
      base_url: 'https://relay.invalid',
      keys: [{ name: 'key', key: 'fixture', enabled: true }],
      models: ['actual'],
      grants: [{ model_name: 'actual', key_name: 'key', protocols: 4 }],
    });
    const grant = store.channelGrantCandidates().find(item => item.channel_id === channel.id);
    const group = store.groupCreate({ name: 'fixture group', mode: 'manual', items: [{ channel_grant_id: grant.id }] });
    const adapter = createOctopusAdapter({ store, runtime: {} });

    assert.equal(adapter.providerInfo(`octopus-g${group.id}`).name, '章鱼网关·fixture group');
  } finally {
    store.close();
  }
});
