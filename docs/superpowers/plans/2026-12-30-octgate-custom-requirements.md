# OctGate Custom Requirements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Implement channel-wide concurrency and display/capability UI, group×model configuration, and custom retry status codes from the analysis document’s second section.

**Architecture:** Store durable channel and group-model settings in normalized SQLite fields/tables with legacy-safe import/export. Share one process-local FIFO channel limiter across every request path that uses a saved channel; resolve group overrides after selecting each real member and map only whitelisted parameters into its protocol body. Extend the existing retry loop with a guarded explicit HTTP-status override.

**Tech Stack:** Node.js ESM, SQLite store, existing fetch/proxy stack, React/TypeScript/Vite, Node `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-30-octgate-custom-requirements-design.md`

## Global Constraints

- Node.js `>=22.19.0`, DSH `>=0.2.2-rc.5`.
- No new dependencies, live profile/DB changes, real provider calls, commit, or push.
- Preserve existing protocol/Gemini/image/mobile and active-probe-removal work.
- Preserve actual `model_name`, DSH `id`/`legacyId`, price/capability keys, and real-request cooldown/failover behavior.
- `max_concurrent_requests: 0` means unlimited; the semaphore is per process and shared by channel ID.
- Group generation parameters are validated defaults only; custom retry statuses cannot override local cancellation or HTTP 401/403.

## Review Focus

1. **Cancellation or channel disable/delete while queued:** waiter rejects exactly once, no permit leaks and no route-health penalty. Pin in Task 1 with FIFO/abort/delete integration tests.
2. **Lowered concurrency while requests are in flight:** existing leases finish; new work waits until the new limit permits it. Pin in Task 1 with dynamic-limit tests.
3. **Aliases across same-name models/channels:** IDs and upstream body model remain stable, while group/channel display names fall back and disambiguate. Pin in Tasks 1–2 with metadata and serialization tests.
4. **Heterogeneous group members/protocols:** every retry re-resolves capability and maps defaults for the selected member; unsupported parameters are omitted with diagnostics. Pin in Task 2 with mixed-protocol and member-switch tests.
5. **Custom status versus stream/local errors:** only actual HTTP response statuses match; HTTP 200 stream errors, local cancellation, 401/403, and exhausted budgets retain safe behavior. Pin in Task 3 with HTTP and SSE fixtures.

---

### Task 1: Channel concurrency, model display names, and capability summary

**Files:**
- Create: `lib/channel-limiter.js`
- Modify: `lib/store.js`, `lib/index.js`, `lib/http.js`, `lib/adapter.js`, `lib/image-tools.js`, `lib/balance.js`, `lib/model-catalog.js`
- Modify: `web/src/api/channel.ts`, `web/src/api/model.ts`, `web/src/components/modules/channel/state.ts`, `web/src/components/modules/channel/Form.tsx`, `web/src/components/modules/channel/FormGrants.tsx`, `web/src/provider/locale.tsx`, `web/src/provider/locale/*.json`
- Create: `test/channel-limiter.test.js`, `test/channel-limiter-integration.test.js`, `web/test/channel-custom-fields.test.mjs`
- Modify: `test/store-import-export.test.js`

**Interfaces:**
- Produce `createChannelLimiter()` with `acquire(channelId: number|string, limit: number, signal?: AbortSignal): Promise<() => void>` and `cancelWaiters(channelId: number, reason?: Error): void`; releases are idempotent. `0` returns a no-op lease. A channel-disabled/deleted waiter receives an error marked `localCapacityFailure`.
- `channelDetailGet()` exposes `max_concurrent_requests` and `model_display_names: { name: string; display_name: string }[]`; `name` remains the upstream model key.
- One limiter instance is created in `lib/index.js` and injected into adapter, image tools, balance monitor, manual model discovery, and catalog discovery. Saved channels use numeric ID; unsaved channel discovery uses the plan’s normalized draft key.
- Store child-sync accepts model display names after existing protocol overrides; old imported rows lacking these fields preserve existing values.

