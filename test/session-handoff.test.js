import assert from 'node:assert/strict';
import test from 'node:test';
import { registerSessionHandoff } from '../lib/session-handoff.js';

function makeHarness({
  turn = 80,
  totalTokens = 0,
  sourcePrompt,
  sourceWait,
  childPrompt,
  childWait,
  stat,
  readText,
  writeText,
  create,
  selectModel,
  rename,
  archive,
  channelDetailGet,
  state,
} = {}) {
  const calls = [];
  const listeners = new Map();
  let statCalls = 0;
  const source = {
    id: 'source-session',
    header: {
      version: 1,
      id: 'source-session',
      createdAt: 1_767_173_600_000,
      isSeeded: false,
      agentPreset: 'preset-x',
      cwd: '/workspace/project',
    },
    requestHeader: () => ({ config: { provider: 'octopus-g1', model: 'handoff-model' } }),
  };
  const store = {
    groupGet: () => ({ items: [{ available: true, model_name: 'handoff-model', channel_id: 1 }] }),
    channelGet: () => ({
      handoff_skill_enabled: true,
      fixed_subsession_skill_enabled: false,
      handoff_max_turns: 100,
      handoff_max_tokens: 250_000,
    }),
    channelDetailGet: channelDetailGet || (() => ({ keys: [], custom_header: [] })),
  };
  const services = {
    sessions: { get: (id) => (id === source.id ? source : undefined) },
    sessionController: {
      state: async (request) => {
        calls.push(['state', request]);
        return state ? state(request) : { cursor: 0, active: false, running: false, queue: null, pendingInput: [] };
      },
      prompt: async (request) => {
        calls.push(['prompt', request]);
        if (request.sessionId === source.id) return sourcePrompt ? sourcePrompt(request) : { accepted: true };
        return childPrompt ? childPrompt(request) : { accepted: true };
      },
      wait: async (request) => {
        calls.push(['wait', request]);
        if (request.sessionId === source.id) return sourceWait ? sourceWait(request) : assistantWait('source wrote handoff');
        return childWait ? childWait(request) : assistantWait('child continued');
      },
      create: async (request) => {
        calls.push(['create', request]);
        return create ? create(request) : { sessionId: 'fresh-session' };
      },
      selectModel: async (request) => {
        calls.push(['selectModel', request]);
        return selectModel ? selectModel(request) : { selected: { provider: 'octopus-g1', model: 'handoff-model' } };
      },
    },
    tokenMeter: { measure: () => ({ totalTokens }) },
    workspaceRegistry: {
      resolveBySession: (id) => {
        assert.equal(id, source.id);
        return { id: 'workspace-1' };
      },
      archiveSession: async (id, options) => {
        calls.push(['archive', id, options]);
        if (archive) return archive(id, options);
      },
    },
    workingDirectory: { get: () => '/workspace/project' },
    sessionTitle: {
      get: () => ({ title: 'Original title' }),
      rename: (session, title) => {
        calls.push(['rename', session, title]);
        if (rename) return rename(session, title);
      },
    },
    fs: {
      resolve: (path, { cwd }) => ({ targetKey: `${cwd}/${path}`, displayPath: `${cwd}/${path}` }),
      stat: async (target) => {
        statCalls += 1;
        calls.push(['stat', target]);
        return stat ? stat(target, statCalls) : (statCalls === 1 ? undefined : { version: 'file-v1', type: 'file', size: 64 });
      },
      readText: async (target) => {
        calls.push(['readText', target]);
        return readText ? readText(target) : '# Handoff\nContinue task.';
      },
      writeText: async (target, content, options, signal) => {
        calls.push(['writeText', target, content, options, signal]);
        return writeText ? writeText(target, content, options, signal) : {
          operation: 'update',
          version: 'file-v2',
          before: '# Handoff\nBearer generated-secret',
          after: content,
        };
      },
    },
  };
  const ctx = {
    on(event, listener) {
      listeners.set(event, listener);
      return () => listeners.delete(event);
    },
    get(name) { return services[name]; },
  };
  const disposer = registerSessionHandoff(ctx, store);
  const preStep = listeners.get('agent/pre-step');
  assert.equal(typeof preStep, 'function');
  return {
    calls,
    source,
    preStep,
    disposer,
    payload: {
      agent: { id: source.id },
      messages: [{ content: [{ type: 'text', text: 'currently claimed input' }] }],
      turn,
      step: 0,
      signal: new AbortController().signal,
      modelSelection: { provider: 'octopus-g1', model: 'handoff-model' },
    },
  };
}

