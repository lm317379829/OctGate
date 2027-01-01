import assert from 'node:assert/strict';
import test from 'node:test';
import { createOctopusAdapter } from '../lib/adapter.js';
import { createDshBridge } from '../lib/dsh.js';

const IMAGE_LIMIT = 1024 * 1024;

function assertValidTarget(target, expectedWidth, expectedHeight) {
  assert.equal(target.width, expectedWidth);
  assert.equal(target.height, expectedHeight);
  assert.equal(target.maxImageBytes, IMAGE_LIMIT);
  assert.equal(target.imageTargetBytes, IMAGE_LIMIT);
  assert.equal(target.maxBytes, IMAGE_LIMIT);
}

test('image request targets include current DSH byte fields and dimension limits', async () => {
  const bridge = await createDshBridge({ get: () => undefined });

  assertValidTarget(bridge.requestImageTarget({ width: 1920, height: 1080, bytes: 500000 }), 1920, 1080);
  assertValidTarget(bridge.requestImageTarget({ width: 3000, height: 1000, bytes: 2000000 }), 2000, 667);
  assertValidTarget(bridge.requestImageTarget({ width: 1, height: 1, bytes: 100 }), 1, 1);
});

test('adapter image target fallback includes all DSH byte fields', () => {
  const adapter = createOctopusAdapter({
    store: {},
    runtime: {},
    getAttributionHeaders: () => ({}),
    getBridge: () => null,
    ensureBridge: async () => null,
  });
  const target = adapter.imageRequestTarget('octopus-g1', 'model', {
    width: 640,
    height: 480,
    bytes: 12345,
  });

  assert.deepEqual(target, {
    width: 640,
    height: 480,
    maxBytes: 12345,
    maxImageBytes: 12345,
    imageTargetBytes: 12345,
  });
});
