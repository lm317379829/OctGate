import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createStore } from '../lib/store.js';
import { PROTOCOL } from '../lib/constants.js';
import { registerSessionHandoffSkillContext } from '../lib/session-handoff-skills.js';

const skillDir = new URL('../lib/skills/', import.meta.url);

async function readSkill(name) {
  return readFile(new URL(name, skillDir), 'utf8');
}

function makeRouteFixture({ handoff = true, fixed = true } = {}) {
  const store = createStore(':memory:');
  const channel = store.channelCreate({
    name: 'skill-channel',
    base_url: 'https://skill-channel.invalid',
    handoff_skill_enabled: handoff,
    fixed_subsession_skill_enabled: fixed,
    handoff_max_turns: 100,
    handoff_max_tokens: 250_000,
    keys: [{ name: 'primary', key: 'secret' }],
    models: ['handoff-model'],
    grants: [{
      model_name: 'handoff-model',
      key_name: 'primary',
      protocols: PROTOCOL.OpenAIChatCompletion,
    }],
  });
  const grant = store.channelGrantCandidates().find((item) => item.channel_id === channel.id);
  const group = store.groupCreate({
    name: 'skill-group',
    items: [{ channel_grant_id: grant.id }],
  });
  return {
    store,
    session: {
      requestContext: () => ({ provider: `octopus-g${group.id}`, model: 'handoff-model' }),
    },
    group,
    close: () => store.close(),
  };
}

function captureContext(skillText) {
  const registrations = [];
  const ctx = {
    systemPrompt: {
      context(entry) {
        registrations.push(entry);
        return () => {
          const index = registrations.indexOf(entry);
          if (index >= 0) registrations.splice(index, 1);
        };
      },
    },
  };
  const disposer = registerSessionHandoffSkillContext(ctx, skillText.store, skillText.text);
  assert.equal(registrations.length, 1);
  return { entry: registrations[0], disposer, registrations };
}

test('packages both workflow guidance documents', async () => {
  const handoff = await readSkill('session-handoff.md');
  const fixed = await readSkill('fixed-task-subsession.md');

  assert.match(handoff, /handoff/i);
  assert.match(handoff, /secret|sanitize/i);
  assert.match(fixed, /subsession|sub-session/i);
  assert.match(fixed, /guidance|workflow|task/i);
});

test('injects enabled handoff and fixed-subsession guidance for the active Octopus route', async () => {
  const fixture = makeRouteFixture();
  try {
    const [handoff, fixed] = await Promise.all([
      readSkill('session-handoff.md'),
      readSkill('fixed-task-subsession.md'),
    ]);
    const captured = captureContext({
      store: fixture.store,
      text: { sessionHandoff: handoff, fixedTaskSubsession: fixed },
    });

    const rendered = captured.entry.text({ session: fixture.session });
    assert.match(rendered, /handoff/i);
    assert.match(rendered, /subsession|sub-session/i);
    assert.match(rendered, /80/);
    assert.match(rendered, /200000|200,000/);
  } finally {
    fixture.close();
  }
});

test('does not inject guidance for disabled, non-Octopus, or mismatched routes', async () => {
  const disabled = makeRouteFixture({ handoff: false, fixed: false });
  const enabled = makeRouteFixture();
  try {
    const text = {
      sessionHandoff: await readSkill('session-handoff.md'),
      fixedTaskSubsession: await readSkill('fixed-task-subsession.md'),
    };
    const disabledContext = captureContext({ store: disabled.store, text });
    assert.equal(disabledContext.entry.text({ session: disabled.session }), '');

    const enabledContext = captureContext({ store: enabled.store, text });
    assert.equal(enabledContext.entry.text({
      session: { requestContext: () => ({ provider: 'openai', model: 'handoff-model' }) },
    }), '');
    assert.equal(enabledContext.entry.text({
      session: { requestContext: () => ({ provider: `octopus-g${enabled.group.id}`, model: 'other-model' }) },
    }), '');
  } finally {
    disabled.close();
    enabled.close();
  }
});

test('returns a disposer that unregisters the dynamic context', async () => {
  const fixture = makeRouteFixture();
  try {
    const captured = captureContext({
      store: fixture.store,
      text: {
        sessionHandoff: await readSkill('session-handoff.md'),
        fixedTaskSubsession: await readSkill('fixed-task-subsession.md'),
      },
    });
    await captured.disposer();
    assert.equal(captured.registrations.length, 0);
  } finally {
    fixture.close();
  }
});

test('wires packaged skill resources into plugin startup PromptContext registration', async () => {
  const source = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');

  assert.match(source, /export const inject\s*=\s*\[[^\]]*['"]systemPrompt['"]/);
  assert.match(source, /session-handoff\.md/);
  assert.match(source, /fixed-task-subsession\.md/);
  assert.match(source, /registerSessionHandoffSkillContext\(ctx,\s*store/);
});