- [x] **Step 1: Add RED store tests** for default/round-trip of `max_concurrent_requests` and model `display_name`; test incremental old import preserves a target display name and concurrency setting while explicit new values update them.
- [x] **Step 2: Run `node --test test/store-import-export.test.js`** and confirm the new fields fail before implementation.
- [x] **Step 3: Add RED `test/channel-limiter.test.js`** for shared channel capacity across model/grant callers, independent channels, FIFO order, abort removal, idempotent release, `0` unlimited, and lowering the limit without canceling active leases.
- [x] **Step 4: Run `node --test test/channel-limiter.test.js`** and confirm missing module/API failures are expected.
- [x] **Step 5: Implement `createChannelLimiter()`** in `lib/channel-limiter.js` using per-channel active counts and FIFO waiter queues; cancellation and `cancelWaiters()` affect waiters only.
- [x] **Step 6: Add minimal SQLite migration, normalize/create/update/import/export support** for `channels.max_concurrent_requests` and `channel_models.display_name`; preserve actual model names and default old backups safely.
- [x] **Step 7: Run `node --test test/channel-limiter.test.js test/store-import-export.test.js`** and verify capacity, persistence, import compatibility and no unrelated store regression.
- [x] **Step 8: Add RED integration tests** proving the lease covers a full upstream stream, is released after non-OK response/body cancellation and abort, is reacquired on every retry, queue wait counts against total timeout but not first-event timeout, and channel disable/delete cancels a waiter without `recordRouteFailure`/cooldown. Include saved-channel model discovery, balance and image paths sharing the same channel cap; verify a draft discovery uses a stable normalized draft key.
- [x] **Step 9: Run `node --test test/channel-limiter-integration.test.js`** and confirm the tests fail on missing integration rather than test setup.
- [x] **Step 10: Wire one limiter instance** through `lib/index.js`; acquire/release around the full response lifetime in `lib/adapter.js` and `lib/image-tools.js`; apply it to `lib/balance.js`, HTTP `/channel/fetch-model`, and stored-channel discovery in `lib/model-catalog.js`. Ensure local waiter cancellation does not count as upstream failure. On channel disable/delete call `cancelWaiters()`; limit decreases leave active leases intact.
- [x] **Step 11: Run `node --test test/channel-limiter.test.js test/channel-limiter-integration.test.js test/store-import-export.test.js test/balance.test.js`** and verify every named test passes.
- [x] **Step 12: Add RED Web tests** for channel concurrency form round-trip, model display-name map round-trip/fallback, and capability summary showing automatic value, channel override, effective value and source from the existing model-config endpoint.
- [x] **Step 13: Run `node --experimental-vm-modules --test test/channel-custom-fields.test.mjs`** from `web` and verify it fails on missing UI/API fields.
- [x] **Step 14: Implement typed channel fields, form/state serialization, expanded model display name and read-only capability/source summary; add en/zh_hans/zh_hant labels.**
- [x] **Step 15: Run focused Web tests and `npm.cmd run build`**; verify TypeScript and Vite build pass.

### Task 2: Group×model capability, display name, and protocol parameters

**Files:**
- Create: `lib/group-model-config.js`, `test/group-model-config.test.js`, `test/group-model-parameters.test.js`, `web/test/group-model-config.test.mjs`
- Modify: `lib/store.js`, `lib/model-request.js`, `lib/adapter.js`, `lib/upstream.js`, `lib/http.js`
- Modify: `web/src/api/group.ts`, `web/src/components/modules/group/Editor.tsx`, `web/src/components/modules/group/Card.tsx`, `web/src/provider/locale/*.json`

**Interfaces:**
- `normalizeGroupModelConfig(value)` returns `{ display_name: string; capability_overrides: normalized capability object; parameters: normalized provider-neutral defaults }` or throws a field-specific validation error.
- `store.groupModelConfigsGet(groupId)` and `store.groupModelConfigsSync(groupId, entries)` return/save rows keyed by `(group_id, model_name)`; group deletion cascades.
- `applyGroupModelConfig(capability, config)` intersects/clips group capability against the selected member’s final capability and returns `{ effective, warnings }`.
- `applyGroupParameterDefaults(options, parameters)` copies only missing caller options; `buildUpstreamRequest()` maps supported keys per protocol and returns `parameterWarnings` alongside `{url,headers,body}`.

