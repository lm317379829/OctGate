import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../lib/store.js';

function fixture() {
  const store = createStore(':memory:');
  const channel = store.channelCreate({
    name: 'backup protocol channel',
    base_url: 'https://backup.invalid',
    default_protocol: 'google-gemini',
    keys: [{ name: 'key', key: 'backup-secret' }],
    models: ['gemini-model', 'inherited-model'],
    model_protocols: [{ name: 'gemini-model', protocol_override: 'google-gemini' }],
    grants: [
      { model_name: 'gemini-model', key_name: 'key', protocols: 2 },
      { model_name: 'inherited-model', key_name: 'key', protocols: 4 },
    ],
  });
  return { store, channel };
}

test('protocol defaults and model overrides survive export/import round trip', () => {
  const { store, channel } = fixture();
  const restored = createStore(':memory:');
  try {
    const dump = store.exportAll();
    assert.equal(dump.channels[0].default_protocol, 'google-gemini');
    assert.equal(dump.channel_models.find((model) => model.name === 'gemini-model').protocol_override, 'google-gemini');
    restored.importIncremental(dump);

    const copy = restored.channelDetailGet(channel.id);
    assert.equal(copy.default_protocol, 'google-gemini');
    assert.deepEqual(copy.model_protocols, [
      { name: 'gemini-model', protocol_override: 'google-gemini' },
      { name: 'inherited-model', protocol_override: null },
    ]);
    assert.deepEqual(copy.grants.map((grant) => grant.protocols), [2, 4]);
  } finally {
    store.close();
    restored.close();
  }
});

test('older dumps without protocol fields import with Chat default and inherited models', () => {
  const { store } = fixture();
  const restored = createStore(':memory:');
  try {
    const dump = store.exportAll();
    for (const channel of dump.channels) delete channel.default_protocol;
    for (const model of dump.channel_models) delete model.protocol_override;
    restored.importIncremental(dump);

    const copy = restored.channelDetailGet(dump.channels[0].id);
    assert.equal(copy.default_protocol, 'openai-chat-completions');
    assert.deepEqual(copy.model_protocols, [
      { name: 'gemini-model', protocol_override: null },
      { name: 'inherited-model', protocol_override: null },
    ]);
  } finally {
    store.close();
    restored.close();
  }
});

test('legacy channel dump without default_protocol does not conflict with or reset an existing channel default', () => {
  const { store } = fixture();
  const restored = createStore(':memory:');
  try {
    restored.channelCreate({
      name: 'backup protocol channel',
      base_url: 'https://backup.invalid',
      default_protocol: 'anthropic-messages',
      keys: [{ name: 'key', key: 'backup-secret' }],
      models: ['gemini-model', 'inherited-model'],
      model_protocols: [{ name: 'gemini-model', protocol_override: 'google-gemini' }],
      grants: [
        { model_name: 'gemini-model', key_name: 'key', protocols: 2 },
        { model_name: 'inherited-model', key_name: 'key', protocols: 4 },
      ],
    });
    const dump = store.exportAll();
    delete dump.channels[0].default_protocol;

    assert.doesNotThrow(() => restored.importIncremental(dump));
    assert.equal(restored.channelDetailGet(1).default_protocol, 'anthropic-messages');
  } finally {
    store.close();
    restored.close();
  }
});

test('legacy model dump without protocol_override preserves an existing model override', () => {
  const { store } = fixture();
  const restored = createStore(':memory:');
  try {
    restored.channelCreate({
      name: 'backup protocol channel',
      base_url: 'https://backup.invalid',
      default_protocol: 'google-gemini',
      keys: [{ name: 'key', key: 'backup-secret' }],
      models: ['gemini-model', 'inherited-model'],
      model_protocols: [{ name: 'gemini-model', protocol_override: 'openai-responses' }],
      grants: [
        { model_name: 'gemini-model', key_name: 'key', protocols: 2 },
        { model_name: 'inherited-model', key_name: 'key', protocols: 4 },
      ],
    });
    const dump = store.exportAll();
    delete dump.channel_models.find((model) => model.name === 'gemini-model').protocol_override;

    restored.importIncremental(dump);
    assert.equal(restored.channelDetailGet(1).model_protocols.find((model) => model.name === 'gemini-model').protocol_override, 'openai-responses');
  } finally {
    store.close();
    restored.close();
  }
});

test('explicit null protocol_override in a dump clears an existing model override', () => {
  const { store } = fixture();
  const restored = createStore(':memory:');
  try {
    restored.channelCreate({
      name: 'backup protocol channel',
      base_url: 'https://backup.invalid',
      default_protocol: 'google-gemini',
      keys: [{ name: 'key', key: 'backup-secret' }],
      models: ['gemini-model', 'inherited-model'],
      model_protocols: [{ name: 'inherited-model', protocol_override: 'anthropic-messages' }],
      grants: [
        { model_name: 'gemini-model', key_name: 'key', protocols: 2 },
        { model_name: 'inherited-model', key_name: 'key', protocols: 4 },
      ],
    });
    const dump = store.exportAll();
    const inherited = dump.channel_models.find((model) => model.name === 'inherited-model');
    assert.equal(inherited.protocol_override, null);

    restored.importIncremental(dump);
    assert.equal(restored.channelDetailGet(1).model_protocols.find((model) => model.name === 'inherited-model').protocol_override, null);
  } finally {
    store.close();
    restored.close();
  }
});

