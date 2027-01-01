import { readFileSync } from 'node:fs';
import { createStore } from './store.js';
import { createModelCatalogService } from './model-catalog.js';
import { createModelSync } from './model-sync.js';
import { createRuntimeManager } from './router.js';
import { SETTING_KEY } from './constants.js';
import { createFailureArchive } from './failure-archive.js';
import { createOctopusAdapter, groupProviderId } from './adapter.js';
import { createHttpHandler, protectHttpHandler } from './http.js';
import { createPriceCache } from './pricecache.js';
import { createDshBridge } from './dsh.js';
import { getChannelBalanceMonitor } from './balance.js';
import { deleteLegacyXingchiLoginRecords } from './legacy-xingchi-credential-cleanup.js';
import { createBalanceTokenStore } from './balance-token.js';
import { createImageTools } from './image-tools.js';
import { createChannelLimiter } from './channel-limiter.js';
import { registerSessionHandoffSkillContext } from './session-handoff-skills.js';
import { registerSessionHandoff } from './session-handoff.js';

export const name = 'octopus';
export const inject = [
  'webServer',
  'llm',
  'connection',
  'systemPrompt',
  'sessions',
  'sessionController',
  'tokenMeter',
  'workspaceRegistry',
  'workingDirectory',
  'sessionTitle',
  'fs',
];

const groupNameCollator = new Intl.Collator('zh-CN-u-co-pinyin', { sensitivity: 'base', numeric: true });
const startsWithHan = /^\p{Script=Han}/u;

export function providerIdsInDisplayOrder(groups) {
  return groups
    .toSorted((a, b) => {
      const scriptOrder = Number(startsWithHan.test(a.name)) - Number(startsWithHan.test(b.name));
      return scriptOrder || groupNameCollator.compare(a.name, b.name);
    })
    .map((group) => groupProviderId(group.id));
}