- [x] **Step 1: Add RED store/export tests** for group model rows, stable-key update, group-delete cascade, new export/import round-trip and old dump with no `group_model_configs`.
- [x] **Step 2: Run `node --test test/group-model-config.test.js`** and confirm the expected missing-table/API failure.
- [x] **Step 3: Add RED capability tests** for numeric clipping, reasoning-set intersection/default fallback, config lookup by real selected model after failover, and safe auto intersection.
- [x] **Step 4: Add RED upstream tests** for caller-overrides-default precedence and Chat/Responses/Anthropic/Gemini mapping of `temperature`, `top_p`, `top_k`, `stop`, `seed`; unsupported keys and protocol-specific out-of-range values are omitted and warned.
- [x] **Step 5: Run `node --test test/group-model-config.test.js test/group-model-parameters.test.js`** and verify failures reflect the absent implementation.
- [x] **Step 6: Implement the validated child-table and import/export APIs** in `lib/group-model-config.js`/`lib/store.js`; keep configs scoped to real model names, cascade on group deletion and preserve old dumps.
- [x] **Step 7: Implement `applyGroupModelConfig()` and apply it after each current member is selected** in `lib/model-request.js` and `lib/adapter.js`; auto-model metadata applies each candidate’s overlay before intersecting. Never cache the first member’s capabilities across retries.
- [x] **Step 8: Implement `applyGroupParameterDefaults()` and protocol field mapping** in `lib/group-model-config.js`/`lib/upstream.js`; preserve explicit caller fields, enforce the spec ranges and omit unsupported fields with diagnostic warnings.
- [x] **Step 9: Run `node --test test/group-model-config.test.js test/group-model-parameters.test.js test/model-capabilities.test.js test/upstream-gemini.test.js`** and verify all group, protocol and existing model capability tests pass.
- [x] **Step 10: Add RED Web tests** for group Models tab serialization, display-name precedence, capability override fields, whitelist parameter JSON validation and explanatory unsupported-parameter warning.
- [x] **Step 11: Implement Models tab and typed group payload** in `web/src/api/group.ts`, `Editor.tsx`, and `Card.tsx`; keep Relay settings separate and preserve existing Members tab behavior.
- [x] **Step 12: Run focused Web tests plus `node --experimental-vm-modules --test test/*.test.mjs`** from `web`; all existing and new tests pass.

### Task 3: Custom retry-status codes

**Files:**
- Create: `lib/retry-statuses.js`, `test/retry-statuses.test.js`, `web/test/retry-statuses.test.mjs`
- Modify: `lib/constants.js`, `lib/adapter.js`, `web/src/api/group.ts`, `web/src/components/modules/group/Editor.tsx`, `web/src/provider/locale/*.json`, `README.md`
- Modify: `test/stream-retry.test.js`

**Interfaces:**
- `parseRetryStatuses(input: string): number[]` accepts comma-separated 3-digit status codes and closed ranges, maps blank input to `[]`, rejects invalid/reversed/out-of-range values and 401/403, and returns sorted unique codes.
- `normalizeRelayConfig()` returns `custom_retry_statuses: number[]` (default `[]`).
- Adapter retry decision records a distinct `custom_status_retry` reason for a matching real HTTP response, while preserving local cancel, 401/403, current budget, cooldown, and HTTP-200 stream-error semantics.

- [x] **Step 1: Add RED parser tests** for `408, 429, 500, 502-504`, sorting/deduplication, blank→`[]`, `399`, `600`, `504-502`, `*`, `401`, and `403`.
- [x] **Step 2: Run `node --test test/retry-statuses.test.js`** and verify parser API is absent.
- [x] **Step 3: Add RED adapter tests** for custom 408 retry, custom 429 quota-text override, unlisted 400 non-retry, listed 500 failover/cooldown, 401/403 non-retry, caller abort, HTTP-200 SSE error, exhausted budget, and status-specific retry logging.
- [x] **Step 4: Run `node --test test/stream-retry.test.js`** and verify the custom cases fail before implementation while existing cases remain green.
- [x] **Step 5: Implement parser and normalized relay field**; reject invalid configuration rather than silently broadening retry.
- [x] **Step 6: Implement guarded custom-status decision** before default remote classification in `lib/adapter.js`; keep local validation/cancel and 401/403 ahead of the override, and record actual response status/reason.
- [x] **Step 7: Implement Relay input and typed persistence** in Web, add locale strings, and document retry semantics in README.
- [x] **Step 8: Run `node --test test/retry-statuses.test.js test/stream-retry.test.js test/route-availability.test.js`** and focused Web retry tests; verify custom and legacy behavior.
- [x] **Step 9: Run full backend `npm.cmd test`, full Web `node --experimental-vm-modules --test test/*.test.mjs`, `npm.cmd run build`, `npm.cmd run build:check`, and `npm.cmd run materials:check`.** Expected: zero failing tests/build errors; materials report no blockers/missing files.
- [x] **Step 10: Run the offline frozen clean-build script** with `DSH_OCTOPUS_TMP` under the workspace `临时文件` directory; expected `sameLock:true`, `testsAndBuild:true`, `changed:[]`, `missing:[]`, `passed:true`.
- [x] **Step 11: Perform a fresh whole-branch review** against the design, this plan and the final diff; fix any Critical/Important finding with RED→GREEN tests and rerun full suites. Leave commit/push and live installation to the user. The read-only `octgate-final-review` found no Critical issues and three Important items; fixes were regression-tested and the final backend/Web suites pass. Minor/declined-to-judge edge cases are recorded in the SDD ledger.