test('channel concurrency and model display names survive export and import', () => {
  const source = createStore(':memory:');
  const restored = createStore(':memory:');
  try {
    const channel = source.channelCreate({
      name: 'channel custom fields',
      base_url: 'https://custom-fields.invalid',
      keys: [{ name: 'key', key: 'custom-fields-secret' }],
      models: ['actual-a', 'actual-b'],
      max_concurrent_requests: 4,
      model_display_names: [
        { name: 'actual-a', display_name: '' },
        { name: 'actual-b', display_name: 'Public B' },
      ],
    });

    assert.equal(channel.max_concurrent_requests, 4);
    assert.deepEqual(channel.model_display_names, [
      { name: 'actual-a', display_name: '' },
      { name: 'actual-b', display_name: 'Public B' },
    ]);

    const dump = source.exportAll();
    assert.equal(dump.channels.find((row) => row.id === channel.id).max_concurrent_requests, 4);
    assert.equal(dump.channel_models.find((row) => row.name === 'actual-b').display_name, 'Public B');
    restored.importIncremental(dump);

    const copy = restored.channelDetailGet(channel.id);
    assert.equal(copy.max_concurrent_requests, 4);
    assert.deepEqual(copy.model_display_names, [
      { name: 'actual-a', display_name: '' },
      { name: 'actual-b', display_name: 'Public B' },
    ]);
  } finally {
    source.close();
    restored.close();
  }
});

test('grant candidates expose display names without changing actual model_name', () => {
  const store = createStore(':memory:');
  try {
    store.channelCreate({
      name: 'display channel', base_url: 'https://display.invalid',
      keys: [{ name: 'key', key: 'k' }], models: ['vendor/actual'],
      model_display_names: [{ name: 'vendor/actual', display_name: 'Friendly Name' }],
      grants: [{ model_name: 'vendor/actual', key_name: 'key', protocols: 2 }],
    });
    const candidate = store.channelGrantCandidates()[0];
    assert.equal(candidate.model_name, 'vendor/actual');
    assert.equal(candidate.display_name, 'Friendly Name');
  } finally {
    store.close();
  }
});

test('legacy channel dump without concurrency or display fields preserves existing values', () => {
  const source = createStore(':memory:');
  const target = createStore(':memory:');
  try {
    const input = {
      name: 'same channel',
      base_url: 'https://same-channel.invalid',
      keys: [{ name: 'key', key: 'same-secret' }],
      models: ['actual-model'],
      max_concurrent_requests: 2,
      model_display_names: [{ name: 'actual-model', display_name: 'Backup Name' }],
    };
    const sourceChannel = source.channelCreate(input);
    target.channelCreate({ ...input, max_concurrent_requests: 7, model_display_names: [{ name: 'actual-model', display_name: 'Local Name' }] });
    const dump = source.exportAll();
    delete dump.channels.find((row) => row.id === sourceChannel.id).max_concurrent_requests;
    delete dump.channel_models.find((row) => row.name === 'actual-model').display_name;

    target.importIncremental(dump);
    const merged = target.channelDetailGet(sourceChannel.id);
    assert.equal(merged.max_concurrent_requests, 7);
    assert.deepEqual(merged.model_display_names, [{ name: 'actual-model', display_name: 'Local Name' }]);

    dump.channels.find((row) => row.id === sourceChannel.id).max_concurrent_requests = 3;
    dump.channel_models.find((row) => row.name === 'actual-model').display_name = 'Imported Name';
    target.importIncremental(dump);
    const updated = target.channelDetailGet(sourceChannel.id);
    assert.equal(updated.max_concurrent_requests, 3);
    assert.deepEqual(updated.model_display_names, [{ name: 'actual-model', display_name: 'Imported Name' }]);
  } finally {
    source.close();
    target.close();
  }
});

test('legacy scheduled-probe records survive export/import without runtime routes', () => {
  const { store, channel } = fixture();
  const restored = createStore(':memory:');
  try {
    const probe = store.scheduledProbeCreate({
      name: 'legacy monitor',
      interval_minutes: 15,
      enabled: true,
      iq_disabled: true,
      weekdays: 31,
      start_hour: 1,
      end_hour: 23,
      credit_order: [],
      targets: [{ channel_id: channel.id, model_name: 'gemini-model', excluded_keys: ['key'] }],
    });
    const dump = store.exportAll();

    assert.equal(dump.scheduled_probes.length, 1);
    assert.equal(dump.scheduled_probe_targets.length, 1);
    restored.importIncremental(dump);

    assert.deepEqual(restored.scheduledProbeList(), [probe]);
    assert.deepEqual(restored.scheduledProbeGet(probe.id), probe);
  } finally {
    store.close();
    restored.close();
  }
});
