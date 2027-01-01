# Channel Input and User Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the channel concurrency limit easy to edit from `0` and provide accurate, detailed user guidance in the README and localized plugin descriptions.

**Architecture:** A small pure helper parses the input draft while the form keeps a controlled string separate from the existing numeric state. Documentation work updates the package README and the existing locale metadata, with regression checks for the editing contract and user-facing claims.

**Tech Stack:** TypeScript/React, Node.js `node:test`, JSON locale metadata, Markdown, existing pnpm build/material checks.

**Spec:** `docs/superpowers/specs/2027-01-01-channel-zero-input-and-guide-design.md`

## Global Constraints

- Keep the stored/API contract numeric: a non-negative safe integer; `0` means no concurrency limit.
- No change to concurrency enforcement, persistence schema/API, provider routing, or defaults.
- No dependency changes; preserve unrelated dirty worktree changes; no reset, checkout, stage, commit, or push.
- Do not add `meta.detail`: DSH’s current plugin-details guidance uses that field for a single-image document, while an undeclared detail falls back to the package README.
- Do not claim unverified behavior in the guide; reconcile existing install/update/security caveats with current source and installed DSH docs.
- Use “章鱼” for Chinese-facing brand text; keep package names, CLI commands, provider IDs, URLs, internal identifiers, and English branding intact.

## Review Focus

- Empty draft must remain editable while meaning `0`/unlimited at save — test in Task 1.
- Deleting `0` and typing a replacement must not restore the leading zero or move the caret — test in Task 1.
- Negative, decimal, exponent, non-digit paste, and unsafe integers must remain visibly invalid and block saving — test in Task 1.
- Existing positive limits, leading-zero digits, and the `Number.MAX_SAFE_INTEGER` boundary must normalize without changing the persisted numeric contract — test in Task 1.
- Localized plugin metadata must preserve exact identifiers and current first-use instructions — test in Task 2; README prose claims must be verified against source and DSH docs during manual review.

---

### Task 1: Editable channel concurrency limit

**Files:**
- Create: `web/src/components/modules/channel/concurrency-limit-input.ts`
- Modify: `web/src/components/modules/channel/Form.tsx`
- Create: `web/test/channel-concurrency-input.test.mjs`
- Modify: `web/test/channel-balance-ui.test.mjs`

**Interfaces:**
- Produces: `parseConcurrencyLimitDraft(input: string): { draft: string; value: number | undefined; valid: boolean }`.
- Contract: `''` is valid and maps to `0`; digit-only input maps to a non-negative safe integer; invalid input returns `value: undefined` and `valid: false` while preserving `draft`.

- [x] **Step 1: Add parser and rendered-form regression tests** for empty draft, `0`, `0007`, `Number.MAX_SAFE_INTEGER`, one above the safe-integer limit, negative, decimal, exponent, and non-digit paste. Use the existing parent-form harness in `channel-balance-ui.test.mjs` to assert that the rendered controlled field can clear its initial `0`, accept a replacement at the start, disables Save for invalid drafts, and canonicalizes a valid/empty draft to its numeric text on blur.
- [x] **Step 2: Run focused tests and verify expected RED** because the parser helper and string-draft integration are not present.
- [x] **Step 3: Implement `parseConcurrencyLimitDraft(input: string)` and integrate a string draft in `Form.tsx`**. Keep `max_concurrent_requests` numeric, map an empty draft to `0`, represent invalid input with `Number.NaN`, add `validMaxConcurrentLimit` to the existing `persistable` guard, set the field to text with `inputMode="numeric"` and `aria-invalid`, and canonicalize valid input on blur.
- [x] **Step 4: Run focused tests and the complete Web suite**; confirm invalid values cannot be saved and existing channel form behavior remains unchanged. Initial focused 12/12 and complete Web 332/332; after final review added rendered blur/save regression, focused 13/13 and complete Web 333/333.

### Task 2: README and plugin descriptions

**Files:**
- Modify: `README.md`
- Modify: `locale/en.json`
- Modify: `locale/zh.json`
- Modify: `locale/zh-Hant.json`
- Modify: `package.json`
- Create: `test/plugin-description.test.js`

**Interfaces:**
- Consumes: the current exported plugin locales and verified implementation behavior; no new runtime interface.
- Produces: a Chinese-first package README and concise localized `meta.title` / `meta.description` values; retain English `Octopus` branding and all code identifiers.

- [x] **Step 1: Add runtime metadata assertions** for the Chinese title `章鱼聚合网关`, English title `Octopus gateway`, non-empty localized descriptions, first-use instructions, and exact package/provider identifiers. Do not add grep-only tests for README prose; manually verify the guide’s claims against source and DSH docs.
- [x] **Step 2: Run the focused documentation test and verify expected RED** on current short descriptions or missing guide coverage. RED: 3 tests, 2 pass/1 fail on the old Chinese title.
- [x] **Step 3: Expand the root README** into an end-to-end guide: installation and activation, first channel setup, credentials/model discovery and grants, group selection/failover, protocols and model settings, balance/pricing/logs, image tools, backup/security, and verified limitations. Keep exact DSH UI labels and avoid stale restart or monitoring claims; manually checked channel/group steps and protocol precedence against source.
- [x] **Step 4: Update `locale/en.json`, `locale/zh.json`, `locale/zh-Hant.json`, and the English `package.json` manifest description** with accurate core capabilities and first-use instructions; use “章鱼” for Chinese-facing plugin branding and retain package/provider/CLI identifiers.
- [x] **Step 5: Run the focused documentation test and validate all edited JSON**; confirm locale-specific copy is readable and factual. GREEN: 3/3; test loads/parses all three locale files and the manifest.

### Task 3: Full verification and final review

**Files:**
- No additional product files; update this plan only after evidence is collected.

- [x] **Step 1: Rebuild release outputs before validation** because `package.json` and README are release inputs. Root `pnpm run build` passed (Vite 3167 modules, standalone ModuleLoader 3172 modules, source client 102 locked packages); final `build:check` also freshly rebuilt and passed.
- [x] **Step 2: Run all backend tests** with bundled Node and VM modules enabled: `node --experimental-vm-modules --test test/*.test.js` from the repository root; 593/593, exit 0.
- [x] **Step 3: Run all Web tests and typecheck**: `node --experimental-vm-modules --test test/*.test.mjs` from `web/`, then TypeScript `tsc --noEmit`; final Web suite 333/333 and typecheck exit 0.
- [x] **Step 4: Run release checks**: `pnpm run build:check`, `pnpm run materials:check`, and `node scripts/build-client.mjs --check`; all exit 0, 144 reference files / 142 packages / 159 licenses, no missing or blocking materials, generated client matches.
- [x] **Step 5: Review only this task’s scoped diff and run `git diff --check`**; preserve all unrelated dirty changes and do not stage or commit. Review found no Critical issues; the missing planned blur regression was re-graded Important and fixed test-first. Two documentation findings remain deferred Minor items (see ledger).
- [x] **Step 6: Mark this plan complete with observed test totals, build/material results, and residual limitations.** No production behavior changed in the review fix; the README clarity/restart items remain deferred Minor findings.
