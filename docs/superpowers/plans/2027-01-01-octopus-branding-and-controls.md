# 章鱼网关文案与控制项实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成用户确认的七项文案、仓库标识、Token 输入和模型发现行为调整，同时保留旧配置兼容与现有脏工作树。

**Architecture:** 复用 Web 现有 K/M 十进制 token parser，在渠道表单单独保留原始文本草稿并将有效值规范化为数字。通过 locale 与入口组件更新可见文案；Host adapter 只调整模型发现/显示，不改变内部组模式或旧 `auto` 的解析能力。仓库公开引用与本地 origin 指向新仓库，历史 upstream 不变。

**Tech Stack:** Node.js bundled runtime、ESM、TypeScript/React、Node test runner、pnpm/Vite、Git remote config。

**Spec:** `docs/superpowers/specs/2027-01-01-octopus-branding-and-controls-design.md`

## Global Constraints

- K=1,000、M=1,000,000；保存/API 仍用正安全整数。
- 中文名称为“章鱼网关·{分组名}”；failover 自动模型标签为“自动·故障转移”；manual 的 `auto` 仅从发现列表隐藏，`resolveModel` 仍兼容。
- `origin` 为 `https://github.com/lm317379829/OctGate.git`；`upstream` 保留 `AzlmZ-del/Octopus`。
- 不改 package/plugin ID、数据库、内部 `manual`/`failover` ID 或 `reference/upstream-v0.13.13/`。
- 不安装依赖、不提交或推送；保留工作树既有的大量脏状态，禁止 reset/checkout/restore 或覆盖无关更改。

## Review Focus

- 输入 `1K`, `1k`, `1M`, `1m` 分别得到 1,000 / 1,000 / 1,000,000 / 1,000,000；测试归入 Task 1。
- 草稿 `1K` 不因输入中间态而回显为 `1000`；非法、零、分数及超安全范围不能保存；测试归入 Task 1。
- locale 三套文案及 DSH 标题无中英文遗漏；测试归入 Task 2。
- manual 列表隐藏 `auto`，failover 列表显示名为“自动·故障转移”的 `auto`，两种模式都能 resolve 历史 `auto`；测试归入 Task 4。
- 新仓库 URL 不改历史 upstream；Task 3 用 source/package 检查和 `git remote get-url` 验证。

---

### Task 1: 渠道交接 Token 上限的 K/M 输入

**Files:**
- Modify: `web/src/components/modules/channel/Form.tsx`
- Create: `web/src/components/modules/channel/handoff-token-input.ts`
- Reuse: `web/src/components/modules/channel/capability-input.ts` (`parseCapabilityTokenCount(input: string): number | undefined`)
- Test: `web/test/channel-session-handoff-settings.test.mjs`, `web/test/model-capability-input.test.mjs`, `web/test/handoff-token-input.test.mjs`

**Interfaces:**
- Consumes: `parseCapabilityTokenCount(input: string): number | undefined`；已接受 K/k/M/m，使用十进制并拒绝无效/非安全值。
- Produces: `parseHandoffTokenInputDraft(input: string): { draft: string; value: number | undefined; valid: boolean }`；始终原样保留 `draft`，有效输入返回 canonical number，空白或异常输入返回 `value: undefined, valid: false`。表单将有效 value 写入 `state.handoff_max_tokens`，无效时写入 `NaN` 阻止保存；API/ChannelDetail schema 不变。

- [x] **Step 1: 增加回归断言**：在 `channel-session-handoff-settings.test.mjs` 断言 handoff 字段用文本输入并调用 draft helper；在 `model-capability-input.test.mjs` 增加 `1K`，并保留 `256k`, `1M`, `1m`，分别断言结果 1,000 / 256,000 / 1,000,000 / 1,000,000；`handoff-token-input.test.mjs` 断言 `1K` 草稿原样保留且 canonical value 为 1,000，非法文本保留草稿并标 invalid。
- [x] **Step 2: 跑 RED**：在 `web/` 执行 bundled Node `--experimental-vm-modules --test test/channel-session-handoff-settings.test.mjs test/model-capability-input.test.mjs test/handoff-token-input.test.mjs`；RED 复现文本输入/handoff helper 缺失，3 项失败。
- [x] **Step 3: 实现**：实现 `parseHandoffTokenInputDraft(input: string)`；改为文本输入并单独维护原始 token 草稿，复用 `parseCapabilityTokenCount` 更新 canonical numeric state；无效输入保持草稿并将 canonical 值置 invalid，沿用现有保存校验。
- [x] **Step 4: 跑 GREEN**：初始聚焦 12/12、full Web suite 324/324；review 发现 invalid token 草稿在关闭/重开 handoff 后与回退数值不同步，补充 invalid → off → on 与有效缩写保留回归后聚焦 15/15；最终 full Web suite 329/329 通过。

### Task 2: 中文文案与网关标题

**Files:**
- Modify: `web/src/locales/en.json`, `web/src/locales/zh_hans.json`, `web/src/locales/zh_hant.json`
- Modify: `web/src/components/floating-modal.tsx`, `web/src/dsh/launcher.ts`, `web/src/dsh/register-launcher.ts`
- Test: `web/test/channel-session-handoff-settings.test.mjs`, `web/test/floating-modal.test.mjs`, `web/test/dsh-launcher.test.mjs`, `web/test/dsh-register-launcher.test.mjs`

**Interfaces:**
- Consumes: existing locale keys; no key/schema changes.
- Produces: simplified-Chinese `fixedSubsessionSkill=启用子会话`, `customHeader=自定义请求头`, `customHeaderKey=Header 键`, `customHeaderValue=Header 值`, Chinese title `章鱼网关`; traditional Chinese uses equivalent traditional-script terms; English copy remains natural and branded `Octopus Gateway`.

