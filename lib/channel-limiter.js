function normalizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.floor(n));
}

function capacityError(reason) {
  const error = reason instanceof Error ? reason : new Error(String(reason || 'channel capacity wait cancelled'));
  error.localCapacityFailure = true;
  return error;
}

export function createChannelLimiter() {
  const states = new Map();
  const configuredLimits = new Map();
  let closed = false;
  const disabled = new Set();

  function stateFor(channelId, initialLimit = 0) {
    const key = String(channelId);
    let state = states.get(key);
    if (!state) {
      state = { key, limit: configuredLimits.has(key) ? configuredLimits.get(key) : normalizeLimit(initialLimit), active: 0, waiters: [] };
      states.set(key, state);
    }
    return state;
  }

  function discardState(state) {
    if (state.active === 0 && state.waiters.length === 0) states.delete(state.key);
  }

  function makeRelease(state) {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      state.active = Math.max(0, state.active - 1);
      pump(state);
      discardState(state);
    };
  }

  function pump(state) {
    while (state.waiters.length > 0 && (state.limit === 0 || state.active < state.limit)) {
      const waiter = state.waiters.shift();
      waiter.signal?.removeEventListener('abort', waiter.onAbort);
      if (waiter.signal?.aborted) {
        waiter.reject(waiter.signal.reason || new Error('channel capacity wait cancelled'));
        continue;
      }
      state.active += 1;
      waiter.resolve(makeRelease(state));
    }
    discardState(state);
  }

  function acquire(channelId, limit, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason || new Error('channel capacity wait cancelled'));
    if (closed) return Promise.reject(capacityError('channel limiter closed'));
    const state = stateFor(channelId, limit);
    if (disabled.has(state.key)) return Promise.reject(capacityError('channel disabled or deleted'));
    if (!configuredLimits.has(state.key)) state.limit = normalizeLimit(limit);
    if (state.waiters.length === 0 && (state.limit === 0 || state.active < state.limit)) {
      state.active += 1;
      return Promise.resolve(makeRelease(state));
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, onAbort: null };
      waiter.onAbort = () => {
        const index = state.waiters.indexOf(waiter);
        if (index >= 0) state.waiters.splice(index, 1);
        signal?.removeEventListener('abort', waiter.onAbort);
        reject(signal.reason || new Error('channel capacity wait cancelled'));
        discardState(state);
      };
      state.waiters.push(waiter);
      signal?.addEventListener('abort', waiter.onAbort, { once: true });
      pump(state);
    });
  }

  function setLimit(channelId, limit) {
    const key = String(channelId);
    const normalized = normalizeLimit(limit);
    configuredLimits.set(key, normalized);
    const state = states.get(key);
    if (!state) return;
    state.limit = normalized;
    pump(state);
  }

  function getLimit(channelId) {
    const key = String(channelId);
    return configuredLimits.get(key) ?? states.get(key)?.limit ?? 0;
  }

  function setChannelEnabled(channelId, enabled) {
    const key = String(channelId);
    if (enabled) {
      disabled.delete(key);
      return;
    }
    disabled.add(key);
    cancelWaiters(key);
  }

  function cancelWaiters(channelId, reason) {
    const state = states.get(String(channelId));
    if (!state) return;
    const error = capacityError(reason || new Error('channel disabled or deleted'));
    for (const waiter of state.waiters.splice(0)) {
      waiter.signal?.removeEventListener('abort', waiter.onAbort);
      waiter.reject(error);
    }
    discardState(state);
  }

  function close() {
    closed = true;
    for (const key of states.keys()) cancelWaiters(key, 'channel limiter closed');
  }

  return { acquire, setLimit, getLimit, setChannelEnabled, cancelWaiters, close };
}

export function channelLimiterKey(channel = {}) {
  const id = Number(channel.id);
  if (Number.isSafeInteger(id) && id > 0) return id;
  let base = String(channel.base_url || '').trim();
  try {
    const url = new URL(base);
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    base = url.href.replace(/\/$/, '');
  } catch {
    base = base.split(/[?#]/, 1)[0].replace(/\/+$/, '').toLowerCase();
  }
  const name = String(channel.name || '').trim().toLowerCase();
  return `draft:${JSON.stringify([name, base])}`;
}

export function readChannelLimit(store, channel) {
  if (channel?.id && store?.channelGet) {
    try { channel = store.channelGet(channel.id); }
    catch { throw capacityError('channel disabled or deleted'); }
  }
  if (channel?.enabled === false) throw capacityError('channel disabled or deleted');
  return channel?.max_concurrent_requests;
}