export function apply(ctx) {
  const disposers = [];
  ctx.effect(() => async () => {
    for (const dispose of disposers.reverse()) {
      try {
        await dispose();
      } catch {}
    }
  });

  const store = createStore();
  disposers.push(() => store.close());
  const sessionHandoffSkillText = {
    sessionHandoff: readFileSync(new URL('./skills/session-handoff.md', import.meta.url), 'utf8'),
    fixedTaskSubsession: readFileSync(new URL('./skills/fixed-task-subsession.md', import.meta.url), 'utf8'),
  };
  disposers.push(registerSessionHandoffSkillContext(ctx, store, sessionHandoffSkillText));
  disposers.push(registerSessionHandoff(ctx, store));
  const channelLimiter = createChannelLimiter();
  disposers.push(() => channelLimiter.close());
  const archiveFailure = createFailureArchive({
    retentionDays: store.settingGet(SETTING_KEY.FailureArchiveRetentionDays),
    getSecrets(entry) {
      const ids = new Set([entry.target_channel_id, ...(entry.retry_errors || []).map(error => error.target_channel_id)]);
      const secrets = [];
      for (const id of ids) {
        if (!id) continue;
        try {
          const channel = store.channelDetailGet(id);
          secrets.push(...channel.keys.map(key => key.key), ...(channel.custom_header || []).map(header => header.header_value));
        } catch {}
      }
      return secrets;
    },
  });
  archiveFailure.cleanup();
  const archiveCleanupTimer = setInterval(() => archiveFailure.cleanup(), 60 * 60 * 1000);
  archiveCleanupTimer.unref?.();
  disposers.push(() => clearInterval(archiveCleanupTimer));
  const runtime = createRuntimeManager({
    logRetentionLimit: store.settingGet(SETTING_KEY.LogRetentionLimit),
    logHistory: store.logHistory,
    archiveFailure,
  });
  const credentials = ctx.get('credentials');
  void deleteLegacyXingchiLoginRecords(credentials).then(({ deleted, failed }) => {
    if (deleted) console.info(`[octopus] removed ${deleted} legacy sign-in credential record(s)`);
    if (failed) console.warn(`[octopus] failed to remove ${failed} legacy sign-in credential record(s)`);
  }).catch(() => console.warn('[octopus] legacy sign-in credential cleanup failed'));
  const balanceTokens = createBalanceTokenStore({ credentials });
  const channelBalances = getChannelBalanceMonitor(store, {
    channelLimiter,
    resolveAccessToken: (id, url) => balanceTokens.resolve(id, url),
  });
  void channelBalances.refreshOnStartup();

  let dshBridge = null;
  const bridgeReady = createDshBridge(ctx)
    .then((bridge) => {
      dshBridge = bridge;
      return bridge;
    })
    .catch(() => null);

  const getAttributionHeaders = () => {
    try {
      return dshBridge ? dshBridge.attributionHeaders() : { 'user-agent': 'deepseek-harness-octopus/1.0.0' };
    } catch {
      return { 'user-agent': 'deepseek-harness-octopus/1.0.0' };
    }
  };

  const priceCache = createPriceCache({ store, getAttributionHeaders });
  priceCache.start();

  const adapter = createOctopusAdapter({
    store,
    runtime,
    channelLimiter,
    getAttributionHeaders,
    getBridge: () => dshBridge,
    ensureBridge: () => bridgeReady,
  });
  disposers.push(() => adapter.dispose());
  // One provider route per group; registerAdapter rejects an empty route list, so zero groups means no registration.
  let registration = null;
  const syncProviders = () => {
    const providers = providerIdsInDisplayOrder(store.groupList());
    if (providers.length === 0) {
      registration?.();
      registration = null;
    } else if (registration) {
      registration.replace(providers);
    } else {
      registration = ctx.llm.registerAdapter(providers, adapter);
    }
    return providers;
  };
  syncProviders();
  disposers.push(() => registration?.());

  // Selectors cache each provider's listing and reload listModels() only on this event.
  const onCatalogChanged = () => {
    try {
      for (const provider of syncProviders()) ctx.emit('llm/models-updated', provider);
    } catch (err) {
      console.warn('[octopus] provider sync failed:', err?.message || err);
    }
  };
  void bridgeReady.then((bridge) => {
    if (bridge) onCatalogChanged();
  });

  const modelCatalog = createModelCatalogService({ store, getAttributionHeaders, channelLimiter });
  const modelSync = createModelSync({ store, modelCatalog, priceCache, onCatalogChanged });
  const startupTimer = setTimeout(() => {
    void modelSync.refreshDailyOnStartup().then(result => {
      if (!result.success) console.warn('[octopus] startup model sync incomplete:', result.warnings?.join('; '));
    });
  }, 1500);
  startupTimer.unref?.();
  disposers.push(() => { clearTimeout(startupTimer); return modelSync.stop(); });
  const httpHandler = createHttpHandler({
    modelSync,
    modelCatalog,
    balanceTokens,
    store,
    runtime,
    archiveFailure,
    priceCache,
    getAttributionHeaders,
    channelLimiter,
    onCatalogChanged,
  });

  const unregisterRoute = ctx.webServer.register({
    kind: 'prefix',
    path: '/__dsh-octopus',
    auth: 'required',
    handler: protectHttpHandler((req, res) =>
      ctx.waterfall('connection/request', req, res, () => httpHandler(req, res))),
  });
  disposers.push(() => {
    unregisterRoute?.();
    httpHandler.closeAllStreams?.();
  });

  const tools = ctx.get('tools');
  if (tools?.register) {
    const imageTools = createImageTools({
      store,
      sessions: ctx.get('sessions'),
      runtime,
      channelLimiter,
      getAttributionHeaders,
      getBridge: () => dshBridge,
      ensureBridge: () => bridgeReady,
    });
    const imageOutput = {
      schema: {
        type: 'object',
        properties: {
          images: { type: 'array', items: { type: 'object' } },
          model: { type: 'string' },
        },
        required: ['images', 'model'],
        additionalProperties: false,
      },
      render: (_args, value) => (value?.images || []).map((attachment) => ({ type: 'image', attachment })),
    };
    const imageParameters = {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 32000, description: 'Image generation or edit instruction.' },
        model: { type: 'string', description: 'Optional upstream image model; defaults to gpt-image-1.' },
        size: { type: 'string', enum: ['1024x1024', '1024x1536', '1536x1024'], description: 'Requested output size.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    };
    for (const [name, description, execute] of [
      ['octopus_image_generation', 'Generate an image through the OpenAI-compatible image endpoint of the currently selected Octopus model route. Returns a durable DSH image attachment.', imageTools.generation],
      ['octopus_image_edit', 'Edit the latest non-offloaded user image in the current DSH session through the selected Octopus route. Never downloads image URLs; returns a durable DSH image attachment.', imageTools.edit],
    ]) {
      const unregisterImageTool = tools.register({
        name,
        description,
        parameters: imageParameters,
        output: imageOutput,
        async execute(args, exec) {
          const result = await execute(args, exec);
          return { images: result.content.map((block) => block.attachment), model: result.details };
        },
      });
      disposers.push(() => unregisterImageTool?.());
    }
    const unregisterTool = tools.register({
      name: 'octopus_gateway',
      description:
        'Inspect or control local Octopus LLM gateway groups (list groups or switch the active member).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'switch'],
            description: 'Operation to perform: status or switch.',
          },
          group: {
            type: 'string',
            description: 'Target group name (required for switch; optional filter for status).',
          },
          item_id: {
            type: 'number',
            description: 'Group member item_id (used with action="switch" in manual mode, or pinned_item_id in failover mode).',
          },
        },
        required: ['action'],
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
      },
      async execute({ action, group, item_id }) {
        if (action === 'status') {
          const groups = store.groupList().map((g) => runtime.formatGroupResponse(g));
          const filtered = group ? groups.filter((g) => g.name === group) : groups;
          return JSON.stringify(filtered, null, 2);
        }
        if (action === 'switch') {
          if (!group) throw new Error('group is required for switch');
          const g = store.groupGetByName(group);
          const patch =
            g.mode === 'manual'
              ? { active_item_id: Number(item_id) || 0 }
              : { pinned_item_id: Number(item_id) || 0 };
          const { group: updated } = store.groupUpdate(g.id, patch);
          runtime.publishGroupChanged(updated);
          return JSON.stringify(runtime.formatGroupResponse(updated), null, 2);
        }
        throw new Error(`Unsupported action: ${action}`);
      },
    });
    disposers.push(() => unregisterTool?.());
  }
}
