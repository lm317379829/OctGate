import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createHttpHandler, protectHttpHandler } from '../lib/http.js';
import { createStore } from '../lib/store.js';
import { createRuntimeManager } from '../lib/router.js';
import { createFailureArchive } from '../lib/failure-archive.js';
import { createBalanceTokenStore } from '../lib/balance-token.js';
import { groupProviderId, parseGroupProvider } from '../lib/adapter.js';

function response() {
  const res = new EventEmitter();
  return Object.assign(res, {
    headers: {}, writableEnded: false,
    setHeader(key, value) { this.headers[key] = value; },
    end(body) { this.body = body; this.writableEnded = true; this.emit('finish'); },
  });
}

test('package and DSH patch use the independent Octo Gateway identity', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.equal(manifest.name, 'dsh-octo-gateway');
  assert.equal(manifest.version, '1.2.2');
  assert.match(patch, /id:\s*octo-gateway/);
  assert.match(patch, /name:\s*['"]?dsh-octo-gateway/);
});

test('provider IDs and Host registrations use the independent runtime namespace', async () => {
  assert.equal(groupProviderId(7), 'octo-g7');
  assert.equal(parseGroupProvider('octo-g7'), 7);
  const source = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8');
  assert.match(source, /export const name = 'octo-gateway'/);
  assert.match(source, /path: '\/__dsh-octo-gateway'/);
  assert.match(source, /name:\s*'octo_gateway'/);
  assert.match(source, /'octo_image_generation'/);
  assert.match(source, /'octo_image_edit'/);
  assert.doesNotMatch(source, /legacy-xingchi-credential-cleanup|deleteLegacyXingchiLoginRecords/);
});

test('candidate root styles use only the new DOM identity', () => {
  const css = readFileSync(new URL('../web/src/globals.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-octo-gateway-candidate\]/);
  assert.doesNotMatch(css, /\[data-octopus-candidate\]/);
});

test('new database and failure archive leave old plugin sentinel files unchanged', () => {
  const root = mkdtempSync(join(tmpdir(), 'octo-identity-'));
  const previousHome = process.env.DSH_HOME;
  const oldDb = join(root, 'octopus', 'octopus.db');
  const oldFailures = join(root, 'octopus', 'failures');
  const oldArchive = join(oldFailures, `${new Date().toISOString().slice(0, 10)}.jsonl`);
  try {
    process.env.DSH_HOME = root;
    mkdirSync(oldFailures, { recursive: true });
    const oldDatabase = new DatabaseSync(oldDb);
    oldDatabase.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('old database sentinel')");
    oldDatabase.close();
    writeFileSync(oldArchive, 'old archive sentinel\n');
    const oldDbBefore = statSync(oldDb);
    const oldArchiveBefore = readFileSync(oldArchive);

    const store = createStore();
    store.close();
    const archive = createFailureArchive();
    archive({ id: 'new-failure', status: 'failed', error: 'fixture failure' });

    const oldDbAfter = statSync(oldDb);
    assert.equal(oldDbAfter.size, oldDbBefore.size);
    assert.equal(oldDbAfter.mtimeMs, oldDbBefore.mtimeMs);
    assert.deepEqual(readFileSync(oldArchive), oldArchiveBefore);
    assert.ok(existsSync(join(root, 'octo-gateway', 'octo.db')));
    assert.ok(existsSync(join(root, 'octo-gateway', 'failures', oldArchive.split(/[\\/]/).at(-1))));
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('balance tokens use only the new credential key and never enumerate old records', async () => {
  const reads = [];
  let enumerations = 0;
  let deletions = 0;
  const credentials = {
    async readRecord(key) { reads.push(key); return undefined; },
    async modifyRecord(key) { reads.push(key); },
    async deleteRecord(key) { reads.push(key); },
    async listRecords() { enumerations += 1; return []; },
  };
  const tokens = createBalanceTokenStore({ credentials });
  await tokens.status(7, 'https://balance.example/v1');
  assert.deepEqual(reads, ['octo-gateway/balance-token-7']);
  assert.equal(enumerations, 0);
  assert.equal(deletions, 0);
});

test('only the new HTTP prefix reaches the new handler', async () => {
  const store = createStore(':memory:');
  const raw = createHttpHandler({ store, runtime: createRuntimeManager() });
  const handler = protectHttpHandler(raw);
  const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal };
  try {
    for (const [prefix, expected] of [['/__dsh-octo-gateway', 200], ['/__dsh-octopus', 404]]) {
      const res = response();
      await handler({ method: 'GET', url: `${prefix}/api/v1/health`, headers: {} }, res, peer);
      assert.equal(res.statusCode, expected, prefix);
    }
  } finally {
    raw.closeAllStreams();
    store.close();
  }
});
