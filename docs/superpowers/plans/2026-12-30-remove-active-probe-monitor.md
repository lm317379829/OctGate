# Remove Active Probe and Model Monitor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove every runtime, HTTP, tool, and frontend entry point for主动探活/模型监控 while preserving real-request failover/cooldown routing and legacy scheduled-probe data compatibility.

**Architecture:** The probe scheduler/service and all public probe routes/tools/UI are removed. The router's real-request retry, cooldown, affinity, and single-flight `probe_item_id` bookkeeping remain because they are not active probes. Legacy `scheduled_probes` tables and import/export fields remain inert so existing databases and backups can still open, but no new runtime path reads or executes them.

**Tech Stack:** Node.js ESM, `node:test`, SQLite store, React/TypeScript/Vite frontend, TanStack Query, Tailwind classes.

**Spec:** `D:\Backup\我的文档\deepseek-harness\default-workspace\OctGate-探活删除可行性分析.md` (active-probe removal section); historical compatibility is governed by the existing Octopus protocol-routing design and store import/export behavior.

## Global Constraints

- Node.js `>=22.19.0` and DSH `>=0.2.2-rc.5`.
- Do not add dependencies.
- Do not install/reload the live DSH profile or mutate a live database.
- Do not make real provider requests in tests.
- Preserve real-request `recordRouteFailure`, `recordRouteSuccess`, cooldown, affinity, and `probe_item_id` single-flight cleanup.
- Preserve legacy scheduled-probe tables and import/export fields, but stop all runtime scheduling, HTTP/UI/tool execution and normal reads.
- Regenerate `lib/client-source.js`, `lib/client-source.provenance.json`, and `web/plugin-dist/*` through `npm.cmd run build`; never hand-edit generated output.

## Review Focus

- A request to any removed `/api/v1/channel/probe-models`, `/api/v1/group/probe/*`, `/api/v1/group/iq/*`, or `/api/v1/scheduled-probe/*` route must not dispatch business logic; test 404s while normal health/list routes remain available (Task 1).
- A persisted old `probe` page value must normalize to a valid page instead of crashing, and no monitor query may prefetch; test store/navigation and query keys (Task 2).
- Removing active probe state must not remove real-request cooldown/failover or `probe_item_id` release; test stream retry/failover and route-state cleanup (Task 1).
- Manual channel model discovery must continue to use `/api/v1/channel/fetch-model` and must not call the removed probe endpoint (Task 2).
- Old scheduled-probe tables/data must remain importable/exportable without being scheduled or displayed; test store compatibility and absence of runtime wiring (Task 1).

---

### Task 1: Remove backend active-probe runtime and public APIs

**Files:**
- Modify: `lib/index.js`, `lib/http.js`, `lib/router.js` only where active-probe injection is public/runtime-only, `lib/probe.js` (delete), and any backend helper imports.
- Preserve: `lib/store.js` scheduled-probe schema/CRUD/import/export for compatibility; do not remove those legacy tables in this task.
- Test: `test/http-admission.test.js`, `test/daily-sync-wiring.test.js`, `test/sse-lifecycle.test.js`, `test/route-availability.test.js`, plus a focused backend regression test if an existing fixture cannot express route absence.

**Interfaces:**
- Consumes: existing `createHttpHandler({ store, runtime, archiveFailure, ... })`; existing `createRuntimeManager` real-request retry API.
- Produces: `createHttpHandler` has no `probe` dependency; `apply(ctx)` has no probe scheduler/service; `octopus_gateway` exposes only `status` and `switch`.

- [x] **Step 1: Write failing regression tests** asserting removed HTTP paths return 404 without invoking dispatch, `createHttpHandler` callers no longer need a `probe` fixture, the gateway schema/action list excludes `probe`, and real-request route cooldown/failover tests still pass without active probe results.
- [x] **Step 2: Run the focused backend tests** and observe failures caused by the current probe routes, constructor dependency, and tool schema.
- [x] **Step 3: Remove probe startup/disposal and tool action** from `lib/index.js`; remove the `probe` parameter and all channel/group/scheduled-probe route branches from `lib/http.js`; leave `/channel/fetch-model`, health, stats, groups, logs, balance and normal routing intact.
- [x] **Step 4: Remove only active-probe weighting/injection from `lib/router.js` if required by the tests; retain `probe_item_id`, `releaseRouteProbe()`, cooldowns, affinity, `recordRouteFailure`, and `recordRouteSuccess` for real requests. Keep legacy state fields only where needed for compatibility.
- [x] **Step 5: Delete `lib/probe.js` and remove dead imports, then run the focused backend suite and the existing route/stream retry tests to verify RED→GREEN and preserved failover.

