import assert from 'node:assert/strict';
import test from 'node:test';
import { createOctopusAdapter, groupProviderId } from '../lib/adapter.js';
import { createChannelLimiter } from '../lib/channel-limiter.js';
import { PROTOCOL } from '../lib/constants.js';
import { createRuntimeManager } from '../lib/router.js';
import { createStore } from '../lib/store.js';
import { fetchUpstreamModels } from '../lib/upstream.js';

function fixture(t) {
  const store = createStore(':memory:');
  t.after(() => store.close());
  const channel = store.channelCreate({
    name: 'channel', base_url: 'https://channel.invalid', max_concurrent_requests: 1,
    keys: [{ name: 'a', key: 'dummy' }, { name: 'b', key: 'dummy-two' }], models: ['a', 'b'],
    grants: ['a', 'b'].map(name => ({ model_name: name, key_name: name, protocols: PROTOCOL.OpenAIChatCompletion })),
  });
  const group = store.groupCreate({ name: 'group', mode: 'failover', items: store.channelGrantCandidates().map(row => ({ channel_grant_id: row.id })) });
  const runtime = createRuntimeManager();
  const limiter = createChannelLimiter();
  const adapter = createOctopusAdapter({ store, runtime, channelLimiter: limiter });
  const run = async (model, signal) => {
    const chunks = [];
    for await (const chunk of adapter.stream({ provider: groupProviderId(group.id), model, messages: [], signal })) chunks.push(chunk);
    return chunks;
  };
  return { channel, store, group, runtime, limiter, run };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const chat = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
const headers = { 'content-type': 'text/event-stream' };

test('a stream holds the shared channel permit across models until its body closes', async t => {
  const { run } = fixture(t);
  let controller;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => ++requests === 1
    ? new Response(new ReadableStream({ start(c) { controller = c; } }), { headers })
    : new Response(chat, { headers }));
  const a = run('a');
  await tick();
  const b = run('b');
  await tick();
  const beforeClose = requests;
  controller.enqueue(new TextEncoder().encode(chat));
  controller.close();
  for (const result of await Promise.all([a, b])) assert.equal(result.at(-1).reason.kind, 'stop');
  assert.equal(beforeClose, 1);
  assert.equal(requests, 2);
});

test('cancelled capacity waits never dispatch upstream or penalize a route', async t => {
  const { channel, store, runtime, limiter, run } = fixture(t);
  const release = await limiter.acquire(channel.id, 1);
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(chat, { headers }));
  const health = t.mock.method(runtime, 'recordRouteFailure', runtime.recordRouteFailure);
  const queued = run('b');
  await tick();
  store.channelEnable(channel.id, false);
  limiter.cancelWaiters(channel.id);
  release();
  const result = (await queued).at(-1);
  assert.equal(result.type, 'finish');
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal(health.mock.callCount(), 0);
});

test('caller abort while waiting for capacity returns an aborted result without route failure', async t => {
  const { channel, runtime, limiter, run } = fixture(t);
  const release = await limiter.acquire(channel.id, 1);
  const health = t.mock.method(runtime, 'recordRouteFailure', runtime.recordRouteFailure);
  const controller = new AbortController();
  const queued = run('b', controller.signal);
  await tick();
  controller.abort(new Error('caller canceled while queued'));
  release();
  const result = (await queued).at(-1);
  assert.equal(result.type, 'finish');
  assert.equal(result.reason.kind, 'aborted');
  assert.equal(result.reason.failure.code, 'ABORTED');
  assert.equal(health.mock.callCount(), 0);
});

test('mixed-protocol discovery leases each HTTP request, including its response body', async t => {
  const { channel, limiter } = fixture(t);
  let controller;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => ++requests === 1
    ? new Response(new ReadableStream({ start(c) { controller = c; } }))
    : Response.json({ data: [{ id: 'm' }] }));
  const discovery = fetchUpstreamModels(channel, 'dummy', '', '', {}, undefined, AbortSignal.timeout(5000), { channelLimiter: limiter });
  await tick();
  const beforeClose = requests;
  controller.enqueue(new TextEncoder().encode('{"data":[{"id":"m"}]}'));
  controller.close();
  assert.equal((await discovery)[0].name, 'm');
  assert.equal(beforeClose, 1);
  assert.equal(requests, 2);
});