function assistantWait(text, seq = 2) {
  return {
    reason: 'idle',
    state: { cursor: 2, active: false, running: false, queue: null, pendingInput: [] },
    output: {
      records: [{
        type: 'event',
        event: {
          type: 'assistant/message', seq, time: 1,
          data: { turn: 1, step: 0, message: { content: [{ type: 'text', text }] }, stream: [] },
        },
      }],
      truncated: false,
    },
  };
}

function nextResult() { return { kind: 'enter', messages: [] }; }
function promptText(request) { return JSON.stringify(request.content); }

function operationNames(calls) {
  return calls.map(([name]) => name);
}

test('source Agent authors a unique handoff, then fresh same-route Session reads only its file', async () => {
  const harness = makeHarness({
    readText: async () => '# Handoff\nBearer generated-secret',
    state: async (request) => ({
      cursor: request.sessionId === 'source-session' ? 10 : 20,
      active: false,
      running: false,
      queue: null,
      pendingInput: [],
    }),
    sourceWait: async (request) => assistantWait('source wrote handoff', request.afterSeq + 1),
    childWait: async (request) => assistantWait('child continued', request.afterSeq + 1),
    stat: async (_target, count) => {
      if (count === 1) return { version: 'existing-v1', type: 'file', size: 17 };
      if (count === 2) return undefined;
      return { version: 'new-v1', type: 'file', size: 128 };
    },
  });
  const result = await harness.preStep(harness.payload, nextResult);
  assert.deepEqual(result, { kind: 'reject' });
  const names = operationNames(harness.calls);
  assert.deepEqual(names, [
    'stat', 'stat', 'state', 'prompt', 'wait', 'stat', 'readText', 'writeText', 'create', 'selectModel', 'state', 'prompt', 'wait', 'rename', 'archive',
  ]);
  assert.deepEqual(harness.calls.filter(([name]) => name === 'wait').map(([, request]) => request.afterSeq), [10, 20]);
  const sourceRequest = harness.calls.filter(([name]) => name === 'prompt')[0][1];
  assert.equal(sourceRequest.sessionId, 'source-session');
  assert.equal(sourceRequest.mode, 'queue');
  assert.match(promptText(sourceRequest), /currently claimed input/);
  assert.match(promptText(sourceRequest), /HANDOFF-/);
  assert.match(promptText(sourceRequest), /write/i);
  assert.match(promptText(sourceRequest), /acceptance/i);
  assert.match(promptText(sourceRequest), /verification/i);
  assert.match(promptText(sourceRequest), /next steps/i);
  assert.match(promptText(sourceRequest), /constraints/i);
  assert.match(promptText(sourceRequest), /if.*cannot.*write.*continue/i);
  const [, createRequest] = harness.calls.find(([name]) => name === 'create');
  assert.deepEqual(createRequest, {
    workspaceId: 'workspace-1', sessionId: createRequest.sessionId, agentPreset: 'preset-x',
  });
  const [, routeRequest] = harness.calls.find(([name]) => name === 'selectModel');
  assert.deepEqual(routeRequest, {
    sessionId: 'fresh-session', provider: 'octopus-g1', model: 'handoff-model',
  });
  const prompts = harness.calls.filter(([name]) => name === 'prompt').map(([, request]) => request);
  assert.equal(prompts.length, 2);
  assert.match(promptText(prompts[1]), /HANDOFF-/);
  assert.match(promptText(prompts[1]), /read/i);
  assert.doesNotMatch(promptText(prompts[1]), /currently claimed input|user goal|assistant output/i);
  assert.doesNotMatch(promptText(prompts[1]), /Bearer generated-secret/);
  const [, , title] = harness.calls.find(([name]) => name === 'rename');
  assert.match(title, /^Original title\d{12}$/);
  assert.deepEqual(harness.calls.at(-1), ['archive', 'source-session', { stopActivity: true }]);
});

test('source handoff admission failure falls through and does not start a child', async () => {
  const harness = makeHarness({ sourcePrompt: async () => { throw new Error('source prompt rejected'); } });
  let nextCalls = 0;
  const result = await harness.preStep(harness.payload, () => { nextCalls += 1; return nextResult(); });
  assert.deepEqual(result, { kind: 'enter', messages: [] });
  assert.equal(nextCalls, 1);
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
});

test('does not treat assistant output before the source cursor as the handoff response', async () => {
  const harness = makeHarness({
    state: async () => ({ cursor: 80, active: false, running: false, queue: null, pendingInput: [] }),
    sourceWait: async () => assistantWait('older assistant response', 80),
  });

  const result = await harness.preStep(harness.payload, nextResult);

  assert.deepEqual(result, { kind: 'reject' });
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
  assert.equal(harness.calls.some(([name]) => name === 'archive'), false);
  assert.equal(harness.calls.find(([name]) => name === 'wait')[1].afterSeq, 80);
});

