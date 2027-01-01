import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL, WIRE_PROTOCOL } from '../lib/constants.js';
import { buildUpstreamRequest, fetchUpstreamModels, streamProtocolResponse } from '../lib/upstream.js';

function channel() {
  return {
    base_url: 'https://generativelanguage.googleapis.com',
    default_protocol: WIRE_PROTOCOL.GoogleGemini,
    custom_header: [{ header_key: 'x-fixture', header_value: 'yes' }],
  };
}

function sse(events) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

test('Gemini request maps canonical messages, tools, and API key to generateContent wire format', () => {
  const request = buildUpstreamRequest(channel(), 'key +/?', PROTOCOL.GoogleGemini, {
    system: 'system rules',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', mediaType: 'image/jpeg', data: 'AQID' }] },
      { role: 'assistant', content: [
        { type: 'text', text: 'checking' },
        { type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{"id":7}' },
      ] },
      { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'found' }] },
    ],
    tools: [{ name: 'lookup', description: 'Look up item', parameters: { type: 'object', properties: { id: { type: 'integer' } } } }],
    maxTokens: 222,
    temperature: 0.25,
  }, 'gemini-2.5-pro');

  const url = new URL(request.url);
  assert.equal(url.pathname, '/v1beta/models/gemini-2.5-pro:streamGenerateContent');
  assert.equal(url.searchParams.get('alt'), 'sse');
  assert.equal(url.searchParams.get('key'), 'key +/?');
  assert.equal(new Headers(request.headers).get('x-fixture'), 'yes');
  assert.equal(new Headers(request.headers).get('authorization'), null);
  assert.equal(request.body.systemInstruction.parts[0].text, 'system rules');
  assert.deepEqual(request.body.contents[0].parts, [
    { text: 'look' },
    { inlineData: { mimeType: 'image/jpeg', data: 'AQID' } },
  ]);
  assert.equal(request.body.contents[1].role, 'model');
  assert.deepEqual(request.body.contents[1].parts[1].functionCall, { name: 'lookup', args: { id: 7 } });
  assert.deepEqual(request.body.contents[2].parts[0].functionResponse, { name: 'lookup', response: { content: 'found' } });
  assert.equal(request.body.tools[0].functionDeclarations[0].name, 'lookup');
  assert.equal(request.body.generationConfig.maxOutputTokens, 222);
  assert.equal(request.body.generationConfig.temperature, 0.25);
});

test('Gemini non-stream request uses generateContent without the SSE query', () => {
  const request = buildUpstreamRequest(channel(), 'fixture', PROTOCOL.GoogleGemini, {
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }, 'gemini-flash', { nonStream: true });
  const url = new URL(request.url);
  assert.equal(url.pathname, '/v1beta/models/gemini-flash:generateContent');
  assert.equal(url.searchParams.get('key'), 'fixture');
  assert.equal(url.searchParams.has('alt'), false);
});

test('Gemini request treats param_override stream as transport mode, not a body field', () => {
  const streaming = buildUpstreamRequest({ ...channel(), param_override: '{"stream":true}' }, 'fixture', PROTOCOL.GoogleGemini, {
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }, 'gemini-flash');
  const nonStreaming = buildUpstreamRequest({ ...channel(), param_override: '{"stream":false}' }, 'fixture', PROTOCOL.GoogleGemini, {
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }, 'gemini-flash');
  assert.equal('stream' in streaming.body, false);
  assert.equal('stream' in nonStreaming.body, false);
  assert.match(streaming.url, /:streamGenerateContent\?/);
  assert.match(nonStreaming.url, /:generateContent\?/);
});

test('Gemini discovery uses only the selected endpoint, filters non-generation models, and keeps protocol bit', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ models: [
      { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    ] });
  });
  const mixedChannel = { ...channel(), default_protocol: WIRE_PROTOCOL.OpenAIChat };
  const models = await fetchUpstreamModels(mixedChannel, 'discovery key+/', '', '', {}, WIRE_PROTOCOL.GoogleGemini);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/v1beta/models');
  assert.equal(url.searchParams.get('key'), 'discovery key+/');
  assert.equal(new Headers(calls[0].init.headers).get('x-fixture'), 'yes');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), null);
  assert.deepEqual(models.map((model) => model.name), ['gemini-2.5-pro']);
  assert.equal(models[0].protocols, PROTOCOL.GoogleGemini);
});

