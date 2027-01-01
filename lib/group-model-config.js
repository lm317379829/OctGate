import { normalizeCapabilities, validateEffective } from './model-capabilities.js';

const PARAMETER_RANGES = Object.freeze({
  temperature: [0, 2],
  top_p: [0, 1],
  top_k: [1, 1000],
  seed: [0, 2147483647],
});
const CAPABILITY_NUMBERS = ['contextWindow', 'maxInputTokens', 'maxOutputTokens', 'maxOutputTokensNonStreaming'];

function plainObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value;
}

function normalizeParameters(value = {}) {
  plainObject(value, 'parameters');
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (!['temperature', 'top_p', 'top_k', 'stop', 'seed'].includes(key)) throw new Error(`unknown group model parameter: ${key}`);
    if (key === 'stop') {
      if (!Array.isArray(item) || item.length < 1 || item.length > 4 || item.some((part) => typeof part !== 'string' || !part.trim() || part.length > 256)) {
        throw new Error('stop must contain 1 to 4 non-empty strings of at most 256 characters');
      }
      result.stop = item.map((part) => part.trim());
      continue;
    }
    const [min, max] = PARAMETER_RANGES[key];
    if (!Number.isFinite(item) || item < min || item > max || (key !== 'temperature' && key !== 'top_p' && !Number.isSafeInteger(item))) {
      throw new Error(`${key} is outside its supported range`);
    }
    result[key] = item;
  }
  return result;
}

export function normalizeGroupModelConfig(value = {}) {
  plainObject(value, 'group model config');
  const displayName = value.display_name === undefined ? '' : String(value.display_name).trim();
  if (displayName.length > 160) throw new Error('display_name must be at most 160 characters');
  const capabilityOverrides = normalizeCapabilities(value.capability_overrides ?? {});
  validateEffective(capabilityOverrides);
  return {
    display_name: displayName,
    capability_overrides: capabilityOverrides,
    parameters: normalizeParameters(value.parameters ?? {}),
  };
}

export function applyGroupModelConfig(memberCapability = {}, config = {}) {
  const base = { ...(memberCapability || {}) };
  const normalized = normalizeGroupModelConfig(config || {});
  const requested = normalized.capability_overrides;
  const effective = { ...base };
  const warnings = [];
  const clipNumber = (field) => {
    if (requested[field] === undefined) return;
    if (!Number.isSafeInteger(base[field]) || base[field] <= 0) {
      warnings.push(`${field}: group override ignored because selected member has no reported limit`);
      return;
    }
    if (requested[field] > base[field]) warnings.push(`${field}: group override clipped to selected member limit ${base[field]}`);
    effective[field] = Math.min(requested[field], base[field]);
  };
  for (const field of CAPABILITY_NUMBERS) clipNumber(field);

  if (requested.reasoningEfforts !== undefined) {
    if (!Array.isArray(base.reasoningEfforts)) warnings.push('reasoningEfforts: group override ignored because selected member reports no reasoning levels');
    else {
      effective.reasoningEfforts = requested.reasoningEfforts.filter((level) => base.reasoningEfforts.includes(level));
      if (effective.reasoningEfforts.length !== requested.reasoningEfforts.length) warnings.push('reasoningEfforts: unsupported group levels were removed for the selected member');
    }
  }
  if (requested.thinkingMode !== undefined) {
    if (base.thinkingMode === 'none') {
      effective.thinkingMode = 'none';
      if (requested.thinkingMode !== 'none') warnings.push('thinkingMode: selected member does not support reasoning');
    } else if (requested.thinkingMode === 'none' || requested.thinkingMode === base.thinkingMode) effective.thinkingMode = requested.thinkingMode;
    else warnings.push('thinkingMode: group override cannot enable a mode unsupported by the selected member');
  }
  if (requested.defaultEffort !== undefined) {
    const allowed = effective.reasoningEfforts;
    if (requested.defaultEffort === null || (Array.isArray(allowed) && allowed.includes(requested.defaultEffort))) effective.defaultEffort = requested.defaultEffort;
    else {
      effective.defaultEffort = base.defaultEffort && (!Array.isArray(allowed) || allowed.includes(base.defaultEffort)) ? base.defaultEffort : null;
      warnings.push('defaultEffort: group default is unsupported by the selected member and was ignored');
    }
  }
  if (effective.thinkingMode === 'none') {
    effective.reasoningEfforts = [];
    effective.defaultEffort = null;
  } else if (effective.defaultEffort && Array.isArray(effective.reasoningEfforts) && !effective.reasoningEfforts.includes(effective.defaultEffort)) {
    effective.defaultEffort = null;
    warnings.push('defaultEffort: inherited default is outside the effective reasoning levels');
  }
  if (requested.defaultMaxTokens !== undefined) {
    if (!effective.maxOutputTokens) warnings.push('defaultMaxTokens: group default ignored because selected member has no output limit');
    else effective.defaultMaxTokens = requested.defaultMaxTokens;
  }
  if (effective.maxOutputTokens && effective.defaultMaxTokens > effective.maxOutputTokens) {
    warnings.push(`defaultMaxTokens: default clipped to effective output limit ${effective.maxOutputTokens}`);
    effective.defaultMaxTokens = effective.maxOutputTokens;
  }
  if (requested.effortMap) {
    const allowed = new Set(effective.reasoningEfforts || []);
    effective.effortMap = Object.fromEntries(Object.entries({ ...(base.effortMap || {}), ...requested.effortMap }).filter(([key]) => allowed.has(key)));
  }
  return { effective, warnings };
}

export function applyGroupParameterDefaults(options = {}, parameters = {}) {
  const normalized = normalizeParameters(parameters || {});
  const result = { ...options };
  const has = (...keys) => keys.some((key) => result[key] !== undefined);
  if (!has('temperature') && normalized.temperature !== undefined) result.temperature = normalized.temperature;
  if (!has('top_p', 'topP') && normalized.top_p !== undefined) result.top_p = normalized.top_p;
  if (!has('top_k', 'topK') && normalized.top_k !== undefined) result.top_k = normalized.top_k;
  if (!has('stop', 'stopSequences') && normalized.stop !== undefined) result.stop = normalized.stop;
  if (!has('seed') && normalized.seed !== undefined) result.seed = normalized.seed;
  return result;
}

export function normalizeGroupParameters(value = {}) {
  return normalizeParameters(value);
}
