# 渠道模型能力行内编辑实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在「渠道 → 模型」展开区用中文显示并编辑四项模型能力，只保存当前渠道覆盖，并支持 `k` / `m` 数量简写。

**Architecture:** 为 token 数量与推理等级输入建立小型纯函数和单元测试；在现有 model API hooks 加渠道范围保存 mutation；把现有只读摘要提取/扩展成行内编辑组件，通过现有 query 获取自动值和生效值，并沿用三语 locale。

**Tech Stack:** React 19、TypeScript、TanStack Query、`use-intl`、Node test runner、TypeScript transpileModule 测试夹具。

**Spec:** `docs/superpowers/specs/2026-12-31-channel-model-capabilities-design.md`

## Global Constraints

- Node `>=22.19.0`；DSH `>=0.2.2-rc.5`；不增加依赖。
- 只保存当前渠道 `channel_id` 的能力覆盖；自动值、全局覆盖、分组裁剪和其他覆盖字段必须保留。
- `k` / `m` 后缀大小写不敏感，按十进制倍率 1,000 / 1,000,000 转换；只接受正安全整数，不接受小数或无效后缀。
- 不做真实供应商请求、profile/数据库改动、无关文件清理、commit 或 push；工作树已有的改动必须保留。

## Review Focus

1. `1M`、`1m`、`256k`、`256K`、普通整数及空输入如何解析；小数、零、负数、超安全整数与无效后缀必须阻止提交（Task 1 测试）。
2. 删除单字段覆盖后是否确实回到自动值，且 POST 仍携带其他未编辑覆盖（Task 3 UI 测试）。
3. 推理等级输入留空是否移除覆盖，而专用「设为不支持推理」是否提交 `reasoningEfforts: []`；非法列表必须拒绝（Task 1/3 测试）。
4. 保存 API 报错时草稿是否保留、再次保存是否仍可用（Task 3 UI 测试）。
5. 新建未保存渠道没有 ID 时，不显示可保存的编辑器且不发 `channel_id=0` 的全局写请求（Task 3 UI 测试）。

---

### Task 1: 能力数值与推理等级输入解析

**Files:**
- Create: `web/src/components/modules/channel/capability-input.ts`
- Test: `web/test/model-capability-input.test.mjs`

**Interfaces:**
- Produces: `parseCapabilityTokenCount(input: string): number | undefined`；空白输入返回 `undefined`（用于清除覆盖），非法输入抛出可由 UI 显示的 `Error`。
- Produces: `parseReasoningEfforts(input: string): string[]`；按逗号、中文逗号或空白分隔，去重并按 `lib/model-capabilities.js` 的 `^[a-z][a-z0-9_-]{0,39}$` 校验。

- [ ] **Step 1: 写失败测试**：在 `web/test/model-capability-input.test.mjs` 覆盖 `1M` / `1m` → `1000000`、`256k` / `256K` → `256000`、普通整数、空白输入，以及 `0`、负数、小数、无效后缀和超安全整数抛错；另覆盖推理等级的中英逗号/空白分隔、去重和非法 token。
- [ ] **Step 2: 运行定向测试并确认失败**：`pnpm --dir web exec node --experimental-vm-modules --test test/model-capability-input.test.mjs`；预期因 helper 尚不存在失败。
- [ ] **Step 3: 实现两个纯函数**：在 `web/src/components/modules/channel/capability-input.ts` 实现上述精确接口；数值后缀使用十进制倍率，乘法结果须为正 `Number.isSafeInteger`。
- [ ] **Step 4: 重跑定向测试**：同上命令；预期全部通过。

### Task 2: 渠道级能力保存 API hook

**Files:**
- Modify: `web/src/api/model.ts`
- Test: `web/test/model-capability-api.test.mjs`

**Interfaces:**
- Produces: `ModelCapabilityConfigSaveInput`，字段为 `name: string`、`channel_id: number`、`overrides: Record<string, unknown>`。
- Produces: `useSaveModelCapabilityConfig()` mutation；POST `/api/v1/model/config`，成功后失效与该 `channel_id`、`name` 对应的 `['models', 'capability-config', channelId, name]` query。

