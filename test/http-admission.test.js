import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createHttpHandler, protectHttpHandler } from '../lib/http.js';
import { createStore } from '../lib/store.js';
import { createRuntimeManager } from '../lib/router.js';

function response() {
  const res = new EventEmitter();
  return Object.assign(res, {
    headers: {}, chunks: [], writableEnded: false,
    setHeader(key, value) { this.headers[key] = value; },
    writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers); },
    write(chunk) { this.chunks.push(chunk); },
    end(body) { this.body = body; this.writableEnded = true; this.emit('finish'); },
  });
}
const owner = signal => ({ principal: { kind: 'owner' }, signal });

test('the registered HTTP handler accepts an owner peer already authenticated by DSH', async () => {
  const store = createStore(':memory:');
  const raw = createHttpHandler({ store, runtime: createRuntimeManager() });
  try {
    const handler = protectHttpHandler(raw);
    const peer = owner(new AbortController().signal);
    for (const path of ['channel/stats', 'group/list']) {
      const req = { method: 'GET', url: '/__dsh-octo-gateway/api/v1/' + path, headers: {} };
      const res = response();
      await handler(req, res, peer);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(JSON.parse(res.body).data, []);
    }
  } finally { raw.closeAllStreams(); store.close(); }
});

test('host admission refuses every route before body transfer or business dispatch', async () => {
  const routes = [
    ['GET', 'health'], ['GET', 'version'], ['GET', 'channel/detail/1'],
    ['POST', 'channel/create'], ['POST', 'channel/balance'], ['POST', 'channel/balance-token'],
    ['GET', 'setting/export'], ['POST', 'setting/import'],
    ['DELETE', 'log/clear'], ['GET', 'log/overview/stream'], ['GET', 'group/events'],
  ];
  for (const [peer, rejection] of [
    [undefined, 401],
    [{ principal: { kind: 'viewer' }, signal: new AbortController().signal }, 403],
    [owner(AbortSignal.abort()), 403],
    [owner(undefined), 403],
  ]) {
    let dispatched = 0;
    const handler = protectHttpHandler(() => { dispatched++; });
    for (const [method, path] of routes) {
      const req = { method, url: '/__dsh-octo-gateway/api/v1/' + path, headers: { cookie: 'fixture' }, on() { throw Error('Body was read'); } };
      const res = response();
      await handler(req, res, peer);
      assert.equal(res.statusCode, rejection);
      assert.equal(JSON.parse(res.body).message, rejection === 401 ? 'unauthorized' : 'forbidden');
    }
    assert.equal(dispatched, 0);
  }
});