test('source handoff admission is the only point after which claimed input is not replayed', async () => {
  const harness = makeHarness({ sourceWait: async () => { throw new Error('source did not write file'); } });
  let nextCalls = 0;
  const result = await harness.preStep(harness.payload, () => { nextCalls += 1; return nextResult(); });
  assert.deepEqual(result, { kind: 'reject' });
  assert.equal(nextCalls, 0);
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
  assert.equal(harness.calls.some(([name]) => name === 'archive'), false);
});

test('unreadable handoff file after source admission keeps source available and does not start a child', async () => {
  const harness = makeHarness({ readText: async () => { throw new Error('handoff file is unreadable'); } });
  let nextCalls = 0;
  const result = await harness.preStep(harness.payload, () => { nextCalls += 1; return nextResult(); });
  assert.deepEqual(result, { kind: 'reject' });
  assert.equal(nextCalls, 0);
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
  assert.equal(harness.calls.some(([name]) => name === 'archive'), false);
});

test('does not overwrite an existing handoff file and asks source Agent to use a unique path', async () => {
  let statCalls = 0;
  const harness = makeHarness({
    stat: async () => {
      statCalls += 1;
      if (statCalls === 1) return { version: 'existing-v1', type: 'file', size: 17 };
      if (statCalls === 2) return undefined;
      return { version: 'new-v1', type: 'file', size: 128 };
    },
  });
  await harness.preStep(harness.payload, nextResult);
  const sourceRequest = harness.calls.filter(([name]) => name === 'prompt')[0][1];
  assert.match(promptText(sourceRequest), /HANDOFF-\d{12}/);
  assert.equal(harness.calls.some(([name]) => name === 'writeText'), false);
});

test('redacts configured and common credentials after reading handoff file before child prompt', async () => {
  const opaqueCredential = ['opaque', 'channel', 'credential', '7319'].join('-');
  const harness = makeHarness({
    stat: async (_target, count) => count === 1
      ? undefined
      : { version: 'handoff-v1', type: 'file', size: 100 },
    channelDetailGet: () => ({ keys: [{ key: opaqueCredential }], custom_header: [{ header_value: opaqueCredential }] }),
    readText: async () => `authorization: ${opaqueCredential}\nBearer handoff-secret\nsk-handoff-secret`,
  });
  await harness.preStep(harness.payload, nextResult);
  const prompts = harness.calls.filter(([name]) => name === 'prompt');
  assert.equal(prompts.length, 2, 'expected source handoff prompt and child read-file prompt');
  const childPrompt = prompts[1][1];
  const childContent = promptText(childPrompt);
  assert.doesNotMatch(childContent, new RegExp(opaqueCredential));
  assert.doesNotMatch(childContent, /Bearer handoff-secret|sk-handoff-secret/);
  const sanitizedWrite = harness.calls.find(([name, , , options]) => name === 'writeText' && options?.kind === 'replaceIfVersion');
  assert.ok(sanitizedWrite, 'expected the generated handoff file to be atomically rewritten after sanitization');
  assert.deepEqual(sanitizedWrite[3], { kind: 'replaceIfVersion', version: 'handoff-v1' });
  assert.doesNotMatch(sanitizedWrite[2], new RegExp(opaqueCredential));
  assert.doesNotMatch(sanitizedWrite[2], /Bearer handoff-secret|sk-handoff-secret/);
  assert.match(sanitizedWrite[2], /\[REDACTED\]/);
});

test('does not overwrite a handoff changed after the Host reads it', async () => {
  let currentVersion = 'handoff-v1';
  const harness = makeHarness({
    stat: async (_target, count) => count === 1
      ? undefined
      : { version: currentVersion, type: 'file', size: 80 },
    readText: async () => {
      const snapshot = '# Handoff\nBearer old-secret';
      currentVersion = 'handoff-v2';
      return snapshot;
    },
    writeText: async (_target, content, options) => {
      if (options.version !== currentVersion) throw new Error('handoff version conflict');
      return { operation: 'update', version: currentVersion, before: content, after: content };
    },
  });
  let nextCalls = 0;

  const result = await harness.preStep(harness.payload, () => {
    nextCalls += 1;
    return nextResult();
  });

  assert.deepEqual(result, { kind: 'reject' });
  assert.equal(nextCalls, 0);
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
  assert.equal(harness.calls.some(([name]) => name === 'archive'), false);
});

