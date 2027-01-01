# 渠道会话自动交接实施计划

> **给自动化执行者：**必须沿用 `D:\Backup\桌面\子对话.md` 要求的唯一固定持久子会话；实现、调试和验证都在同一子会话中完成，不得另开子会话。主会话负责独立检查最终差异和验证结果。

**目标：**在 Octopus「渠道 → 高级」中增加独立的会话交接与固定子会话开关，并支持可配置阈值、同工作区自动续接和安全归档。

**架构：**把两个开关及轮次/token 上限持久化到渠道配置；根据当前 Octopus 组和模型解析有效策略，通过 DSH 动态 system prompt context 注入对应 skill。达到 4/5 阈值时，旧 Agent 按 skill 生成 `HANDOFF.md`，其中包含当前已 claim 的任务；Host 再创建同 Workspace、同 provider/model 的全新 Session，其首条提示仅要求读取该文件。新 Agent 开始续接后，才给旧 Session 改名并归档。

**技术栈：**Node.js ESM、SQLite `node:sqlite`、React/TypeScript、`node:test`、经 Cordis 核实的 DSH Host 服务。

**设计稿：**`docs/superpowers/specs/2026-12-31-channel-session-handoff-design.md`

## 全局约束

- 未设置新选项的现有渠道保持原行为；两个开关默认关闭。
- 交接上限默认 100 轮、250,000 tokens；触发点为 `floor(limit * 4 / 5)`；轮次上限最小为 5。
- 一个 Octopus 组存在多个符合条件的渠道路由时，采用已启用交接渠道中更严格的上限。
- 通过 `sessionController.create` 传入原 `workspaceId`、唯一 `sessionId` 和源 Agent preset，创建同 Workspace 的全新 Session，不继承旧会话历史。旧标题改为 `originalTitle + YYMMDDHHMMSS`，然后归档；绝不永久删除。
- 不覆盖工作区已有的 `HANDOFF.md`。交接文件由源 Agent 按 packaged skill 写成；Host 不拼接旧事件文本。新 Session 只接收读文件指令，不重放历史或当前输入。
- 源 Agent 的 handoff prompt 未被接收时，`agent/pre-step` 必须 `return next()`。被接收后，当前输入已包含在源 Agent 的 handoff request 中；后续任一步失败都不得归档源会话，也不得把同一 claimed input 再交给 `next()` 重放。若文件生成失败，源 Agent 应正常处理原任务；若新 Session 启动失败，源会话保持可用并可继续任务。
- 保留当前 dirty worktree；不执行 reset、checkout、restore、依赖安装、真实 provider 请求、用户实际 Octopus/DSH 数据库或 profile 变更、commit 或 push。允许编写 schema migration；测试只能用临时或内存数据库。
- 生产代码必须先有失败测试，再实现。固定子会话无法运行 shell；由主会话运行命令并把输出回传。

## 重点审查

1. **旧 SQLite 数据库缺少新列：**迁移要补默认值且保留已有 channel/model rows；由 Task 1 的旧 schema 重开测试覆盖。
2. **非法上限：**空值、非整数、不安全整数、轮数低于 5 应明确拒绝或规范化；由 Task 1 的验证测试覆盖。
3. **路由过滤：**组里可能有不可用渠道、不匹配模型或 `auto`；只依据当前 group/model 的可用成员生效；由 Task 1 的策略测试覆盖。
4. **交接任一步失败：**包括源 Agent prompt admission、handoff 文件写入/读取、新 Session、续接 prompt admission、续接确认、重命名或归档失败；源 Session 应保持可用，输入只交付一次，按 Task 4 的失败顺序测试覆盖。
5. **重复或并发触发：**同一个源 Session 不应同时创建多个续接；由 Task 4 的幂等测试覆盖。

---

### 任务 1：渠道持久化与有效交接策略

**文件：**
- 修改：`lib/store.js`
- 修改：`web/src/api/channel.ts`
- 修改：`web/src/components/modules/channel/state.ts`
- 新建：`lib/session-handoff-policy.js`
- 新建：`test/store-channel-handoff.test.js`
- 新建：`test/session-handoff-policy.test.js`

**接口：**
- 在 `ChannelDetail` 和标准化渠道配置中提供 `handoff_skill_enabled`、`fixed_subsession_skill_enabled` 两个布尔值，以及 `handoff_max_turns`（默认 100，最小 5）和 `handoff_max_tokens`（默认 250000）。
- 提供 `handoffThreshold(limit)` 和 `resolveGroupSkillPolicy(store, provider, model)`；后者返回当前路由启用的 skill flags 和符合条件成员中的最小限制，或在没有启用 skill 时返回 `undefined`。

