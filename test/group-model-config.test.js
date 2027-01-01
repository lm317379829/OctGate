import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../lib/store.js';

function fixture() {
  const store = createStore(':memory:');
  const channel = store.channelCreate({
    name: 'group-model channel', base_url: 'https://group-model.invalid',
    keys: [{ name: 'key', key: 'secret' }], models: ['actual/model'],
    grants: [{ model_name: 'actual/model', key_name: 'key', protocols: 2 }],
  });
  const grant = store.channelGrantCandidates()[0];
  const group = store.groupCreate({ name: 'group-model', mode: 'failover', items: [{ channel_grant_id: grant.id }] });
  return { store, channel, group };
}

test('group model configs roundtrip by actual model name and cascade with group deletion', () => {
  const { store, channel, group } = fixture();
  const restored = createStore(':memory:');
  try {
    const row = {
      model_name: 'actual/model', display_name: 'Friendly',
      capability_overrides: { maxOutputTokens: 2048, reasoningEfforts: ['low', 'high'] },
      parameters: { temperature: 0.7, top_k: 20 },
    };
    assert.deepEqual(store.groupModelConfigsSync(group.id, [row]), [row]);
    const changed = { ...row, display_name: 'Public', parameters: { temperature: 0.2 } };
    store.groupModelConfigsSync(group.id, [changed]);
    assert.deepEqual(store.groupModelConfigGet(group.id, 'actual/model'), changed);
    const dump = store.exportAll();
    assert.deepEqual(dump.group_model_configs, [{ ...changed, group_id: group.id }]);
    restored.importIncremental(dump);
    assert.deepEqual(restored.groupModelConfigsGet(group.id), [changed]);
    assert.equal(restored.groupGet(group.id).model_configs[0].display_name, 'Public');
    restored.groupDelete(group.id);
    assert.deepEqual(restored.groupModelConfigsGet(group.id), []);
    assert.equal(channel.id, 1);
  } finally {
    store.close();
    restored.close();
  }
});

test('group config sync rejects unknown models and invalid capability/parameter values', () => {
  const { store, group } = fixture();
  try {
    assert.throws(() => store.groupModelConfigsSync(group.id, [{ model_name: 'other', display_name: '', capability_overrides: {}, parameters: {} }]), /member model/);
    assert.throws(() => store.groupModelConfigsSync(group.id, [{ model_name: 'actual/model', display_name: '', capability_overrides: { maxOutputTokens: -1 }, parameters: {} }]), /maxOutputTokens/);
    assert.throws(() => store.groupModelConfigsSync(group.id, [{ model_name: 'actual/model', display_name: '', capability_overrides: {}, parameters: { temperature: 3 } }]), /temperature/);
  } finally {
    store.close();
  }
});

test('old dumps without group_model_configs preserve existing scoped overrides', () => {
  const { store, group } = fixture();
  const restored = createStore(':memory:');
  try {
    const dump = store.exportAll();
    restored.importIncremental(dump);
    restored.groupModelConfigsSync(group.id, [{ model_name: 'actual/model', display_name: 'Keep', capability_overrides: {}, parameters: { seed: 7 } }]);
    delete dump.group_model_configs;
    restored.importIncremental(dump);
    assert.equal(restored.groupModelConfigGet(group.id, 'actual/model').display_name, 'Keep');
  } finally {
    store.close();
    restored.close();
  }
});

test('creating a group saves members and model settings together', () => {
  const { store, group } = fixture();
  try {
    const config = { model_name: 'actual/model', display_name: 'New label', capability_overrides: {}, parameters: { seed: 8 } };
    const created = store.groupCreate({ name: 'new group', items: [{ channel_grant_id: group.items[0].channel_grant_id }], model_configs: [config] });
    assert.deepEqual(created.model_configs, [config]);
    assert.equal(created.items[0].display_name, 'New label');
    assert.equal(created.items[0].model_name, 'actual/model');
    assert.throws(() => store.groupCreate({ name: 'broken group', model_configs: [config] }), /non-member model/);
    assert.equal(store.groupList().some((row) => row.name === 'broken group'), false);
  } finally { store.close(); }
});

test('invalid model settings roll back group changes and keep previous config', () => {
  const { store, group } = fixture();
  try {
    const config = { model_name: 'actual/model', display_name: 'Keep', capability_overrides: {}, parameters: { seed: 7 } };
    store.groupModelConfigsSync(group.id, [config]);
    assert.throws(() => store.groupUpdate(group.id, {
      name: 'failed rename', items: [], model_configs: [config],
    }), /non-member model/);
    assert.equal(store.groupGet(group.id).name, group.name);
    assert.equal(store.groupGet(group.id).items.length, 1);
    assert.deepEqual(store.groupModelConfigsGet(group.id), [config]);
  } finally { store.close(); }
});

test('removing a model from a group removes its orphaned configuration', () => {
  const { store, group } = fixture();
  try {
    const config = { model_name: 'actual/model', display_name: 'Public', capability_overrides: {}, parameters: { seed: 4 } };
    store.groupModelConfigsSync(group.id, [config]);
    store.groupUpdate(group.id, { items: [] });
    assert.deepEqual(store.groupModelConfigsGet(group.id), []);
    const restored = createStore(':memory:');
    try { assert.doesNotThrow(() => restored.importIncremental(store.exportAll())); }
    finally { restored.close(); }
  } finally { store.close(); }
});

test('updating away a channel model prunes configurations without another member', () => {
  const { store, channel, group } = fixture();
  try {
    const config = { model_name: 'actual/model', display_name: 'Public', capability_overrides: {}, parameters: { seed: 6 } };
    store.groupModelConfigsSync(group.id, [config]);
    const detail = store.channelDetailGet(channel.id);
    store.channelUpdate({ ...detail, models: [], grants: [], model_protocols: [], model_display_names: [] });
    assert.deepEqual(store.groupModelConfigsGet(group.id), []);
  } finally { store.close(); }
});

test('deleting a channel prunes its groups model configs', () => {
  const { store, channel, group } = fixture();
  try {
    const config = { model_name: 'actual/model', display_name: 'Public', capability_overrides: {}, parameters: { seed: 5 } };
    store.groupModelConfigsSync(group.id, [config]);
    store.channelDelete(channel.id);
    assert.deepEqual(store.groupModelConfigsGet(group.id), []);
  } finally { store.close(); }
});
