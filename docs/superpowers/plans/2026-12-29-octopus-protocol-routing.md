# Octopus Protocol Routing and Image Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add channel-default and per-model protocol routing for four LLM wire protocols and native OpenAI image generation/edit tools.

**Architecture:** Persist a single channel default and nullable model override while retaining old per-key grant masks as legacy fallback. Centralize effective protocol resolution and add Gemini request/discovery/stream adapters; register image tools that use the selected Octopus route and DSH durable attachments.

**Tech Stack:** Node.js >=22.19.0, ESM JavaScript, SQLite, TypeScript/React, Node test runner, existing `undici` and DSH services.

**Spec:** [2026-12-29-octopus-protocol-routing-design.md](../specs/2026-12-29-octopus-protocol-routing-design.md)

## Global Constraints

- Preserve existing `channel_grants.protocols` routing; effective precedence is model override > existing grant protocol > channel default. Protocol bits choose wire protocol only; a model/key grant remains mandatory and protocol override must not create or broaden a grant.
- Model discovery must never overwrite a saved model override.
- Use only the current session's selected Octopus route and image; do not read another session or accept filesystem paths. Accept base64 image output only; never download model-returned URLs.
- Reuse DSH image attachment policy and durable attachment service; return saved image blocks.
- Add no dependencies; do not modify profile files or make real provider API calls in tests.
- A profile plugin state change is live only when `plugin_manager` reports `application: applied`; restart DSH when required.

## Review Focus

1. Old channels with different protocols per API key must retain exact routing when no override is set; explicit override changes protocol only and must not make a missing model/key grant routable — test mixed masks, override, and absent grant.
2. Partial or older backup dumps must import without losing config — test absent protocol columns/fields and backup round trip.
3. Untrusted Gemini/image responses may have malformed JSON, SSE, base64, or MIME — test bounded parsing, URL-only rejection, and clear failure.
4. Image-edit tools must not read unrelated/offloaded or another session's image — test current-session filtering and no-image failure.
5. Aborted upstream requests must cancel body reads and attachment writes — test signal propagation.

---

### Task 1: Persist protocol defaults and model overrides

**Files:**
- Modify: `lib/constants.js`
- Modify: `lib/store.js`
- Test: `test/store-channel-protocol.test.js`
- Test: `test/store-import-export.test.js`

**Interfaces:**
- Produces `normalizeChannelConfig(cfg).default_protocol` and model `protocol_override: string | null`.
- Existing grants remain numeric bitmasks; valid new protocol mask is the existing bit for each legacy protocol plus `PROTOCOL.GoogleGemini = 1 << 5`.

- [ ] **Step 1:** Add tests for default protocol normalization, nullable model override CRUD, mixed legacy grant preservation, fresh DB migration, old dump import, and export/import round trip.
- [ ] **Step 2:** Run focused tests and confirm failure.
- [ ] **Step 3:** Add idempotent SQLite columns, validation and persistence; update detail reads/writes, group grant candidates, dump export/import while accepting old dump fields.
- [ ] **Step 4:** Run the focused store tests; confirm old mixed grants remain routed by their stored masks with no override, overrides supersede protocol bits, and no override can route without a persisted model/key grant.

### Task 2: Add shared effective protocol selection and Gemini wire adapter

**Files:**
- Modify: `lib/constants.js`
- Modify: `lib/upstream.js`
- Modify: `lib/adapter.js`
- Modify: `lib/probe.js`
- Test: `test/upstream-gemini.test.js`
- Test: `test/protocol-selection.test.js`

**Interfaces:**
- `resolveGrantProtocol(channel, model, grantMask): number` resolves model override, grant legacy mask, then channel default.
- `PROTOCOL.GoogleGemini` maps the Gemini bit to exactly one upstream protocol.
- `buildUpstreamRequest(...)` handles Gemini `generateContent`/`streamGenerateContent` conversion; `streamProtocolResponse(...)` maps Gemini SSE/JSON to canonical DSH chunks.