- [x] **步骤 1：编写失败的存储和策略测试**：新渠道默认值、更新/读取往返、旧 schema 迁移、非法 turn/token 值、`handoffThreshold(100) === 80`、`handoffThreshold(5) === 4`、以及只从符合条件的组成员取最小上限。
- [x] **步骤 2：运行新增后端测试**，确认因字段/helper 不存在而按预期失败。
- [x] **步骤 3：实现渠道默认值、SQLite migration、标准化和往返映射**，改动限定在以上三个文件。
- [x] **步骤 4：实现 `handoffThreshold(limit)` 和 `resolveGroupSkillPolicy(store, provider, model)`**；按现有 `octopus-g<n>` provider 约定解析组，只纳入可用且模型匹配的成员。
- [x] **步骤 5：重跑该任务的聚焦测试**，预期新增持久化、策略、旧数据库重开测试全部通过。

### 任务 2：渠道「高级」控件与本地化

**文件：**
- 修改：`web/src/components/modules/channel/Form.tsx`
- 修改：`web/src/locales/en.json`
- 修改：`web/src/locales/zh_hans.json`
- 修改：`web/src/locales/zh_hant.json`
- 新建：`web/test/channel-session-handoff-settings.test.mjs`

**接口：**
- 使用 Task 1 的 `ChannelFormState` 字段。
- 在 Advanced 区域放置两个互相独立的开关。启用交接后显示轮次/token 输入及阈值预览；默认上限为 100 / 250,000，对应触发点为 80 / 200,000。

- [x] **步骤 1：编写失败的 UI/state 测试**：两个开关默认关闭、配置往返、轮次最小值 5、阈值预览，以及英文/简体中文/繁体中文文案。
- [x] **步骤 2：运行聚焦 Web 测试**，确认控件和文案缺失导致失败。
- [x] **步骤 3：在现有 Advanced 区域添加本地化控件**，使用键 `channel.form.sessionHandoffSkill`、`channel.form.fixedSubsessionSkill`、`channel.form.handoffMaxTurns`、`channel.form.handoffMaxTokens`、`channel.form.handoffThresholdPreview`；两个开关独立，只有交接开关开启时才显示数值输入。
- [x] **步骤 4：重跑聚焦 Web 测试**，预期 state、控件和三种 locale 全通过。

### 任务 3：打包 skill 指引并按活动路由注入

**文件：**
- 新建：`lib/skills/session-handoff.md`（依据 `D:\Backup\桌面\100轮.md`，改为使用配置阈值，而非固定 78–80 轮 / 180–200K）
- 新建：`lib/skills/fixed-task-subsession.md`（依据 `D:\Backup\桌面\子对话.md`）
- 新建：`lib/session-handoff-skills.js`
- 新建：`test/session-handoff-skills.test.js`

**接口：**
- 提供 `registerSessionHandoffSkillContext(ctx, store, skillText) -> disposer`。
- 注册动态 `systemPrompt.context`：只对当前 Octopus group/model 中启用的 skill 返回对应指引；非 Octopus 或未启用的渠道不增加内容。

- [x] **步骤 1：编写失败的 prompt-context 测试**：skill 开关启用/关闭、非 Octopus 隔离、group/model 匹配、渲染轮次/token 阈值。
- [x] **步骤 2：运行聚焦测试**，确认 context provider 尚不存在而失败。
- [x] **步骤 3：加入两份 skill 资源和动态 context 注册**；使用当前 Session 路由和 Task 1 策略，并把配置的触发值渲染进交接指引。通过声明的 `systemPrompt` Host 依赖注册 context。
- [x] **步骤 4：重跑聚焦测试**，确认只注入匹配且已启用的指引，并正确渲染阈值。

### 任务 4：自动交接生命周期与 Host wiring

**文件：**
- 新建：`lib/session-handoff.js`
- 修改：`lib/skills/session-handoff.md`
- 修改：`lib/index.js`
- 新建：`test/session-handoff.test.js`
- 新建：`test/session-handoff-wiring.test.js`

