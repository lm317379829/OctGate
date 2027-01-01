import { randomUUID } from 'node:crypto';
import { handoffThreshold, resolveGroupSkillPolicy } from './session-handoff-policy.js';

const HANDOFF_TIMEOUT_MS = 30_000;
const SESSION_WAIT_MESSAGES = 50;

function redactSecrets(value, configured = []) {
  if (typeof value !== 'string') return value;
  for (const secret of configured
    .filter((item) => typeof item === 'string' && item.length > 0)
    .sort((a, b) => b.length - a.length)) {
    value = value.split(secret).join('[REDACTED]');
  }
  return value
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|nap)[-_][A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|authorization|password)["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@');
}

function matchesModel(item, model) {
  if (model === 'auto') return true;
  const requested = String(model || '');
  return requested === item.model_name
    || requested === item.display_name
    || requested === `${item.model_name}@${item.channel_name}`;
}

function configuredSecrets(store, provider, model) {
  const match = /^octopus-g(\d+)$/.exec(String(provider || ''));
  if (!match) return [];
  const group = store.groupGet(Number(match[1]));
  const secrets = [];
  for (const item of group?.items || []) {
    if (!item.available || !matchesModel(item, model)) continue;
    const detail = store.channelDetailGet(item.channel_id);
    for (const key of detail?.keys || []) if (typeof key?.key === 'string') secrets.push(key.key);
    for (const header of detail?.custom_header || detail?.headers || []) {
      if (typeof header?.header_value === 'string') secrets.push(header.header_value);
      else if (typeof header?.value === 'string') secrets.push(header.value);
    }
  }
  return secrets;
}

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).slice(-2)}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function assistantStarted(waitValue, afterSeq) {
  if (!waitValue || waitValue.reason === 'timeout') return false;
  return (waitValue.output?.records || []).some((record) => {
    if (!Number.isSafeInteger(record?.event?.seq) || record.event.seq <= afterSeq) return false;
    const type = record.event.type;
    return type === 'assistant/message' || type?.startsWith?.('assistant/');
  });
}

async function sessionCursor(services, sessionId, signal) {
  const state = await services.sessionController.state({ sessionId }, signal);
  if (!Number.isSafeInteger(state?.cursor)) throw new Error(`Session cursor is unavailable for ${sessionId}`);
  return state.cursor;
}

function claimedContent(messages) {
  return (messages || []).flatMap((message) => Array.isArray(message?.content) ? message.content : []);
}

async function chooseHandoffTarget(services, cwd, signal) {
  for (let index = 0; index < 100; index += 1) {
    const name = index === 0 ? 'HANDOFF.md' : `HANDOFF-${timestamp()}-${index}.md`;
    const target = await services.fs.resolve(name, { cwd, signal });
    const info = await services.fs.stat(target, signal);
    if (!info) return target;
  }
  throw new Error('Unable to find a unique handoff path');
}

function handoffInstruction(target) {
  const path = target.displayPath || target.targetKey;
  return [
    `Write a concise handoff file to the exact path ${path}. Do not overwrite any other file.`,
    'Use the packaged session-handoff skill guidance. Include the task goal and acceptance criteria, completed changes, verification performed, concrete next steps, and constraints.',
    'Do not include API keys, cookies, authorization headers, private credentials, or raw secret-bearing tool output.',
    'If you cannot safely write and verify the file, explain that and continue the original task using the claimed input below.',
    'The claimed input below is part of the current user request and must be reflected in the handoff file.',
  ].join('\n\n');
}

async function waitForAssistant(services, sessionId, afterSeq, signal) {
  const result = await services.sessionController.wait({
    sessionId,
    timeoutMs: HANDOFF_TIMEOUT_MS,
    afterSeq,
    maxMessages: SESSION_WAIT_MESSAGES,
  }, signal);
  if (!assistantStarted(result, afterSeq)) throw new Error(`Assistant did not start for session ${sessionId}`);
  return result;
}

async function sanitizeHandoffFile(services, target, secrets, signal) {
  const before = await services.fs.stat(target, signal);
  if (!before) throw new Error('Handoff file disappeared before sanitization');
  const contents = await services.fs.readText(target, signal);
  if (typeof contents !== 'string' || !contents.trim()) throw new Error('Handoff file is empty or unreadable');
  const sanitized = redactSecrets(contents, secrets);
  if (sanitized === contents) return contents;
  const outcome = await services.fs.writeText(target, sanitized, {
    kind: 'replaceIfVersion',
    version: before.version,
  }, signal);
  if (!outcome || outcome.operation !== 'update' || outcome.after !== sanitized) {
    throw new Error('Handoff file sanitization was not persisted');
  }
  return outcome.after;
}

