import { randomUUID } from 'node:crypto';
import { groupMemberEntries, parseGroupProvider } from './adapter.js';
import { resolveGrantProtocol, upstreamFetch } from './upstream.js';
import { PROTOCOL, SETTING_KEY } from './constants.js';
import { channelLimiterKey } from './channel-limiter.js';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PROVIDER_JSON_BYTES = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 64 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function toolError(message) {
  const error = new Error(message);
  error.code = 'INVALID_REQUEST';
  return error;
}

function decodeImage(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8) {
    throw toolError('Image response did not contain valid base64 image data');
  }
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '')) {
    throw toolError('Image response did not contain valid base64 image data');
  }
  let mediaType = '';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) mediaType = 'image/png';
  else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mediaType = 'image/jpeg';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') mediaType = 'image/webp';
  if (!IMAGE_TYPES.has(mediaType)) throw toolError('Image response format is unsupported');
  return { bytes, mediaType };
}

function parseImageResponse(data) {
  const encoded = data?.data?.[0]?.b64_json;
  if (!encoded) throw toolError('Image provider returned no base64 image data');
  return decodeImage(encoded);
}

export function createImageTools({ store, sessions, runtime, channelLimiter, getAttributionHeaders = () => ({}), getBridge = () => null, ensureBridge }) {
  async function readyBridge() {
    const bridge = ensureBridge ? await ensureBridge() : getBridge();
    if (!bridge) throw toolError('Octo Gateway image tools require the DSH attachment service');
    return bridge;
  }

  function sessionFor(exec) {
    const id = exec?.agent?.id;
    if (!id) throw toolError('Image tools require a live DSH session');
    const session = sessions?.get?.(id);
    if (!session) throw toolError('The current DSH session is no longer available');
    return session;
  }

  function targetFor(exec) {
    const context = sessionFor(exec).requestContext?.();
    const provider = context?.provider;
    const model = context?.model;
    const groupId = parseGroupProvider(provider);
    if (!groupId || !model) throw toolError('Image tools require a selected Octo Gateway group and model');
    const group = store.groupGet(groupId);
    const selected = model === 'auto'
      ? null
      : groupMemberEntries(group).find((entry) => entry.id === model || entry.legacyId === model);
    if (model !== 'auto' && !selected) throw toolError('Selected Octo Gateway model is not an available group member');
    return { groupId, pinnedItemId: selected?.item.id || 0, requestedModel: model };
  }

  function routeFor(target) {
    const group = store.groupGet(target.groupId);
    const item = target.pinnedItemId
      ? (group.items || []).find((candidate) => candidate.id === target.pinnedItemId && candidate.available)
      : runtime?.pickGroupItem?.(group);
    if (!item) throw toolError('No available Octo Gateway group member for image generation');
    const grant = store.channelGrantGet(item.channel_grant_id);
    if (!grant?.channel || !grant.model?.name || typeof grant.key?.key !== 'string' || !grant.key.key) {
      const error = toolError('Selected Octo Gateway model has no usable channel grant');
      error.routeItemId = item.id;
      error.routeGroup = group;
      throw error;
    }
    const protocol = resolveGrantProtocol(grant.channel, grant.model, grant.protocols);
    if (protocol !== PROTOCOL.OpenAIChatCompletion && protocol !== PROTOCOL.OpenAIResponse) {
      const error = toolError('Image generation is only supported for OpenAI Chat or Responses routes');
      error.unsupportedRoute = true;
      throw error;
    }
    return { group, item, grant, channel: grant.channel, modelName: grant.model.name };
  }

  async function boundedResponseJson(response, signal) {
    const declaredLength = Number(response.headers?.get?.('content-length') || 0);
    if (declaredLength > MAX_PROVIDER_JSON_BYTES) {
      try { await response.body?.cancel?.(); } catch {}
      throw toolError('Image provider response exceeded the size limit');
    }
    if (!response.body?.getReader) {
      throw toolError('Image provider response does not support bounded streaming');
    }
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        if (signal?.aborted) throw signal.reason || new Error('Aborted');
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_PROVIDER_JSON_BYTES) {
          await reader.cancel('Image provider response exceeded the size limit').catch(() => {});
          throw toolError('Image provider response exceeded the size limit');
        }
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel(error).catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw toolError('Image provider returned invalid JSON'); }
  }

  function maxAttempts(group, pinned) {
    const configured = group.relay_config?.member_max_attempts || 2;
    return pinned || group.mode === 'manual' ? configured : Math.max((group.items || []).length * configured, 3);
  }

  function waitForRetry(group, signal) {
    const ms = Math.max(0, Number(group.relay_config?.member_retry_interval_seconds || 0) * 1000);
    if (!ms) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
      const abort = () => { clearTimeout(timer); reject(signal.reason || new Error('Aborted')); };
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    });
  }

  async function latestSessionImage(exec, signal, bridge) {
    const messages = sessionFor(exec).deriveMessages?.() || [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message?.role !== 'user' || !Array.isArray(message.content)) continue;
      for (let j = message.content.length - 1; j >= 0; j--) {
        const block = message.content[j];
        if (block?.type !== 'image' || block.offloaded === true || !block.attachment) continue;
        const attachments = bridge.resolveAttachments?.();
        if (!attachments?.readImageRequest) throw toolError('Octo Gateway image edit requires the durable attachment service');
        const version = await attachments.readImageRequest(block.attachment, bridge.requestImageTarget(block.attachment), signal);
        return { bytes: Buffer.from(version.data), mediaType: version.mediaType };
      }
    }
    throw toolError('Image edit requires a recent, non-offloaded user image in this session');
  }

  async function saveOutput(result, signal, bridge) {
    const attachments = bridge.resolveAttachments?.();
    if (!attachments?.saveImage) throw toolError('Octo Gateway image tools require the durable attachment service');
    if (signal?.aborted) throw signal.reason || new Error('Aborted');
    const saved = await attachments.saveImage({ data: result.bytes, mediaType: result.mediaType, name: 'octo-gateway-generated-image' });
    if (signal?.aborted) throw signal.reason || new Error('Aborted');
    return [{ type: 'image', attachment: saved }];
  }

  async function request(kind, input, exec) {
    const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt || prompt.length > 32000) throw toolError('prompt is required and must be at most 32000 characters');
    const signal = exec?.signal;
    const bridge = await readyBridge();
    const target = targetFor(exec);
    const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : 'gpt-image-1';
    const editImage = kind === 'edit' ? await latestSessionImage(exec, signal, bridge) : null;
    const initialGroup = store.groupGet(target.groupId);
    const attempts = maxAttempts(initialGroup, target.pinnedItemId);
    let lastFailedItemId = 0;
    let failuresOnItem = 0;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (signal?.aborted) throw signal.reason || new Error('Aborted');
      let route;
      try {
        route = routeFor(target);
      } catch (error) {
        if (error.unsupportedRoute) throw error;
        if (!error.routeItemId) throw error;
        route = { group: error.routeGroup, item: { id: error.routeItemId } };
        lastError = error;
      }
      if (route.grant) {
        const { grant, channel, modelName } = route;
        const base = String(channel.base_url || '').replace(/\/+$/, '');
        const path = kind === 'generate'
          ? (channel.openai_image_generation_path || '/v1/images/generations')
          : (channel.openai_image_edit_path || '/v1/images/edits');
        const url = `${base}${path.startsWith('/') ? '' : '/'}${path}`;
        const headers = new Headers({ Authorization: `Bearer ${grant.key.key}` });
        for (const row of channel.custom_header || []) if (row?.header_key) headers.set(row.header_key, row.header_value ?? '');
        let body;
        if (kind === 'generate') {
          headers.set('content-type', 'application/json');
          body = JSON.stringify({ model, prompt, n: 1, size: input.size || '1024x1024' });
        } else {
          const form = new FormData();
          form.set('model', model); form.set('prompt', prompt); form.set('size', input.size || '1024x1024');
          form.set('image', new Blob([editImage.bytes], { type: editImage.mediaType }), `input-${randomUUID()}.${editImage.mediaType === 'image/jpeg' ? 'jpg' : editImage.mediaType.split('/')[1]}`);
          body = form;
        }
        try {
          const releaseChannel = channelLimiter
            ? await channelLimiter.acquire(channelLimiterKey(channel), channel.max_concurrent_requests, signal)
            : () => {};
          let response;
          try {
            response = await upstreamFetch(url, { method: 'POST', headers, body, signal }, {
              proxy: channel.proxy, channelProxy: channel.channel_proxy, globalProxy: store.settingGet(SETTING_KEY.ProxyURL), attribution: getAttributionHeaders(),
            });
            if (!response.ok) throw new Error(`Image provider request failed (HTTP ${response.status})`);
            const output = parseImageResponse(await boundedResponseJson(response, signal));
            runtime?.recordRouteSuccess?.(route.group, route.item.id);
            const saved = await saveOutput(output, signal, bridge);
            return { content: saved, details: `Image generated with ${modelName}` };
          } finally {
            if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
            releaseChannel();
          }
        } catch (error) {
          if (signal?.aborted || error?.localCapacityFailure) throw signal?.reason || error;
          lastError = error;
        }
      }
      if (signal?.aborted) throw signal.reason || lastError || new Error('Aborted');
      if (lastFailedItemId === route.item.id) failuresOnItem++;
      else { lastFailedItemId = route.item.id; failuresOnItem = 1; }
      runtime?.recordRouteFailure?.(route.group, route.item.id, failuresOnItem);
      if (attempt === attempts) break;
      await waitForRetry(route.group, signal);
    }
    throw lastError || toolError('No available Octo Gateway group member for image generation');
  }

  return {
    generation: (input, exec) => request('generate', input, exec),
    edit: (input, exec) => request('edit', input, exec),
  };
}

export { decodeImage, parseImageResponse };