- [ ] **Step 1:** Test precedence for all four protocols, Gemini model discovery merge, Gemini request URL/auth/content, text/function-call/usage streaming, HTTP errors and cancellation.
- [ ] **Step 2:** Run tests and confirm failure.
- [ ] **Step 3:** Implement Gemini endpoints and response parser, including per-protocol model discovery (do not probe unsupported endpoints as if they were another protocol); use existing attribution merge, proxy and custom-header behavior.
- [ ] **Step 4:** Run new and existing upstream/probe tests; verify Chat, Responses and Anthropic request fixtures are unchanged.

### Task 3: Update channel and model protocol selectors

**Files:**
- Modify: `web/src/api/channel.ts`
- Modify: `web/src/components/modules/channel/state.ts`
- Modify: `web/src/components/modules/channel/Form.tsx`
- Modify: `web/src/components/modules/channel/FormGrants.tsx`
- Modify: `web/src/lib/channel-presets.tsx`
- Modify: `web/src/locales/zh_hans.json`
- Modify: `web/src/locales/zh_hant.json`
- Modify: `web/src/locales/en.json`
- Test: `web/test/channel-protocol-selection.test.mjs`

**Interfaces:**
- Channel API records include `default_protocol`; channel models include nullable `protocol_override`.
- Form state serialization/deserialization carries both values; grant checkboxes are replaced by a per-model selector that shows inherited/default state and a selected override.

- [ ] **Step 1:** Add tests for selector choices, default inheritance, explicit override, clearing override, and discovery refresh preserving override.
- [ ] **Step 2:** Run focused UI tests and confirm failure.
- [ ] **Step 3:** Add localized labels and controlled selectors, select matching paths when protocol changes without erasing edited paths, and hide/remove standalone image protocol controls from model grants.
- [ ] **Step 4:** Run web tests and `tsc --noEmit`; inspect compact/wide layout and legacy channels with a model that has mixed key grants.

### Task 4: Implement built-in OpenAI image tools

**Files:**
- Modify: `lib/index.js`
- Modify: `lib/adapter.js` (only route helper export if required)
- Create: `lib/image-tools.js`
- Test: `test/image-tools.test.js`

**Interfaces:**
- Register DSH tools `octopus_image_generation` and `octopus_image_edit` through `ctx.get('tools')`.
- Tool execution accepts prompt and constrained optional image options; `exec.agent.id` resolves current `sessions.get(id)` and the current request header's Octopus provider/model.
- Edit chooses the newest current-session user image with `offloaded !== true`; generation/edit return saved image content using `ctx.get('attachments').saveImage()`.

- [ ] **Step 1:** Test that each tool builds correct multipart/JSON request path, selected grant auth and custom headers, validates base64 response image bytes, stores and returns DSH ImageBlock, rejects URL-only output/missing route/image, and aborts cleanly.
- [ ] **Step 2:** Run tests and confirm failure.
- [ ] **Step 3:** Implement image endpoint calls using `upstreamFetch`, current route resolver and existing proxy rules; default `image_model` to `gpt-image-1`; accept only base64 output and map errors without logging API keys or base64.
- [ ] **Step 4:** Run new tests with mock fetch and attachment service; no real provider API request.

### Task 5: Full compatibility, build and profile verification

**Files:**
- Modify docs: `README.md` and/or plugin's user docs (where current docs describe connection and image routing).
- Test: existing backend and web test suites.

- [ ] **Step 1:** Run `npm test`/project's Node test command and `web` tests; address failures.
- [ ] **Step 2:** Run the plugin build, clean-build check and release-material checks.
- [ ] **Step 3:** Inspect the final diff and verify no DB/profile data was changed by tests.
- [ ] **Step 4:** Install/reload only after tests pass; report the `plugin_manager` application result and any restart requirement, and verify a representative saved channel/model through UI/API.
