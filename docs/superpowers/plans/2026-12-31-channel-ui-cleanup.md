# Channel UI Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **已被取代：**本计划的“仅移除星驰登录提示”部分已被 [`2026-12-31-remove-xingchi-web-login.md`](2026-12-31-remove-xingchi-web-login.md) 的完整移除范围取代；自动思考与冗余推理等级覆盖清理仍为已完成的独立改动。

**Goal:** Remove the fixed Xingchi sign-in hint and clear redundant reasoning-effort overrides when automatic values are selected.

**Architecture:** Keep the existing sign-in component and capability editor. Delete only the static hint rendering; when serializing a draft whose thinking mode is automatic, compare the reasoning-effort override with the automatic value and remove it only on exact equality.

**Tech Stack:** React, TypeScript, `node:test`, existing Web test harness.

**Spec:** `docs/superpowers/specs/2026-12-31-channel-ui-cleanup-design.md`

## Global Constraints

- No backend, persistence-schema, credential-flow, or dependency changes.
- Preserve differing explicit reasoning-effort overrides.
- Preserve all unrelated pre-existing dirty worktree changes; no reset/restore/checkout/commit.

## Review Focus

- User selects automatic thinking but has a differing reasoning-effort override: preserve the override; covered by Task 2 test.
- Automatic value is not an array or override is absent: leave existing serialization behavior safe; covered by Task 2 boundary assertions.
- Xingchi sign-in remains usable after hint removal: covered by Task 1 assertions for controls/status.

---

### Task 1: Remove fixed Xingchi sign-in hint

**Files:**
- Modify: `web/src/components/modules/channel/FormXingchiLogin.tsx`
- Test: `web/test/xingchi-login.test.mjs`

**Interfaces:**
- Keep `FormXingchiLogin({ channelId, baseUrl, active }: { channelId?: number; baseUrl: string; active: boolean })` and its state/action behavior unchanged.

- [x] **Step 1: Write a failing UI assertion** that the fixed hint is absent while the login title, action button, status, and error feedback remain.
- [x] **Step 2: Run the focused Web test** and confirm it fails because the hint is still rendered.
- [x] **Step 3: Remove the hint copy and paragraph only** from all locale branches/rendering; do not change login behavior.
- [x] **Step 4: Rerun the focused Web test** and confirm it passes.

### Task 2: Clear only redundant reasoning-effort override for automatic mode

**Files:**
- Modify: `web/src/components/modules/channel/ModelCapabilityEditor.tsx`
- Test: `web/test/model-capability-editor.test.mjs`

**Interfaces:**
- Keep the existing editor and save mutation interfaces unchanged.
- When a `thinkingMode` draft is blank (automatic) and an existing `reasoningEfforts` override is an array exactly equal to `data.automatic.reasoningEfforts`, omit that override from the save payload. Preserve a non-equal override.

- [x] **Step 1: Add regression tests** for equal-array removal and differing-array preservation when saving automatic mode; also assert the reasoning-effort row remains visible.
- [x] **Step 2: Run the focused editor test** and confirm the equal-array case fails against current behavior.
- [x] **Step 3: Implement the equality guard in draft serialization** without changing unrelated override fields or behavior for other thinking modes.
- [x] **Step 4: Rerun the focused editor tests** and confirm equal values clear while differing values remain.

### Task 3: Verify the combined change

**Files:**
- No additional files.

- [x] **Step 1: Run both focused Web tests** for Xingchi login and capability editor (3/3 and 12/12).
- [x] **Step 2: Run the full Web suite** with bundled Node and verify zero failures (324/324).
- [x] **Step 3: Review the exact diff and worktree** to ensure no backend, credential-flow, persistence, dependency, or unrelated files were changed.
