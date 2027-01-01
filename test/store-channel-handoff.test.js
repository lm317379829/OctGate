import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { PROTOCOL } from '../lib/constants.js';
import { createStore, normalizeChannelConfig } from '../lib/store.js';

const baseChannel = {
  name: 'handoff channel',
  base_url: 'https://handoff.invalid',
  keys: [{ name: 'primary', key: 'test-secret' }],
  models: ['handoff-model'],
  grants: [{ model_name: 'handoff-model', key_name: 'primary', protocols: PROTOCOL.OpenAIChatCompletion }],
};

test('new channels default both skill switches off and use the handoff limits', () => {
  const store = createStore(':memory:');
  try {
    const created = store.channelCreate(baseChannel);
    assert.equal(created.handoff_skill_enabled, false);
    assert.equal(created.fixed_subsession_skill_enabled, false);
    assert.equal(created.handoff_max_turns, 100);
    assert.equal(created.handoff_max_tokens, 250_000);
  } finally {
    store.close();
  }
});

test('handoff settings survive channel update and detail reload', () => {
  const store = createStore(':memory:');
  try {
    const created = store.channelCreate(baseChannel);
    const updated = store.channelUpdate({
      ...created,
      handoff_skill_enabled: true,
      fixed_subsession_skill_enabled: true,
      handoff_max_turns: 17,
      handoff_max_tokens: 123_456,
    });

    assert.equal(updated.handoff_skill_enabled, true);
    assert.equal(updated.fixed_subsession_skill_enabled, true);
    assert.equal(updated.handoff_max_turns, 17);
    assert.equal(updated.handoff_max_tokens, 123_456);
    assert.deepEqual(store.channelDetailGet(created.id), updated);
  } finally {
    store.close();
  }
});

test('explicit handoff limits reject empty, fractional, unsafe, and below-minimum values', () => {
  const invalidTurns = ['', '17.5', Number.MAX_SAFE_INTEGER + 1, 4, null];
  for (const value of invalidTurns) {
    assert.throws(
      () => normalizeChannelConfig({ ...baseChannel, handoff_max_turns: value }),
      /handoff_max_turns/i,
      `expected invalid handoff turns to be rejected: ${String(value)}`,
    );
  }

  const invalidTokens = ['', '250000.5', Number.MAX_SAFE_INTEGER + 1, 0, null];
  for (const value of invalidTokens) {
    assert.throws(
      () => normalizeChannelConfig({ ...baseChannel, handoff_max_tokens: value }),
      /handoff_max_tokens/i,
      `expected invalid handoff tokens to be rejected: ${String(value)}`,
    );
  }
});

test('opening a legacy database adds handoff columns without losing channel/model rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'octopus-handoff-migration-'));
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
      const channel = store.channelGet(1);
      assert.equal(channel.handoff_skill_enabled, false);
      assert.equal(channel.fixed_subsession_skill_enabled, false);
      assert.equal(channel.handoff_max_turns, 100);
      assert.equal(channel.handoff_max_tokens, 250_000);
      assert.deepEqual(store.channelDetailGet(1).models, ['legacy-model']);
    } finally {
      store.close();
    }

    const reopened = createStore(path);
    try {
      assert.equal(reopened.channelGet(1).handoff_max_turns, 100);
      assert.equal(reopened.channelGet(1).handoff_max_tokens, 250_000);
      assert.deepEqual(reopened.channelDetailGet(1).models, ['legacy-model']);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