### Task 2: Remove frontend monitor UI, APIs, and probe controls

**Files:**
- Modify: `web/src/stores/app.ts`, `web/src/lib/page-preload.ts`, `web/src/components/app.tsx`, `web/src/components/candidate-application.tsx`, `web/src/components/modules/channel/FormGrants.tsx`, `web/src/components/modules/group/Card.tsx`, `web/src/components/modules/group/MemberStatus.tsx`, `web/src/components/modules/group/ItemList.tsx`, `web/src/components/modules/group/index.tsx`, `web/src/api/channel.ts`, `web/src/api/group.ts`, `web/src/provider/locale.tsx`, and locale files.
- Delete when unreferenced: `web/src/api/scheduled-probe.ts`, `web/src/components/common/ProbeButtons.tsx`, `web/src/components/modules/scheduled-probe/`, and `web/src/locales/scheduled-probe.*.json`.
- Test: `web/test/page-loading.test.mjs` (or existing extension), `web/test/search-shortcut.test.js`, `web/test/channel-layout.test.js`, `web/test/channel-protocol-state.test.mjs`, and affected UI/locale tests.

**Interfaces:**
- Consumes: backend route removal from Task 1; existing `fetch-model` API and normal group runtime/cooldown fields.
- Produces: `Page` excludes `probe`; persisted `probe` values normalize to `home`; no scheduled-probe query/import/render path remains; manual model discovery uses the normal fetch-model flow; normal group health/cooldown display remains.

- [x] **Step 1: Add failing frontend tests** for no `probe` navigation/preload/query, old persisted page normalization, no monitor imports in the generated source, and manual model discovery not using `/channel/probe-models`.
- [x] **Step 2: Run affected web tests** and observe failures against the current monitor page and probe API wiring.
- [x] **Step 3: Remove the monitor page/nav/preload/lazy imports, normalize legacy `probe` page state to `home`, remove scheduled-probe locale/API/component files, and remove probe controls while preserving channel model discovery and group cooldown/member identity rendering.
- [x] **Step 4: Run all affected web tests from `web` and verify TypeScript compilation catches no stale imports.

### Task 3: Rebuild artifacts, full verification, and review

**Files:**
- Modify generated outputs only through the build scripts: `lib/client-source.js`, `lib/client-source.provenance.json`, `web/plugin-dist/*`.
- Update: `.superpowers/sdd/2026-12-30-remove-active-probe-monitor/progress.md` with task evidence, rulings, final checks, and any deferred minor findings.

**Interfaces:**
- Consumes: completed backend and frontend changes from Tasks 1–2.
- Produces: clean generated artifacts, passing backend/web/build/material/isolated clean-build checks, and a reviewable uncommitted branch.

- [x] **Step 1: Run `npm.cmd test`, web `node --experimental-vm-modules --test test/*.test.mjs`, `npm.cmd run build`, `npm.cmd run build:check`, and `npm.cmd run materials:check`; inspect failures rather than weakening tests.
- [x] **Step 2: Run the existing offline frozen clean-build check with `DSH_OCTOPUS_TMP` under the workspace temp directory and confirm `changed:[]`, `missing:[]`, and `passed:true`.
- [x] **Step 3: Run `git -c core.whitespace=cr-at-eol diff --check`, inspect `git diff --stat`/`git status`, and search source and generated output for active probe route/tool/page references, excluding preserved legacy store compatibility fields.
- [x] **Step 4: Perform a fresh whole-branch review of the final diff against this plan and the analysis document; fix only validated Critical/Important findings with RED→GREEN tests, and record deferred minors/rulings in the ledger.

## Final Acceptance

- No active probe scheduler/service, HTTP route, DSH tool action, monitor page, probe API hook, or probe control remains reachable.
- Real-request cooldown/failover and `probe_item_id` single-flight behavior still pass their regression tests.
- Legacy scheduled-probe data remains backward-compatible but is not read or executed by normal runtime/UI.
- Backend, web, build, materials, and isolated clean-build checks are green; no live profile/database was changed.