test('does not start a child when route credential lookup fails after source admission', async () => {
  const harness = makeHarness({
    channelDetailGet: () => { throw new Error('route credentials unavailable'); },
  });
  let nextCalls = 0;
  const result = await harness.preStep(harness.payload, () => {
    nextCalls += 1;
    return nextResult();
  });
  assert.deepEqual(result, { kind: 'reject' });
  assert.equal(nextCalls, 0);
  assert.equal(harness.calls.some(([name]) => name === 'create'), false);
  assert.equal(harness.calls.some(([name]) => name === 'archive'), false);
  assert.equal(harness.calls.some(([name]) => name === 'rename'), false);
});

test('new Session receives only a read-file instruction, not old transcript or claimed input', async () => {
  const harness = makeHarness({ readText: async () => 'private old transcript must not be replayed' });
  harness.payload.messages = [{ content: [{ type: 'text', text: 'claimed current task input' }] }];
  await harness.preStep(harness.payload, nextResult);
  const prompts = harness.calls.filter(([name]) => name === 'prompt');
  assert.equal(prompts.length, 2, 'expected source handoff prompt and child read-file prompt');
  const childPrompt = prompts[1][1];
  assert.match(promptText(childPrompt), /read/i);
  assert.match(promptText(childPrompt), /HANDOFF/);
  assert.doesNotMatch(promptText(childPrompt), /claimed current task input|private old transcript/);
});

test('later new-session, route, prompt, or continuation failure leaves source available without replay', async (t) => {
  const cases = [
    ['create', { create: async () => { throw new Error('create failed'); } }],
    ['selectModel', { selectModel: async () => { throw new Error('route failed'); } }],
    ['child prompt', { childPrompt: async () => { throw new Error('child prompt failed'); } }],
    ['child confirmation', { childWait: async () => ({ reason: 'timeout', state: {}, output: { records: [], truncated: false } }) }],
  ];
  for (const [name, options] of cases) {
    await t.test(name, async () => {
      const harness = makeHarness(options);
      let nextCalls = 0;
      const result = await harness.preStep(harness.payload, () => { nextCalls += 1; return nextResult(); });
      assert.deepEqual(result, { kind: 'reject' });
      assert.equal(nextCalls, 0);
      assert.equal(harness.calls.some(([call]) => call === 'archive'), false);
    });
  }
});

test('rename/archive failures do not archive or leave the source renamed', async (t) => {
  const cases = [
    ['rename', { rename: () => { throw new Error('rename failed'); } }],
    ['archive', { archive: async () => { throw new Error('archive failed'); } }],
  ];
  for (const [name, options] of cases) {
    await t.test(name, async () => {
      const harness = makeHarness(options);
      let nextCalls = 0;
      const result = await harness.preStep(harness.payload, () => { nextCalls += 1; return nextResult(); });
      assert.deepEqual(result, { kind: 'reject' });
      assert.equal(nextCalls, 0);
      if (name === 'archive') {
        const titles = harness.calls.filter(([call]) => call === 'rename').map(([, , title]) => title);
        assert.equal(titles.at(-1), 'Original title');
      }
      assert.equal(harness.calls.some(([call]) => call === 'archive' && name === 'rename'), false);
    });
  }
});

test('threshold policy remains turn-or-token and suppresses duplicate handoffs', async () => {
  const below = makeHarness({ turn: 79, totalTokens: 199_999 });
  let nextCalls = 0;
  const notYet = await below.preStep(below.payload, () => { nextCalls += 1; return nextResult(); });
  assert.deepEqual(notYet, { kind: 'enter', messages: [] });
  assert.equal(below.calls.some(([name]) => name === 'prompt'), false);

  const reached = makeHarness({ turn: 79, totalTokens: 200_000 });
  const first = await reached.preStep(reached.payload, nextResult);
  const second = await reached.preStep(reached.payload, nextResult);
  assert.deepEqual(first, { kind: 'reject' });
  assert.deepEqual(second, { kind: 'reject' });
  assert.equal(reached.calls.filter(([name]) => name === 'create').length, 1);
});

test('suppresses concurrent duplicate handoffs for the same source session', async () => {
  let releaseCreate;
  const createGate = new Promise((resolve) => { releaseCreate = resolve; });
  const harness = makeHarness({ create: async () => { await createGate; return { sessionId: 'fresh-session' }; } });
  let nextCalls = 0;
  const next = () => { nextCalls += 1; return nextResult(); };
  const first = harness.preStep(harness.payload, next);
  await new Promise((resolve) => setImmediate(resolve));
  const second = harness.preStep(harness.payload, next);
  releaseCreate();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.deepEqual(firstResult, { kind: 'reject' });
  assert.deepEqual(secondResult, { kind: 'reject' });
  assert.equal(nextCalls, 0);
  assert.equal(harness.calls.filter(([name]) => name === 'create').length, 1);
});
