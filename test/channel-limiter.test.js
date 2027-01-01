import assert from 'node:assert/strict';
import test from 'node:test';
const limiterModule = await import('../lib/channel-limiter.js').catch(() => ({}));
const createChannelLimiter = limiterModule.createChannelLimiter;
const channelLimiterKey = limiterModule.channelLimiterKey;

function makeLimiter() {
  assert.equal(typeof createChannelLimiter, 'function', 'createChannelLimiter must be exported');
  return createChannelLimiter();
}

test('channel leases enforce per-channel capacity and keep channels independent', async () => {
  const limiter = makeLimiter();
  const releaseA = await limiter.acquire(11, 1);
  let secondAResolved = false;
  const secondA = limiter.acquire(11, 1).then((release) => {
    secondAResolved = true;
    return release;
  });
  const releaseB = await limiter.acquire(12, 1);
  const releaseUnlimitedA = await limiter.acquire('draft-a', 0);
  const releaseUnlimitedB = await limiter.acquire('draft-a', 0);

  assert.equal(secondAResolved, false);
  releaseUnlimitedA();
  releaseUnlimitedB();
  releaseA();
  const releaseSecondA = await secondA;
  assert.equal(secondAResolved, true);
  releaseSecondA();
  releaseB();
});

test('queued channel leases are granted in FIFO order and release is idempotent', async () => {
  const limiter = makeLimiter();
  const releaseFirst = await limiter.acquire(1, 1);
  const order = [];
  const second = limiter.acquire(1, 1).then((release) => { order.push('second'); return release; });
  const third = limiter.acquire(1, 1).then((release) => { order.push('third'); return release; });

  releaseFirst();
  releaseFirst();
  const releaseSecond = await second;
  assert.deepEqual(order, ['second']);
  releaseSecond();
  const releaseThird = await third;
  assert.deepEqual(order, ['second', 'third']);
  releaseThird();
});

test('aborting a queued channel lease removes only that waiter', async () => {
  const limiter = makeLimiter();
  const releaseFirst = await limiter.acquire(4, 1);
  const controller = new AbortController();
  const aborted = limiter.acquire(4, 1, controller.signal);
  const survivor = limiter.acquire(4, 1);
  controller.abort(new Error('client cancelled'));

  await assert.rejects(aborted, /client cancelled/);
  releaseFirst();
  const releaseSurvivor = await survivor;
  releaseSurvivor();
});

test('lowering a channel limit does not revoke active leases and blocks new work', async () => {
  const limiter = makeLimiter();
  const releaseFirst = await limiter.acquire(7, 2);
  const releaseSecond = await limiter.acquire(7, 2);
  let loweredResolved = false;
  const lowered = limiter.acquire(7, 1).then((release) => {
    loweredResolved = true;
    return release;
  });

  releaseFirst();
  await Promise.resolve();
  assert.equal(loweredResolved, false);
  releaseSecond();
  const releaseLowered = await lowered;
  assert.equal(loweredResolved, true);
  releaseLowered();
});

test('disabling a channel rejects queued waiters without revoking its active lease', async () => {
  const limiter = makeLimiter();
  const releaseActive = await limiter.acquire(9, 1);
  const waiter = limiter.acquire(9, 1);
  limiter.cancelWaiters(9);

  await assert.rejects(waiter, (error) => error?.localCapacityFailure === true);
  releaseActive();
});

test('changing to a finite limit counts requests sent while unlimited', async () => {
  const limiter = makeLimiter();
  const releaseActive = await limiter.acquire(3, 0);
  let admitted = false;
  const next = limiter.acquire(3, 1).then(release => { admitted = true; return release; });
  await Promise.resolve();
  try { assert.equal(admitted, false); } finally {
    releaseActive();
    (await next)();
  }
});

test('raising a persisted limit wakes waiters without a new acquire', async () => {
  const limiter = makeLimiter();
  const releaseActive = await limiter.acquire(3, 1);
  let admitted = false;
  const next = limiter.acquire(3, 1).then(release => { admitted = true; return release; });
  try {
    limiter.setLimit(3, 2);
    await Promise.resolve();
    assert.equal(admitted, true);
  } finally {
    releaseActive();
    (await next)();
  }
});

test('a stale acquire snapshot cannot override a persisted lower limit', async () => {
  const limiter = makeLimiter();
  const releaseFirst = await limiter.acquire(14, 5);
  const releaseSecond = await limiter.acquire(14, 5);
  limiter.setLimit(14, 1);
  let admitted = false;
  const stale = limiter.acquire(14, 5).then(release => { admitted = true; return release; });
  await Promise.resolve();
  try {
    assert.equal(admitted, false);
  } finally {
    releaseFirst();
    await Promise.resolve();
    releaseSecond();
    (await stale)();
  }
});

test('draft discovery uses stable channel identity without exposing credentials', () => {
  assert.equal(typeof channelLimiterKey, 'function');
  assert.equal(channelLimiterKey({ id: 23, name: 'Saved', base_url: 'https://x.test' }), 23);
  assert.equal(
    channelLimiterKey({ name: 'Draft', base_url: 'https://API.example/v1/' }),
    channelLimiterKey({ name: ' draft ', base_url: 'https://api.example/v1' }),
  );
  assert.equal(channelLimiterKey({ name: 'Draft', base_url: 'https://api.example/v1', key: 'secret' }).includes('secret'), false);
});
