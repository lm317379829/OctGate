import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL } from '../lib/constants.js';
import { createStore } from '../lib/store.js';
import { handoffThreshold, resolveGroupSkillPolicy } from '../lib/session-handoff-policy.js';

test('handoffThreshold uses four fifths and floors fractional results', () => {
  assert.equal(handoffThreshold(100), 80);
  assert.equal(handoffThreshold(5), 4);
  assert.equal(handoffThreshold(7), 5);
});

test('resolveGroupSkillPolicy only uses available matching members and takes the strictest limits', () => {
  const store = createStore(':memory:');
  try {
    const makeChannel = (name, model, key, options = {}) => store.channelCreate({
      name,
      base_url: `https://${name}.invalid`,
      handoff_skill_enabled: options.handoff_skill_enabled ?? true,
      fixed_subsession_skill_enabled: options.fixed_subsession_skill_enabled ?? false,
      handoff_max_turns: options.handoff_max_turns ?? 100,
      handoff_max_tokens: options.handoff_max_tokens ?? 250_000,
      keys: [{ name: 'primary', key }],
      models: [model],
      grants: [{ model_name: model, key_name: 'primary', protocols: PROTOCOL.OpenAIChatCompletion }],
    });

    const strict = makeChannel('strict', 'handoff-model', 'strict-secret', {
      handoff_max_turns: 25,
      handoff_max_tokens: 50_000,
    });
    const fixed = makeChannel('fixed', 'handoff-model', 'fixed-secret', {
      fixed_subsession_skill_enabled: true,
      handoff_max_turns: 80,
      handoff_max_tokens: 200_000,
    });
    const wrongModel = makeChannel('wrong-model', 'other-model', 'other-secret', {
      handoff_max_turns: 5,
      handoff_max_tokens: 10_000,
    });
    const disabled = makeChannel('disabled', 'handoff-model', 'disabled-secret', {
      handoff_skill_enabled: false,
      handoff_max_turns: 50,
      handoff_max_tokens: 20_000,
    });
    store.channelEnable(disabled.id, false);
    const unavailable = makeChannel('unavailable', 'handoff-model', '', {
      handoff_max_turns: 60,
      handoff_max_tokens: 30_000,
    });

    const group = store.groupCreate({
      name: 'handoff-group',
      items: [strict, fixed, wrongModel, disabled, unavailable].flatMap((channel) =>
        store.channelGrantCandidates()
          .filter((grant) => grant.channel_id === channel.id)
          .map((grant) => ({ channel_grant_id: grant.id })),
      ),
    });

    const policy = resolveGroupSkillPolicy(store, `octopus-g${group.id}`, 'handoff-model');
    assert.equal(policy.handoff_skill_enabled, true);
    assert.equal(policy.fixed_subsession_skill_enabled, true);
    assert.equal(policy.handoff_max_turns, 25);
    assert.equal(policy.handoff_max_tokens, 50_000);
  } finally {
    store.close();
  }
});

test('resolveGroupSkillPolicy returns undefined for non-Octopus or skill-disabled routes', () => {
  const store = createStore(':memory:');
  try {
    const channel = store.channelCreate({
      name: 'disabled-skill',
      base_url: 'https://disabled-skill.invalid',
      handoff_skill_enabled: false,
      fixed_subsession_skill_enabled: false,
      keys: [{ name: 'primary', key: 'secret' }],
      models: ['handoff-model'],
      grants: [{ model_name: 'handoff-model', key_name: 'primary', protocols: PROTOCOL.OpenAIChatCompletion }],
    });
    const grant = store.channelGrantCandidates().find((item) => item.channel_id === channel.id);
    const group = store.groupCreate({ name: 'disabled-group', items: [{ channel_grant_id: grant.id }] });

    assert.equal(resolveGroupSkillPolicy(store, 'openai', 'handoff-model'), undefined);
    assert.equal(resolveGroupSkillPolicy(store, `octopus-g${group.id}`, 'handoff-model'), undefined);
  } finally {
    store.close();
  }
});
