import test from 'node:test';
import assert from 'node:assert/strict';
import { createImageTools, decodeImage, parseImageResponse } from '../lib/image-tools.js';
import { PROTOCOL } from '../lib/constants.js';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const imageRef = { attachmentId: 'source', mediaType: 'image/png', bytes: png.length, width: 1, height: 1 };
const resultRef = { attachmentId: 'result', mediaType: 'image/png', bytes: png.length, width: 1, height: 1, name: 'octo-gateway-generated-image' };

function fixture(messages = [], {
  protocol = PROTOCOL.OpenAIChatCompletion,
  protocolOverride = null,
  hasGrant = true,
  model = 'paint',
  groupItems = [{ id: 41, available: true, model_name: 'paint', channel_name: 'Images', key_name: 'primary', channel_grant_id: 4 }],
  groupMode = 'manual',
  relayConfig = { member_max_attempts: 2, member_retry_interval_seconds: 0 },
  grantFor,
  runtime,
  ensureBridge,
  bridgeInitiallyReady = true,
} = {}) {
  const requests = [];
  const session = {
    requestContext: () => ({ provider: 'octo-g7', model }),
    deriveMessages: () => messages,
  };
  const channel = {
    base_url: 'https://provider.example',
    proxy: false,
    default_protocol: 'openai-chat-completions',
    custom_header: [{ header_key: 'X-Test', header_value: 'yes' }],
  };
  const store = {
    groupGet: (id) => {
      assert.equal(id, 7);
      return { mode: groupMode, relay_config: relayConfig, items: groupItems };
    },
    channelGrantGet: (id) => {
      if (grantFor) return grantFor(id);
      assert.equal(id, 4);
      if (!hasGrant) return null;
      return { channel, model: { name: 'paint', protocol_override: protocolOverride }, key: { key: 'secret' }, protocols: protocol };
    },
    settingGet: () => '',
  };
  const attachments = {
    readImageRequest: async (ref, target, signal) => {
      assert.equal(ref, imageRef);
      assert.equal(target.width, ref.width);
      assert.equal(signal.aborted, false);
      return { data: png, mediaType: 'image/png' };
    },
    saveImage: async (input) => {
      assert.deepEqual(input.data, png);
      assert.equal(input.mediaType, 'image/png');
      return resultRef;
    },
  };
  const bridge = { resolveAttachments: () => attachments, requestImageTarget: (ref) => ({ width: ref.width, height: ref.height }) };
  let activeBridge = bridgeInitiallyReady ? bridge : null;
  const sessions = { get: (id) => id === 'session-1' ? session : undefined };
  const tools = createImageTools({ store, sessions, runtime, getBridge: () => activeBridge, ensureBridge, getAttributionHeaders: () => ({ 'user-agent': 'test-agent' }) });
  return { tools, requests, bridge, setBridgeReady: () => { activeBridge = bridge; } };
}

test('decodes only supported base64 image bytes and rejects URLs', () => {
  assert.equal(decodeImage(png.toString('base64')).mediaType, 'image/png');
  assert.throws(() => decodeImage('https://example.test/image.png'), /valid base64/);
  assert.throws(() => parseImageResponse({ data: [{ url: 'https://example.test/image.png' }] }), /no base64/);
});

test('generation uses the selected grant and returns a durable DSH image block', async (t) => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const { tools } = fixture();
  const result = await tools.generation({ prompt: 'A small blue bird' }, { agent: { id: 'session-1' }, signal: new AbortController().signal });
  assert.equal(request.url, 'https://provider.example/v1/images/generations');
  assert.equal(request.init.headers.get('authorization'), 'Bearer secret');
  assert.equal(request.init.headers.get('x-test'), 'yes');
  assert.equal(request.init.headers.get('user-agent'), 'test-agent');
  assert.deepEqual(JSON.parse(request.init.body), { model: 'gpt-image-1', prompt: 'A small blue bird', n: 1, size: '1024x1024' });
  assert.deepEqual(result.content, [{ type: 'image', attachment: resultRef }]);
});

test('auto image route uses Octopus selection and retries through the runtime picker', async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return calls.length === 1
      ? new Response('temporary failure', { status: 503 })
      : new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const groupItems = [
    { id: 41, available: true, model_name: 'paint-a', channel_name: 'A', key_name: 'primary', channel_grant_id: 4 },
    { id: 42, available: true, model_name: 'paint-b', channel_name: 'B', key_name: 'primary', channel_grant_id: 5 },
  ];
  const picks = [];
  const failures = [];
  const successes = [];
  const runtime = {
    pickGroupItem: (group) => { const item = group.items[picks.length]; picks.push(item.id); return item; },
    recordRouteFailure: (_group, itemId, count) => failures.push([itemId, count]),
    recordRouteSuccess: (_group, itemId) => successes.push(itemId),
  };
  const { tools } = fixture([], {
    model: 'auto', groupItems, groupMode: 'auto',
    relayConfig: { member_max_attempts: 1, member_retry_interval_seconds: 0 }, runtime,
    grantFor: (id) => ({
      channel: { base_url: `https://${id === 4 ? 'a' : 'b'}.example`, proxy: false, channel_proxy: false, custom_header: [] },
      model: { name: `paint-${id === 4 ? 'a' : 'b'}` }, key: { key: `secret-${id}` },
      protocols: PROTOCOL.OpenAIChatCompletion,
    }),
  });
  await tools.generation({ prompt: 'Try the selected group route' }, { agent: { id: 'session-1' }, signal: new AbortController().signal });
  assert.deepEqual(calls, ['https://a.example/v1/images/generations', 'https://b.example/v1/images/generations']);
  assert.deepEqual(picks, [41, 42]);
  assert.deepEqual(failures, [[41, 1]]);
  assert.deepEqual(successes, [42]);
});