test('Gemini discovery is not called for a non-Gemini discovery selection', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return Response.json({ data: [{ id: 'chat-model' }] });
  });
  const models = await fetchUpstreamModels({ ...channel(), default_protocol: WIRE_PROTOCOL.OpenAIChat }, 'fixture', '', '', {}, WIRE_PROTOCOL.OpenAIChat);
  assert.equal(calls.some(url => url.includes('/v1beta/models?')), false);
  assert.equal(models.some(model => model.name === 'chat-model'), true);
});

test('Gemini SSE maps text, function calls, usage and finish reason to canonical chunks', async () => {
  const chunks = [];
  for await (const chunk of streamProtocolResponse({
    response: sse([
      { candidates: [{ content: { role: 'model', parts: [{ text: 'Hello ' }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'there.' }, { functionCall: { name: 'lookup', args: { q: 'x' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 } },
    ]),
    protocol: PROTOCOL.GoogleGemini,
  })) chunks.push(chunk);
  assert.equal(chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join(''), 'Hello there.');
  assert.deepEqual(chunks.find((chunk) => chunk.type === 'block-end' && chunk.block?.type === 'tool-call')?.block, {
    type: 'tool-call', id: 'lookup-0', name: 'lookup', arguments: '{"q":"x"}',
  });
  assert.deepEqual(chunks.find((chunk) => chunk.type === 'usage').usage, {
    inputTokens: 11, outputTokens: 7, totalTokens: 18,
  });
  assert.equal(chunks.at(-1).reason.kind, 'tool-calls');
});

test('Gemini SSE keeps distinct same-name function calls separate', async () => {
  const chunks = [];
  for await (const chunk of streamProtocolResponse({
    response: sse([{ candidates: [{ content: { role: 'model', parts: [
      { functionCall: { id: 'call-a', name: 'lookup', args: { id: 1 } } },
      { functionCall: { id: 'call-b', name: 'lookup', args: { id: 2 } } },
    ] }, finishReason: 'STOP' }] }]),
    protocol: PROTOCOL.GoogleGemini,
  })) chunks.push(chunk);
  const calls = chunks.filter(chunk => chunk.type === 'block-end' && chunk.block?.type === 'tool-call').map(chunk => chunk.block);
  assert.deepEqual(calls.map(call => [call.id, call.name, call.arguments]), [
    ['call-a', 'lookup', '{"id":1}'],
    ['call-b', 'lookup', '{"id":2}'],
  ]);
});

test('Gemini SSE errors become canonical failures and abort cancels the reader', async () => {
  await assert.rejects(
    (async () => {
      for await (const _chunk of streamProtocolResponse({
        response: sse([{ error: { message: 'quota denied', status: 'RESOURCE_EXHAUSTED' } }]),
        protocol: PROTOCOL.GoogleGemini,
      })) {}
    })(),
    error => error.message === 'quota denied' && error.type === 'RESOURCE_EXHAUSTED',
  );

  let cancelled = false;
  const controller = new AbortController();
  const response = new Response(new ReadableStream({
    start(stream) { stream.enqueue(new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"one"}]}}]}\n\n')); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'text/event-stream' } });
  const iterator = streamProtocolResponse({ response, protocol: PROTOCOL.GoogleGemini, signal: controller.signal })[Symbol.asyncIterator]();
  await iterator.next();
  await iterator.next();
  controller.abort(new Error('fixture abort'));
  await assert.rejects(iterator.next(), /fixture abort/);
  assert.equal(cancelled, true);
});

test('Gemini discovery reports HTTP errors without trying a different provider endpoint', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return new Response('denied', { status: 401 });
  });
  await assert.rejects(fetchUpstreamModels(channel(), 'fixture', '', '', {}), /HTTP 401/);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/v1beta\/models\?/);
});