async function performHandoff(payload, source, services, store, markAdmitted) {
  const signal = payload.signal;
  const provider = payload.modelSelection?.provider;
  const model = payload.modelSelection?.model;
  const workspace = await services.workspaceRegistry.resolveBySession(source.id);
  if (!workspace?.id) throw new Error('Source workspace is unavailable');
  const cwd = await services.workingDirectory.get(source);
  const target = await chooseHandoffTarget(services, cwd, signal);
  const sourceCursor = await sessionCursor(services, source.id, signal);
  const promptResult = await services.sessionController.prompt({
    requestId: randomUUID(),
    sessionId: source.id,
    mode: 'queue',
    content: [
      { type: 'text', text: handoffInstruction(target) },
      ...claimedContent(payload.messages),
    ],
  }, signal);
  if (!promptResult?.accepted) return { admitted: false };
  markAdmitted();

  const secrets = configuredSecrets(store, provider, model);
  await waitForAssistant(services, source.id, sourceCursor, signal);
  await sanitizeHandoffFile(services, target, secrets, signal);

  const freshSessionId = randomUUID();
  const created = await services.sessionController.create({
    workspaceId: workspace.id,
    sessionId: freshSessionId,
    agentPreset: source.header?.agentPreset,
  });
  const sessionId = created?.sessionId || freshSessionId;
  const selection = await services.sessionController.selectModel({
    sessionId,
    provider,
    model,
  });
  if (selection?.selected?.provider !== provider || selection?.selected?.model !== model) {
    throw new Error('The continuation Session did not select the source route');
  }
  const continuationCursor = await sessionCursor(services, sessionId, signal);
  const notePath = target.displayPath || target.targetKey;
  const childPrompt = await services.sessionController.prompt({
    requestId: randomUUID(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: `Read ${notePath} and continue the task. Do not replay or summarize earlier conversation.` }],
  }, signal);
  if (!childPrompt?.accepted) throw new Error('Continuation prompt was not accepted');
  await waitForAssistant(services, sessionId, continuationCursor, signal);

  const titleSnapshot = services.sessionTitle.get(source);
  const originalTitle = titleSnapshot?.title || '';
  services.sessionTitle.rename(source, `${originalTitle}${timestamp()}`);
  try {
    await services.workspaceRegistry.archiveSession(source.id, { stopActivity: true });
  } catch (error) {
    try {
      services.sessionTitle.rename(source, originalTitle);
    } catch {}
    throw error;
  }
  return { admitted: true };
}

export function registerSessionHandoff(ctx, store) {
  const services = {
    sessions: ctx.get('sessions'),
    sessionController: ctx.get('sessionController'),
    tokenMeter: ctx.get('tokenMeter'),
    workspaceRegistry: ctx.get('workspaceRegistry'),
    workingDirectory: ctx.get('workingDirectory'),
    sessionTitle: ctx.get('sessionTitle'),
    fs: ctx.get('fs'),
  };
  const inFlight = new Set();
  const completed = new Set();
  const off = ctx.on('agent/pre-step', async (payload, next) => {
    const sourceId = payload?.agent?.id;
    const source = sourceId ? services.sessions?.get(sourceId) : undefined;
    if (!source) return next();
    const selection = payload.modelSelection || {};
    let policy;
    try {
      policy = resolveGroupSkillPolicy(store, selection.provider, selection.model);
    } catch {
      return next();
    }
    if (!policy?.handoff_skill_enabled) return next();
    let totalTokens = 0;
    try {
      totalTokens = services.tokenMeter.measure(source, source.requestHeader?.()).totalTokens || 0;
    } catch {
      return next();
    }
    const turnReady = Number(payload.turn) >= handoffThreshold(policy.handoff_max_turns);
    const tokenReady = Number(totalTokens) >= handoffThreshold(policy.handoff_max_tokens);
    if (!turnReady && !tokenReady) return next();
    if (inFlight.has(sourceId) || completed.has(sourceId)) return { kind: 'reject' };

    inFlight.add(sourceId);
    let admitted = false;
    try {
      const outcome = await performHandoff(payload, source, services, store, () => { admitted = true; });
      admitted = outcome.admitted;
      if (!admitted) {
        inFlight.delete(sourceId);
        return next();
      }
      completed.add(sourceId);
      return { kind: 'reject' };
    } catch {
      inFlight.delete(sourceId);
      return admitted ? { kind: 'reject' } : next();
    }
  });
  return async () => {
    off?.();
    inFlight.clear();
    completed.clear();
  };
}