test('authenticated owners receive real HTTP and SSE responses and scope disposal closes streams', async () => {
  const store = createStore(':memory:');
  const runtime = createRuntimeManager();
  const raw = createHttpHandler({ store, runtime });
  const controller = new AbortController();
  const peer = owner(controller.signal);
  const handler = protectHttpHandler(raw);
  try {
    const req = new EventEmitter();
    Object.assign(req, { method: 'GET', url: '/__dsh-octo-gateway/api/v1/health', headers: {} });
    const health = response();
    await handler(req, health, peer);
    assert.equal(JSON.parse(health.body).data.status, 'ok');
    assert.equal(health.listenerCount('close'), 0);
    req.url = '/__dsh-octo-gateway/api/v1/log/overview/stream';
    const stream = response();
    await handler(req, stream, peer);
    assert.equal(stream.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.ok(stream.chunks[0].includes('event: snapshot'));
    assert.equal(stream.writableEnded, false);
    controller.abort();
    assert.equal(stream.writableEnded, true);
    stream.emit('close');
    assert.equal(stream.listenerCount('finish'), 0);
  } finally { raw.closeAllStreams(); store.close(); }
});

test('removed feature endpoints are not routable', async () => {
  const store = createStore(':memory:');
  const raw = createHttpHandler({ store, runtime: createRuntimeManager() });
  const handler = protectHttpHandler(raw);
  const peer = owner(new AbortController().signal);
  try {
    for (const [method, path] of [
      ['POST', 'channel/probe-models'],
      ['POST', 'group/probe/1'],
      ['POST', 'group/probe/1/2'],
      ['POST', 'group/iq/1'],
      ['POST', 'group/iq/1/2'],
      ['GET', 'scheduled-probe/list'],
      ['POST', 'scheduled-probe/create'],
      ['GET', 'channel/xingchi-login?channel_id=1'],
      ['POST', 'channel/xingchi-login'],
    ]) {
      const req = { method, url: '/__dsh-octo-gateway/api/v1/' + path, headers: {} };
      const res = response();
      await handler(req, res, peer);
      assert.equal(res.statusCode, 404, `${method} ${path} should be removed`);
    }
  } finally { raw.closeAllStreams(); store.close(); }
});

test('capability preview reads only selected available grants and never saves the draft', async () => {
  const store = createStore(':memory:');
  const raw = createHttpHandler({ store, runtime: createRuntimeManager() });
  const handler = protectHttpHandler(raw);
  const model = 'preview-model';
  try {
    for (const [name, limit, levels, enabled] of [
      ['larger', 8192, ['low', 'high'], true], ['smaller', 4096, ['low'], true], ['disabled', 512, [], false],
    ]) {
      const channel = store.channelCreate({ name, base_url: `https://${name}.invalid`, enabled,
        models: [model], keys: [{ name: 'key', key: 'not-for-preview' }],
        grants: [{ model_name: model, key_name: 'key', protocols: 2 }],
      });
      store.modelConfigSave({ name: model, channel_id: channel.id, overrides: { maxOutputTokens: limit, reasoningEfforts: levels } });
    }
    const req = Readable.from([Buffer.from(JSON.stringify({ model_name: model,
      channel_grant_ids: store.channelGrantCandidates().filter(grant => grant.available && grant.model_name === model).map(grant => grant.id),
      capability_overrides: { maxOutputTokens: 3072 },
    }))]);
    Object.assign(req, { method: 'POST', url: '/__dsh-octo-gateway/api/v1/group/model-capabilities/preview', headers: {} });
    const res = response();
    await handler(req, res, owner(new AbortController().signal));
    assert.equal(res.statusCode, 200, res.body);
    const { common, effective, members } = JSON.parse(res.body).data;
    assert.deepEqual(common, { maxOutputTokens: 4096, reasoningEfforts: ['low'] });
    assert.deepEqual(effective, { maxOutputTokens: 3072, reasoningEfforts: ['low'] });
    assert.deepEqual(members.map(member => member.channel_name), ['larger', 'smaller']);
    assert.ok(members.every(member => member.automatic && member.automatic_sources));
    assert.equal(members[0].sources.maxOutputTokens.source_type, 'group');
    assert.ok(members[0].sources.reasoningEfforts.source);
    assert.equal(res.body.includes('not-for-preview'), false);
    assert.deepEqual(store.exportAll().group_model_configs, []);
  } finally { raw.closeAllStreams(); store.close(); }
});

test('capability preview rejects empty, duplicate, unavailable and wrong-model grants', async () => {
  const store = createStore(':memory:');
  const raw = createHttpHandler({ store, runtime: createRuntimeManager() });
  const handler = protectHttpHandler(raw);
  try {
    const wanted = store.channelCreate({ name: 'preview-wanted', base_url: 'https://wanted.invalid', models: ['preview-model'],
      keys: [{ name: 'key', key: 'fixture' }], grants: [{ model_name: 'preview-model', key_name: 'key', protocols: 2 }] });
    store.channelCreate({ name: 'preview-disabled', base_url: 'https://disabled.invalid', enabled: false, models: ['other-model'],
      keys: [{ name: 'key', key: 'fixture' }], grants: [{ model_name: 'other-model', key_name: 'key', protocols: 2 }] });
    const availableId = store.channelGrantCandidates().find(grant => grant.channel_id === wanted.id).id;
    const unavailableId = store.channelGrantCandidates().find(grant => grant.model_name === 'other-model').id;
    for (const grantIds of [[], [availableId, availableId], [availableId, unavailableId], [999999]]) {
      const req = Readable.from([Buffer.from(JSON.stringify({ model_name: 'preview-model', channel_grant_ids: grantIds }))]);
      Object.assign(req, { method: 'POST', url: '/__dsh-octo-gateway/api/v1/group/model-capabilities/preview', headers: {} });
      const res = response();
      await handler(req, res, owner(new AbortController().signal));
      assert.equal(res.statusCode, 400, `selection ${JSON.stringify(grantIds)} must be rejected`);
    }
  } finally { raw.closeAllStreams(); store.close(); }
});

test('backup import synchronizes an updated channel limit into the live limiter', async () => {
  const store = createStore(':memory:');
  const { createChannelLimiter } = await import('../lib/channel-limiter.js');
  const channelLimiter = createChannelLimiter();
  const raw = createHttpHandler({ store, runtime: createRuntimeManager(), channelLimiter });
  const handler = protectHttpHandler(raw);
  try {
    const channel = store.channelCreate({ name: 'import-limit', base_url: 'https://import-limit.invalid', max_concurrent_requests: 1 });
    await channelLimiter.acquire(channel.id, 1);
    const dump = store.exportAll();
    dump.channels[0].max_concurrent_requests = 3;
    const req = Readable.from([Buffer.from(JSON.stringify(dump))]);
    Object.assign(req, { method: 'POST', url: '/__dsh-octo-gateway/api/v1/setting/import', headers: { 'content-type': 'application/json' } });
    const res = response();
    await handler(req, res, owner(new AbortController().signal));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(channelLimiter.getLimit(channel.id), 3);
  } finally { raw.closeAllStreams(); channelLimiter.close(); store.close(); }
});

test('registered prefix requires host authentication before the host request waterfall', () => {
  const source = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8');
  assert.match(source, /export const inject\s*=\s*\[[^\]]*['"]connection['"]/);
  assert.match(source, /path: '\/__dsh-octo-gateway',\s*auth: 'required',\s*handler: protectHttpHandler\(\(req, res\) =>\s*ctx\.waterfall\('connection\/request', req, res, \(\) => httpHandler\(req, res\)\)\)/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.engines.dsh, '>=0.2.2-rc.5');
});
