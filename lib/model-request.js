import { isDeepStrictEqual } from 'node:util';
import { applyGroupModelConfig, normalizeGroupModelConfig } from './group-model-config.js';

function withoutDisabledReasoning(capability) {
  return capability.thinkingMode === 'none' ? { ...capability, reasoningEfforts: [], defaultEffort: null } : capability;
}

function commonCapabilities(rows) {
  const out = {};
  if (!rows.length) return out;
  for (const key of ['contextWindow', 'maxInputTokens', 'maxOutputTokens', 'maxOutputTokensNonStreaming']) {
    if (rows.every(row => Number.isSafeInteger(row[key]))) out[key] = Math.min(...rows.map(row => row[key]));
  }
  if (rows.every(row => Array.isArray(row.reasoningEfforts))) {
    out.reasoningEfforts = rows[0].reasoningEfforts.filter(id => rows.every(row => row.reasoningEfforts.includes(id)));
  }
  const { defaultEffort, defaultMaxTokens } = rows[0];
  if (out.reasoningEfforts?.includes(defaultEffort) && rows.every(row => row.defaultEffort === defaultEffort)) out.defaultEffort = defaultEffort;
  if (defaultMaxTokens && rows.every(row => row.defaultMaxTokens === defaultMaxTokens)) out.defaultMaxTokens = defaultMaxTokens;
  return out;
}

export function groupModelCapabilities(group, member, store) {
  const get=item=>{
    const c=store.modelConfigGet?.(item.model_name,item.channel_id)?.effective||{};
    const groupConfig = store.groupModelConfigGet?.(group.id, item.model_name);
    const effective = groupConfig ? applyGroupModelConfig(c, groupConfig).effective : c;
    return withoutDisabledReasoning(effective);
  };
  if(member)return get(member.item);
  const items=(group.items||[]).filter(i=>i.available);
  return commonCapabilities(items.map(get));
}

// Read only: preview the same per-member resolver used by routing, without saving the editor draft.
export function previewGroupModelCapabilities(input, store) {
  const { model_name: modelName, channel_grant_ids: grantIds, capability_overrides } = input || {};
  if (typeof modelName !== 'string' || !modelName.trim() || !Array.isArray(grantIds)
    || grantIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid model capability preview selection');
  const config = normalizeGroupModelConfig({ capability_overrides });
  if (grantIds.length === 0 || new Set(grantIds).size !== grantIds.length) throw new Error('Invalid model capability preview selection');
  const selected = new Set(grantIds);
  const candidates = new Map();
  for (const grant of store.channelGrantCandidates()) {
    if (!selected.has(grant.id)) continue;
    if (!grant.available || grant.model_name !== modelName) throw new Error('Selected model grant is unavailable or does not match the model');
    candidates.set(grant.id, grant);
  }
  if (candidates.size !== selected.size) throw new Error('One or more selected model grants do not exist');
  const baseRows = [];
  const members = [...candidates.values()].map(({ id: grant_id, channel_id, channel_name }) => {
    const model = store.modelConfigGet(modelName, channel_id);
    const base = withoutDisabledReasoning(model.effective);
    baseRows.push(base);
    const resolved = applyGroupModelConfig(base, config);
    const sources = { ...model.sources };
    for (const [field, value] of Object.entries(resolved.effective)) {
      if (!isDeepStrictEqual(value, base[field])) sources[field] = { source_type: 'group' };
    }
    return { grant_id, channel_id, channel_name, automatic: model.automatic, automatic_sources: model.automatic_sources,
      effective: resolved.effective, sources, warnings: [...model.warnings, ...resolved.warnings] };
  });
  return { common: commonCapabilities(baseRows), effective: commonCapabilities(members.map(row => row.effective)), members };
}
export function capabilitiesForMode(c={},nonStream=false) {
  if(!nonStream||!c.maxOutputTokensNonStreaming)return c;
  const maxOutputTokens=c.maxOutputTokens?Math.min(c.maxOutputTokens,c.maxOutputTokensNonStreaming):c.maxOutputTokensNonStreaming;
  return {...c,maxOutputTokens,...(c.defaultMaxTokens?{defaultMaxTokens:Math.min(c.defaultMaxTokens,maxOutputTokens)}:{})};
}
export function applyModelRequestCapabilities(options,c={}) {
  const out={...options};
  if(out.reasoningEffort===undefined&&c.defaultEffort)out.reasoningEffort=c.defaultEffort;
  if(out.reasoningEffort!==undefined&&Array.isArray(c.reasoningEfforts)&&!c.reasoningEfforts.includes(out.reasoningEffort))throw Object.assign(new Error(`模型不支持推理等级 ${out.reasoningEffort}`),{code:'INVALID_REQUEST'});
  if(c.thinkingMode==='none')delete out.reasoningEffort;
  if(out.maxTokens===undefined&&c.defaultMaxTokens)out.maxTokens=c.defaultMaxTokens;
  if(out.maxTokens!==undefined&&c.maxOutputTokens&&out.maxTokens>c.maxOutputTokens)throw Object.assign(new Error(`输出限制 ${out.maxTokens} 超过模型上限 ${c.maxOutputTokens}`),{code:'INVALID_REQUEST'});
  return out;
}
export function applyWireCapabilities(body,protocol,options,c={},strip=false) {
  const effort=options.reasoningEffort;
  const off=effort==='off'||effort==='none';
  if(strip||c.thinkingMode==='none'){delete body.reasoning;delete body.reasoning_effort;delete body.thinking;if(body.output_config){delete body.output_config.effort;if(!Object.keys(body.output_config).length)delete body.output_config;}return body;}
  const mapped=Object.hasOwn(c.effortMap||{},effort)?c.effortMap[effort]:effort;
  if(mapped===null){delete body.reasoning;delete body.reasoning_effort;delete body.thinking;if(body.output_config)delete body.output_config.effort;return body;}
  if(protocol===8&&effort!==undefined){
    delete body.thinking;
    if(off){body.thinking={type:'disabled'};if(body.output_config)delete body.output_config.effort;}
    else if(c.thinkingMode==='adaptive'||c.thinkingMode==='effort'||c.thinkingMode==='deepseek'){
      if(c.thinkingMode!=='effort')body.thinking={type:c.thinkingMode==='deepseek'?'enabled':'adaptive'};
      if(mapped!==null)body.output_config={...body.output_config,effort:mapped};
    }else{
      const budgets={minimal:1024,low:2048,medium:8192,high:16384,xhigh:32768,max:65536};
      let budget=typeof mapped==='number'?mapped:budgets[effort];
      if(!Number.isSafeInteger(budget)||budget<1024)throw new Error('该等级需要配置至少 1024 tokens 的推理预算');
      if(c.maxOutputTokens)body.max_tokens=Math.min(body.max_tokens,c.maxOutputTokens);
      if(body.max_tokens<=budget)budget=body.max_tokens-1;
      if(budget<1024)throw new Error('输出限制过小，无法容纳推理预算');
      body.thinking={type:'enabled',budget_tokens:budget};
    }
  }else if(effort!==undefined){
    const value=off?'none':mapped;
    if(protocol===4){delete body.reasoning;if(value!==null)body.reasoning={effort:value};}
    else {delete body.reasoning_effort;if(value!==null)body.reasoning_effort=value;if(c.thinkingMode==='deepseek')body.thinking={type:off?'disabled':'enabled'};}
  }
  return body;
}
