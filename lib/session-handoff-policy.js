const PROVIDER_PATTERN = /^octopus-g(\d+)$/;
const AUTO_MODEL = 'auto';

export function handoffThreshold(limit) {
  return Math.floor(Number(limit) * 4 / 5);
}

function itemMatchesModel(item, model) {
  if (model === AUTO_MODEL) return true;
  const requested = String(model || '');
  return requested === item.model_name
    || requested === item.display_name
    || requested === `${item.model_name}@${item.channel_name}`;
}

export function resolveGroupSkillPolicy(store, provider, model) {
  const match = PROVIDER_PATTERN.exec(String(provider || ''));
  if (!match) return undefined;

  let group;
  try {
    group = store.groupGet(Number(match[1]));
  } catch {
    return undefined;
  }

  let handoffSkillEnabled = false;
  let fixedSubsessionSkillEnabled = false;
  const handoffMembers = [];
  for (const item of group.items || []) {
    if (!item.available || !itemMatchesModel(item, model)) continue;
    let channel;
    try {
      channel = store.channelGet(item.channel_id);
    } catch {
      continue;
    }
    if (channel.handoff_skill_enabled) {
      handoffSkillEnabled = true;
      handoffMembers.push(channel);
    }
    if (channel.fixed_subsession_skill_enabled) fixedSubsessionSkillEnabled = true;
  }

  if (!handoffSkillEnabled && !fixedSubsessionSkillEnabled) return undefined;
  const policy = {
    handoff_skill_enabled: handoffSkillEnabled,
    fixed_subsession_skill_enabled: fixedSubsessionSkillEnabled,
  };
  if (handoffMembers.length > 0) {
    policy.handoff_max_turns = Math.min(...handoffMembers.map((channel) => channel.handoff_max_turns));
    policy.handoff_max_tokens = Math.min(...handoffMembers.map((channel) => channel.handoff_max_tokens));
  }
  return policy;
}