- [ ] **Step 1: 写失败测试**：断言 mutation 对 `/api/v1/model/config` 发 POST，body 精确包含模型名、正渠道 ID 和 overrides；断言成功 invalidates 对应 query，不失效 `channel_id=0` 或另一模型的 query。
- [ ] **Step 2: 运行定向测试并确认失败**：`pnpm --dir web exec node --experimental-vm-modules --test test/model-capability-api.test.mjs`；预期 hook/export 缺失。
- [ ] **Step 3: 实现保存类型与 mutation hook**：沿用 `apiRequest` 和 `useMutation` / `useQueryClient` 的既有模式；不新增路由或后端存储。
- [ ] **Step 4: 重跑定向测试**：同上命令；预期通过。

### Task 3: 渠道模型行内能力编辑器和三语文案

**Files:**
- Create: `web/src/components/modules/channel/ModelCapabilityEditor.tsx`
- Modify: `web/src/components/modules/channel/FormGrants.tsx`
- Modify: `web/src/locales/zh_hans.json`
- Modify: `web/src/locales/zh_hant.json`
- Modify: `web/src/locales/en.json`
- Test: `web/test/model-capability-editor.test.mjs`

**Interfaces:**
- Produces: `ModelCapabilityEditor({ modelName, channelId }: { modelName: string; channelId?: number })`，由 `FormGrants` 在移动端与桌面端的模型展开区各渲染一次；替代当前只读 `ModelCapabilitySummary`。
- Consumes: Task 1 parser；Task 2 save mutation；现有 `useModelCapabilityConfig(modelName, channelId)`。

- [ ] **Step 1: 写失败 UI 测试**：使用 TSX/React element fixture 覆盖四个中文标签/英文与繁中文案键、自动值和生效值、四项编辑后 POST 的 `channel_id`、保留未编辑 `overrides`、清除一项后移除该 key、reasoningEfforts 输入留空恢复自动而「设为不支持推理」保存 `[]`、非法输入不调用保存、API 失败后保留草稿；`channelId` 未定义时只显示保存提示且不产生 mutation。
- [ ] **Step 2: 运行定向测试并确认失败**：`pnpm --dir web exec node --experimental-vm-modules --test test/model-capability-editor.test.mjs`；预期组件/locale keys/保存交互断言失败。
- [ ] **Step 3: 实现编辑器与文案**：在新组件内保留自动/覆盖/最终摘要，为四项显示「上下文窗口」「最大输出令牌数」「思考模式」「可选推理等级」及三语译文；上下文/最大输出使用文本输入以支持简写；thinkingMode 选项限定 `effort`、`budget`、`adaptive`、`none`、`deepseek`；reasoningEfforts 支持逗号或空白分隔。输入留空移除覆盖；单独的「设为不支持推理」操作保存空数组 `[]`。保存以 `{ ...data.overrides, ...editedFields }` 为基础并删除已清空字段，避免覆盖其他字段。后端返回错误时展示错误并保留草稿，成功后依 Task 2 刷新详情。
- [ ] **Step 4: 接入两种布局并重跑定向测试**：替换 `FormGrants.tsx` 中两处 `ModelCapabilitySummary` 使用点，确认新建未保存渠道不暴露全局保存入口；重跑 `web/test/model-capability-editor.test.mjs`，预期通过。

### Task 4: 全量检查与生成产物核验

**Files:**
- Verify: `web/src/components/modules/channel/ModelCapabilityEditor.tsx`
- Verify: `web/src/components/modules/channel/FormGrants.tsx`
- Verify: `web/src/api/model.ts`
- Verify: 三语 locale、`web/plugin-dist/client.js` 与相关生成文件

- [ ] **Step 1: 运行全部 Web tests**：`pnpm --dir web test`；预期通过。
- [ ] **Step 2: 构建 Web 客户端与源码镜像**：`pnpm run build`；预期 TypeScript 检查、Vite 构建、plugin bundle 和 `lib/client-source.js` 同步成功。
- [ ] **Step 3: 运行后端与发布物检查**：`pnpm test`、`pnpm run build:check`、`pnpm run materials:check`；预期全通过且无未解释的生成差异。
- [ ] **Step 4: 检查最终工作树差异**：只确认本计划涉及的文件和预期 build 产物；不得回滚或重写此前已有未提交内容，不提交、不推送。