test('edit reads latest current-session user image and sends it as multipart bytes', async (t) => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const messages = [
    { role: 'user', content: [{ type: 'image', attachment: { ...imageRef, attachmentId: 'old' } }] },
    { role: 'user', content: [{ type: 'image', attachment: imageRef }] },
  ];
  const { tools } = fixture(messages);
  const result = await tools.edit({ prompt: 'Make it golden' }, { agent: { id: 'session-1' }, signal: new AbortController().signal });
  assert.equal(request.url, 'https://provider.example/v1/images/edits');
  assert.equal(request.init.body.get('prompt'), 'Make it golden');
  assert.equal(request.init.body.get('model'), 'gpt-image-1');
  const upload = request.init.body.get('image');
  assert.equal(upload.type, 'image/png');
  assert.deepEqual(Buffer.from(await upload.arrayBuffer()), png);
  assert.deepEqual(result.content, [{ type: 'image', attachment: resultRef }]);
});

test('edit refuses offloaded images', async () => {
  const offloaded = fixture([{ role: 'user', content: [{ type: 'image', attachment: imageRef, offloaded: true }] }]);
  await assert.rejects(offloaded.tools.edit({ prompt: 'edit' }, { agent: { id: 'session-1' }, signal: new AbortController().signal }), /non-offloaded user image/);
});

test('edit refuses when the current session has no non-offloaded user image', async () => {
  const noUserImage = fixture([
    { role: 'assistant', content: [{ type: 'image', attachment: imageRef }] },
    { role: 'user', content: [{ type: 'text', text: 'Please edit this.' }] },
  ]);
  await assert.rejects(
    noUserImage.tools.edit({ prompt: 'edit' }, { agent: { id: 'session-1' }, signal: new AbortController().signal }),
    /recent, non-offloaded user image in this session/,
  );
});

test('image generation refuses non-OpenAI routes before calling the provider', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const { tools } = fixture([], { protocolOverride: 'google-gemini' });
  await assert.rejects(
    tools.generation({ prompt: 'A small blue bird' }, { agent: { id: 'session-1' }, signal: new AbortController().signal }),
    /only supported for OpenAI Chat or Responses routes/,
  );
  assert.equal(fetchCalls, 0);
});

test('image generation reports a clear error when the selected member has no grant', async () => {
  const { tools } = fixture([], { hasGrant: false, protocolOverride: 'openai-chat-completions' });
  await assert.rejects(
    tools.generation({ prompt: 'A small blue bird' }, { agent: { id: 'session-1' }, signal: new AbortController().signal }),
    /selected Octo Gateway model has no usable channel grant/i,
  );
});

test('image generation waits for the DSH bridge before calling the provider', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  let resolveBridge;
  const bridgeReady = new Promise((resolve) => { resolveBridge = resolve; });
  const { tools, bridge, setBridgeReady } = fixture([], {
    ensureBridge: () => bridgeReady,
    bridgeInitiallyReady: false,
  });
  const completion = tools.generation(
    { prompt: 'A small blue bird' },
    { agent: { id: 'session-1' }, signal: new AbortController().signal },
  ).then(() => null, (error) => error);

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls, 0);
  setBridgeReady();
  resolveBridge(bridge);
  assert.equal(await completion, null);
  assert.equal(fetchCalls, 1);
});

test('image generation propagates caller cancellation to the provider request', async (t) => {
  const originalFetch = globalThis.fetch;
  let receivedSignal;
  globalThis.fetch = async (_url, init) => {
    receivedSignal = init.signal;
    return new Promise((_resolve, reject) => {
      const onAbort = () => reject(init.signal.reason || new Error('aborted'));
      if (init.signal.aborted) onAbort();
      else init.signal.addEventListener('abort', onAbort, { once: true });
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const controller = new AbortController();
  const { tools } = fixture();
  const completion = tools.generation(
    { prompt: 'A small blue bird' },
    { agent: { id: 'session-1' }, signal: controller.signal },
  ).then(() => null, (error) => error);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(receivedSignal, controller.signal);
  controller.abort(new Error('caller cancelled image request'));
  assert.equal((await completion)?.message, 'caller cancelled image request');
});

test('image response JSON is bounded while streaming and cancels an oversized body', async (t) => {
  const originalFetch = globalThis.fetch;
  let canceled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(Math.ceil(20 * 1024 * 1024 * 4 / 3) + 64 * 1024 + 1)); },
    cancel() { canceled = true; },
  }), { status: 200 });
  t.after(() => { globalThis.fetch = originalFetch; });
  const { tools } = fixture();
  await assert.rejects(
    tools.generation({ prompt: 'A small blue bird' }, { agent: { id: 'session-1' }, signal: new AbortController().signal }),
    /response exceeded the size limit/,
  );
  assert.equal(canceled, true);
});
