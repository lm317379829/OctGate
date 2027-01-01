# Channel Session Handoff and Subsession Settings Design

**Status:** Product direction approved; verified Host API details updated. The user approved Agent-authored handoff files at the 4/5 threshold; the amended implementation plan remains pending review.

## Intent

Some providers impose a conversation-turn ceiling. Let users opt into the supplied handoff and fixed-task-subsession workflows from each Octopus channel's Advanced options, with early configurable handoff thresholds and a DSH-managed same-workspace continuation so work does not stop at the provider ceiling.

## Goals

- Add two independent channel switches: `session-handoff` and `fixed-task-subsession`.
- For handoff, expose a maximum-turn setting defaulting to 100 (minimum 5), and a token ceiling defaulting to 250,000.
- Trigger at `floor(limit * 4 / 5)`: default 80 turns / 200,000 tokens; the minimum 5-turn limit triggers at turn 4.
- Derive group behavior conservatively: if an Octopus model group can route through multiple opted-in channels, use the most restrictive enabled threshold among eligible routes so failover cannot silently exceed a member provider's limit.
- At the 4/5 threshold, do not synthesize or concatenate the old event transcript in Host code. Choose a unique non-existing handoff path without overwriting user content, then ask the current Agent to follow the packaged handoff skill and write a concise, secret-free handoff file containing task goal/acceptance, completed changes, verification, next steps, and constraints. Include the currently claimed input in this handoff-writing request so the task is not lost.
- After the source Agent has written the note, create a **fresh blank Session** with `sessionController.create({ workspaceId, sessionId: freshId, agentPreset })` in the same Workspace without inheriting old history. Select the same routed provider/model for that Session, then send only a prompt to read the generated handoff file and continue; do not replay the old transcript or claimed input separately.
- Only after the new Agent accepts and begins the continuation, rename the old Session to its prior title immediately followed by local `YYMMDDHHMMSS`, then archive it. Never permanently delete it.
- If the source handoff prompt is not admitted, fall through to `next()` so the claimed input is processed normally. After admission, that prompt carries the claimed input; any later note/new-Session/prompt/continuation failure must leave the old Session unarchived and available, without replaying the claimed input through `next()`. If note generation fails, the source Agent must continue the original task; if new-Session startup fails after note generation, retain the source and provide a safe way to resume it.


## Non-goals

- Do not change channel selection, routing, provider requests, credentials, profile settings, or other session histories.
- Do not guarantee the fixed-subsession skill's conversational minimums by code; preserve them as agent guidance, not an artificial turn-counting mechanism.
- Do not permanently delete old or child sessions.

## Constraints and project facts

- Existing Channel Advanced options are in `web/src/components/modules/channel/Form.tsx`; channel draft serialization is in `web/src/components/modules/channel/state.ts` and persistence in `lib/store.js`.
- Octopus currently injects `webServer`, `llm`, and `connection`. A real auto-handoff needs DSH Host services for agents, token measurement, titles, workspaces, and session archival; it cannot be implemented by putting Markdown into a provider request alone.
- DSH provides `agents.create`, `tokenMeter.measure/contextPressure`, `sessionTitle.rename`, and `workspaceRegistry.archiveSession`; runtime integration must use these Host APIs, not edit persistence directly.
- The supplied `100轮.md` specifies HANDOFF generation and manual restart; this feature replaces manual restart with automatic continuation and makes its round/token thresholds configurable.
- Use the source Agent, not a Host transcript concatenation or a separate model-specific summarizer, to author the handoff file according to the supplied skill. Host verifies the generated file is readable and redacts configured route credentials and common credential patterns before continuation. The new Session receives only the file-reading instruction, avoiding replay of the old history.

## Approaches

1. **Host lifecycle coordinator with per-channel switches (recommended and selected).** Keep the controls in Channel → Advanced, persist them with the channel, and add a Host-side coordinator for threshold checks and automatic continuation. At the threshold the source Agent authors the skill-compliant handoff file; a fresh Session on the same route reads it. This meets the requested UX and outcome; it requires careful route attribution and failure recovery.
2. **Prompt-only skill attachment.** Add the Markdown to requests for the selected channel. This is simpler but cannot create sessions, continue work, rename, or archive, so it does not meet the automation requirement.
3. **Split settings by scope.** Keep only `session-handoff` in channel settings and make `fixed-task-subsession` a global/preset skill because task delegation is not inherently vendor-specific. This has a cleaner scope but departs from the requested placement of both switches.

The recommended direction is approach 1. The UI may still store two toggles separately: the handoff toggle controls the host lifecycle behavior, while the fixed-task-subsession toggle controls delivery of that supplied workflow guidance to agents using the opted-in Octopus route.

## Open implementation decisions for the builder

- Use the actual routed Octopus group/model context and the opted-in channel configurations to determine the policy; group-level thresholds are the minimum of enabled eligible member values.
- Preserve the user's requested title shape exactly as `originalTitle + YYMMDDHHMMSS`; if a title collision is possible, append a short uniqueness suffix without changing the timestamp.
- Use a unique timestamped handoff file when a workspace already contains `HANDOFF.md`; do not overwrite user content.
- Define an observable, idempotent handoff state so duplicate events cannot create multiple continuation sessions or archive the old session twice.

## Acceptance criteria

- Existing channels without the new options retain current behavior.
- Channel UI shows independent switches and, when handoff is on, editable turn/token limits with defaults 100 and 250,000, plus a preview of the computed 4/5 handoff points.
- Stored values round-trip through create, read, update, and app restart without loss; invalid turn values below 5 are rejected or constrained.
- Handoff triggers at the configured turn or token threshold and only once per source session at a time.
- A successful handoff creates a new independent session in the same workspace with the same provider/model, starts its continuation automatically, renames the old session as specified, then archives it.
- Failed handoff leaves the old session unarchived and reports an actionable failure.
- Tests prove the source Agent authors the handoff file, it is unique/readable/secret-sanitized, the new Session receives only the read-file instruction, claimed input survives source-prompt admission, history is not replayed, and failure leaves the source available.
- Tests cover threshold math, configuration persistence and defaults, group policy selection, success/failure ordering, duplicate suppression, and user-visible control behavior.
