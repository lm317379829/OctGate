import { handoffThreshold, resolveGroupSkillPolicy } from './session-handoff-policy.js';

const CONTEXT_NAME = 'octo-gateway-session-handoff-skills';
const CONTEXT_ORDER = 800;

function renderHandoffSkill(text, policy) {
  return String(text || '')
    .replaceAll('{{HANDOFF_TURN_THRESHOLD}}', String(handoffThreshold(policy.handoff_max_turns)))
    .replaceAll('{{HANDOFF_TOKEN_THRESHOLD}}', String(handoffThreshold(policy.handoff_max_tokens)));
}

export function registerSessionHandoffSkillContext(ctx, store, skillText) {
  const context = {
    name: CONTEXT_NAME,
    order: CONTEXT_ORDER,
    text({ session } = {}) {
      const requestContext = session?.requestContext?.();
      if (!requestContext?.provider || !requestContext?.model) return '';

      let policy;
      try {
        policy = resolveGroupSkillPolicy(store, requestContext.provider, requestContext.model);
      } catch {
        return '';
      }
      if (!policy) return '';

      const sections = [];
      if (policy.handoff_skill_enabled) {
        sections.push(renderHandoffSkill(skillText?.sessionHandoff, policy));
      }
      if (policy.fixed_subsession_skill_enabled) {
        sections.push(String(skillText?.fixedTaskSubsession || ''));
      }
      return sections.filter(Boolean).join('\n\n');
    },
  };
  return ctx.systemPrompt.context(context);
}