- [x] **Step 1: 更新测试**：locale test 断言三种语言的新文案；组件测试断言中文 modal/launcher/register label 为“章鱼网关”、英文仍为“Octopus Gateway”。
- [x] **Step 2: 跑 RED**：bundled Node 聚焦命令复现 4 项旧文案/标题失败（after correcting one test-only `const`→`let` mistake; no product changes before RED）。
- [x] **Step 3: 更新 locale 与标题**：分别更新三套 copy，并将所有中文 launcher/modal/a11y title 改为“章鱼网关”。
- [x] **Step 4: 跑 GREEN**：聚焦 31/31 与 full Web suite 324/324 通过。

### Task 3: 新仓库标识与 origin

**Files:**
- Modify: `web/src/components/source-link.tsx`, `web/src/components/modules/setting/Info.tsx`, `package.json`, `README.md`, `NOTICE.md`
- Create: `web/test/repo-link.test.mjs`
- Modify local Git configuration only: `.git/config` `origin` URL

**Interfaces:** 无运行时 API 变化；用户-facing link、package repository/homepage、README clone URL 与 NOTICE 当前 origin 文案都指向 `lm317379829/OctGate`，upstream attribution 保持原有历史说明。

- [x] **Step 1: 增加 source-link 回归测试**：`repo-link.test.mjs` 渲染 SourceLink 与 SettingInfo 的实际 React element tree，并验证 package repository/homepage 均使用新仓库。
- [x] **Step 2: 跑 RED**：bundled Node 执行 `--experimental-vm-modules --test test/repo-link.test.mjs`；2/2 测试按旧 UI/metadata URL 失败。
- [x] **Step 3: 更新仓库引用**：改 UI links、package repository/homepage、README clone URL 和 `cd OctGate` 示例、NOTICE 当前 origin 文案；未改 package 名、插件 ID、dependency lockfiles。
- [x] **Step 4: 更新本地 origin**：`git remote set-url origin https://github.com/lm317379829/OctGate.git`；保留 `upstream`。
- [x] **Step 5: 验证**：web/src 无旧活动 origin，package/README 指向新仓库；origin=`https://github.com/lm317379829/OctGate.git`，upstream=`https://github.com/AzlmZ-del/Octopus.git`。

### Task 4: 分组 provider 名与自动模型发现

**Files:**
- Modify: `lib/adapter.js`
- Test: `test/model-config-integration.test.js`, `test/adapter-display-name.test.js`

**Interfaces:**
- Consumes: group modes remain `manual` / `failover`; `AUTO_MODEL` value and `resolveTarget` remain unchanged.
- Produces: `providerInfo().name` for a group is `章鱼网关·${group.name}`; failover’s synthesized model name is `自动·故障转移`; manual `listModels()` omits only synthesized `auto` and still lists real members; `resolveModel(provider, 'auto')` remains callable for compatibility.

- [x] **Step 1: 写 failing tests**：provider/group name exact string; failover list contains `auto` named “自动·故障转移”; manual list excludes `auto`, includes actual members; manual `resolveModel(..., 'auto')` remains supported.
- [x] **Step 2: 跑 RED**：聚焦命令 9 tests / 7 pass / 2 fail，复现旧 provider name `Octopus · fixture group` 与 failover auto label `自动 · failover`。
- [x] **Step 3: 实现**：`listModels` 仅为 manual 模式排除合成 auto 项；`modelInfo` 为 failover 使用“自动·故障转移”；`providerInfo` 使用“章鱼网关”新中文分组前缀。不改 resolve 路径和内部模式值。
- [x] **Step 4: 跑 GREEN**：最初聚焦命令 9/9 通过；后用户要求标签改为“自动·故障转移”，测试 RED（4 pass / 1 failing test）后改实现，聚焦 9/9 与完整 Host 590/590 通过。

### Task 5: 构建、全量验证与差异审查

**Files:**
- Regenerate only through existing build: `lib/client-source.js`, provenance and Web `plugin-dist` artifacts as required.
- Review: all Task 1–4 files and scoped generated outputs.

- [x] **Step 1: 构建与刷新 provenance**：先构建 Web/plugin 与 package 输入哈希，再运行 `build:check`、`materials:check`；均 exit 0。最终 build: Vite 3166 modules, standalone ModuleLoader 3171 modules, source client 102 locked packages. `build:check` reconfirmed 102 packages and one loader registration; `materials:check`: 144 refs, 142 packages, 159 licenses, no missing/blockers, final client SHA256 `e570e77d0e8ef477182e5bff02e6d7a158aed0fcd6692c8e07fc77654ea8bccd`.
- [x] **Step 2: 全量 Web 测试和类型检查**：bundled Node full Web suite 329/329 and TypeScript `tsc --noEmit` exit 0, both after final toggle-draft fix.
- [x] **Step 3: 全量 Host 测试**：bundled Node backend suite 590/590, exit 0 (final log `临时文件/20270101-0544-final-backend-suite.log`).
- [x] **Step 4: 审查**：检查 repo strings/locales/adapter and generated outputs; verified origin=`https://github.com/lm317379829/OctGate.git`, upstream unchanged=`https://github.com/AzlmZ-del/Octopus.git`; package/lockfiles unchanged. Read-only review initially found stale token draft/value after invalid-input toggle; added state-sync helper and invalid → off → on + valid-draft tests, then reviewer rechecked: no Critical/Important/Minor findings. Scoped `git diff --check` passed; generated third-party license comment trailing spaces remain build-produced and were not hand-edited. Broad pre-existing dirty worktree preserved; no commit/push/reset/checkout/restore.