**接口：**
- 提供 `registerSessionHandoff(ctx, store) -> async disposer`。
- 使用 DSH Host 服务 `sessions`、`sessionController`、`tokenMeter`、`workspaceRegistry`、`workingDirectory`、`sessionTitle`、`fs`、`systemPrompt`；在 `lib/index.js` 的 Octopus `inject` 列表声明这些依赖。通过 `workspaceRegistry.resolveBySession(sourceId)` 获取源 Workspace，并以 `sessionController.create({ workspaceId: workspace.id, sessionId: freshSessionId, agentPreset: source.header.agentPreset })` 创建不继承旧历史的新 Session。随后以 `sessionController.selectModel({ sessionId: freshSessionId, provider, model })` 复用源 Session 当前的 provider/model。
- 每次 `agent/pre-step` 根据 `payload.modelSelection.provider/model` 解析策略；以 `payload.turn` 检查轮次阈值，以 `tokenMeter.measure(session, session.requestHeader()).totalTokens` 检查 token 阈值。命中任一已启用路由的 4/5 触发点时启动交接。
- `sessionController.prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue>` 把手动 claim 的输入与 skill 写文件指令发送给源 Session，使用 `mode: 'queue'`；只有 `{ accepted: true }` 后才返回 reject。`sessionController.selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue>` 在新 Session 上复用源 `provider/model`。`sessionController.wait(request: SessionWaitRequest, signal: AbortSignal): Promise<SessionWaitValue>` 等待源/新 Agent 的 assistant output。
- 将已 claim 输入和 handoff skill 指令交给源 Session 的 Agent，要求它按 skill 写入目标 handoff 文件，并在无法写文件时继续原任务。先确认源 prompt admission；未接收则 `return next()`。接收后由 Host 等待源 Agent 的 assistant output，并用 `fs.readText(target, signal)` 验证文件可读。不要把旧 Session events 拼成第二份 transcript。
- `fs.stat(target, signal): Promise<FsInfo | undefined>` 用于选择 `HANDOFF.md` 或唯一时间戳后缀路径并取得版本；`fs.readText(target, signal): Promise<string>` 用于验证源 Agent 文件可读。若脱敏文本与原文不同，用 `fs.writeText(target, sanitized, { kind: 'replaceIfVersion', version: info.version }, signal)` 原子替换。通过 `store.channelDetailGet(channelId)` 读取匹配渠道凭据供 handoff 文件脱敏。
- 文件可读后创建同 Workspace 新 Session，先调用 `sessionController.selectModel({ sessionId: freshSessionId, provider, model })` 保持源路由，再用 `sessionController.prompt({ requestId: randomUUID(), sessionId: freshSessionId, mode: 'queue', content: [{type:'text',text:'Read <handoff-path> and continue'}] }, signal)` 作为唯一首条提示。新 Agent 确认开始续接后，才通过 `sessionTitle.rename(session, title)` 重命名仍存活的源 Session，再调用 `workspaceRegistry.archiveSession(sourceId, { stopActivity: true })` 归档。任何后续失败都保持源 Session 可用且不归档。

- [x] **步骤 1：编写失败的 coordinator 测试**：覆盖 claimed input/唯一目标路径、文件版本并发冲突、配置密钥与通用凭据脱敏、同 Workspace/preset 空白 Session、复用 provider/model、只读文件续接指令、cursor 后 assistant 确认、失败安全、标题与并发抑制。
- [x] **步骤 2：运行聚焦 coordinator 测试**，先观察旧 coordinator 对安全边界测试失败，再完成绿测。
- [x] **步骤 3：实现幂等 coordinator**：source prompt admission 是唯一允许 `next()` 的阶段；后续失败不重放已 claim input。Agent 写 HANDOFF，Host 脱敏并用 version-guarded replacement 防并发覆盖；创建空白同 Workspace/preset Session，选择源 provider/model，只发送读文件指令；仅确认 cursor 之后的新 assistant event 才继续 rename/archive。
- [x] **步骤 4：在 `lib/index.js` 接入 prompt context 与生命周期 listener**，声明经 Cordis 核实的 Host 注入依赖并注册 listener。
- [x] **步骤 5：运行 Host mock 聚焦测试**，验证 admission → Agent 写文件 → Host 读取/脱敏/版本验证 → 新 Session → route selection → read-file prompt → 新 assistant 确认 → 重命名 → 归档；失败分支保持源 Session、不重复交付输入。

### 任务 5：全量验证与构建完整性

**文件：**
- 只在必要时修改任务 1–4 中的测试或资源；不得回退无关 dirty worktree 内容。

- [x] **步骤 1：运行所有后端测试**（通过 bundled Node/pnpm）；597/597 通过。
- [x] **步骤 2：运行所有 Web 测试**；320/320 通过。
- [x] **步骤 3：依次运行 `pnpm run build`、`pnpm run build:check`、`pnpm run materials:check`**（通过 bundled runtime）；全部通过；build/check 确认 102 个锁定包及 loader registration，materials 检查 144 reference files、142 packages、159 license files，missing/blockers 均空。
- [x] **步骤 4：检查 dirty-worktree 状态**；没有 package/lock/profile 或依赖清单变化；保留既有无关 dirty changes。源码 diff whitespace check（排除生成 bundle）通过；两份生成客户端仅有上游许可证注释中既有格式的 `* ` 尾随空格，未手动修改生成文件。
- [x] **步骤 5：只读检查现有 DSH GUI**；在空白新渠道表单 Advanced 看到两个独立关闭开关及条件阈值区域；未切换、未保存；取消后返回渠道列表。
