import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { PROTOCOL } from '../lib/constants.js';
import { createStore, normalizeChannelConfig } from '../lib/store.js';

const base = { name: 'protocol channel', base_url: 'https://relay.invalid' };

test('channel protocol defaults normalize to Chat and reject unsupported values', () => {
  assert.equal(normalizeChannelConfig(base).default_protocol, 'openai-chat-completions');
  assert.equal(
    normalizeChannelConfig({ ...base, default_protocol: 'google-gemini' }).default_protocol,
    'google-gemini',
  );
  assert.throws(
    () => normalizeChannelConfig({ ...base, default_protocol: 'unknown-protocol' }),
    /unsupported channel protocol/,
  );
});

test('channel/model protocol settings persist without changing mixed legacy grant masks', () => {
  const store = createStore(':memory:');
  try {
    const created = store.channelCreate({
      ...base,
      default_protocol: 'google-gemini',
      keys: [
        { name: 'primary', key: 'primary-secret' },
        { name: 'backup', key: 'backup-secret' },
      ],
      models: ['mixed', 'override', 'ungranted'],
      model_protocols: [
        { name: 'override', protocol_override: 'anthropic-messages' },
        { name: 'ungranted', protocol_override: 'google-gemini' },
      ],
      grants: [
        { model_name: 'mixed', key_name: 'primary', protocols: PROTOCOL.OpenAIChatCompletion },
        { model_name: 'mixed', key_name: 'backup', protocols: PROTOCOL.AnthropicMessage },
        { model_name: 'override', key_name: 'primary', protocols: PROTOCOL.OpenAIResponse },
      ],
    });

    assert.equal(created.default_protocol, 'google-gemini');
    assert.deepEqual(created.models, ['mixed', 'override', 'ungranted']);
    assert.deepEqual(created.model_protocols, [
      { name: 'mixed', protocol_override: null },
      { name: 'override', protocol_override: 'anthropic-messages' },
      { name: 'ungranted', protocol_override: 'google-gemini' },
    ]);
    assert.deepEqual(created.grants.map((grant) => grant.protocols), [
      PROTOCOL.OpenAIChatCompletion,
      PROTOCOL.AnthropicMessage,
      PROTOCOL.OpenAIResponse,
    ]);

    const updated = store.channelUpdate({
      ...created,
      default_protocol: 'openai-responses',
      model_protocols: [{ name: 'mixed', protocol_override: 'google-gemini' }],
    });
    assert.equal(updated.default_protocol, 'openai-responses');
    assert.deepEqual(updated.model_protocols, [
      { name: 'mixed', protocol_override: 'google-gemini' },
      { name: 'override', protocol_override: null },
      { name: 'ungranted', protocol_override: null },
    ]);
    assert.deepEqual(updated.grants.map((grant) => grant.protocols), [
      PROTOCOL.OpenAIChatCompletion,
      PROTOCOL.AnthropicMessage,
      PROTOCOL.OpenAIResponse,
    ]);
    const candidate = store.channelGrantCandidates().find((grant) => grant.model_name === 'mixed');
    assert.equal(candidate.protocol_override, 'google-gemini');
    const selectedGrant = store.channelGrantGet(candidate.id);
    assert.equal(selectedGrant.model.protocol_override, 'google-gemini');
    assert.equal(selectedGrant.channel.default_protocol, 'openai-responses');
    assert.equal(store.channelGrantCandidates().some((grant) => grant.model_name === 'ungranted'), false);
  } finally {
    store.close();
  }
});

test('opening a legacy database adds protocol columns without losing old channel/model rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'octopus-protocol-migration-'));
  const path = join(dir, 'legacy.db');
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
      dialect TEXT NOT NULL DEFAULT 'generic', enabled INTEGER NOT NULL DEFAULT 1,
      base_url TEXT NOT NULL DEFAULT '', openai_chat_completion_path TEXT NOT NULL DEFAULT '/v1/chat/completions',
      openai_response_path TEXT NOT NULL DEFAULT '/v1/responses', anthropic_message_path TEXT NOT NULL DEFAULT '/v1/messages',
      openai_image_generation_path TEXT NOT NULL DEFAULT '/v1/images/generations',
      openai_image_edit_path TEXT NOT NULL DEFAULT '/v1/images/edits', proxy INTEGER NOT NULL DEFAULT 0,
      channel_proxy TEXT NOT NULL DEFAULT '', custom_header TEXT NOT NULL DEFAULT '[]',
      param_override TEXT NOT NULL DEFAULT '', match_regex TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE channel_models (
      id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER NOT NULL,
      name TEXT NOT NULL, UNIQUE(channel_id, name)
    );
    INSERT INTO channels (id, name, base_url) VALUES (1, 'legacy', 'https://legacy.invalid');
    INSERT INTO channel_models (id, channel_id, name) VALUES (1, 1, 'legacy-model');
  `);
  legacy.close();

  try {
    const store = createStore(path);
    try {
      assert.equal(store.channelGet(1).default_protocol, 'openai-chat-completions');
      assert.deepEqual(store.channelDetailGet(1).models, ['legacy-model']);
      assert.deepEqual(store.channelDetailGet(1).model_protocols, [
        { name: 'legacy-model', protocol_override: null },
      ]);
    } finally {
      store.close();
    }
    const reopened = createStore(path);
    try {
      assert.equal(reopened.channelGet(1).default_protocol, 'openai-chat-completions');
      assert.deepEqual(reopened.channelDetailGet(1).model_protocols, [
        { name: 'legacy-model', protocol_override: null },
      ]);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
