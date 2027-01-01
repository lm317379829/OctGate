# Octopus 协议选择与图像工具设计

## 意图

让一个渠道可用下拉框设置默认 wire protocol，模型可覆盖默认值；Octopus 网关应原生发现并转发 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Google Gemini。OpenAI Image Generation/Edit 作为可由支持工具调用的 Chat Completions / Responses 模型触发的内置 DSH 工具，不再要求用户把它们当作聊天协议授权。

## 目标与非目标

- 目标：协议选择直观；同渠道不同模型可走不同协议；模型刷新不重置手动覆盖；旧配置升级后继续按原路径工作。
- 目标：Gemini 原生模型发现、认证、请求编码及流式响应解析；覆盖文本、思考/用量（存在时）和 function calling。
- 目标：生成/编辑图像使用当前 Octopus 会话选中的渠道凭据、代理、路径及自定义 Header；编辑使用当前会话最近一张未 offload 的用户图像；输出保存为 DSH image attachment 并返回模型可见图像内容。
- 非目标：非 OpenAI 图像服务、音频/视频生成、批量图像编辑；改动不触碰其他 DSH 插件或数据库文件。
- 反目标：切协议改变渠道 key/base URL；编辑工具读取其他 session 或接受任意本机路径/任意附件引用；隐式直连代理失败请求。

## 现状和约束

- 插件源码位于工作区 `临时文件/Octopus`，当前已通过目录链接安装到 desktop profile；构建后须由 plugin manager 确认安装结果并按提示重启，不能手改 profile 包。
- DSH runtime 是 `0.4.0-rc.1`，Node 要求沿用插件的 `>=22.19.0`；不增加依赖，使用内置 `fetch`/已有 `undici`、`tools`、`sessions` 和 DSH `attachments` 服务。
- `lib/constants.js` 当前只有 Chat / Responses / Anthropic / Image 位；`lib/upstream.js` 只构造/解析前三种聊天协议，`selectProtocol()` 优先级固定；`fetchUpstreamModels()` 同时探 OpenAI 与 Anthropic。
- `channel_grants.protocols` 是每模型每 key 的既有位掩码；通道/模型配置、SQLite 自动迁移和完整备份导入导出在 `lib/store.js`；连接 UI 是 `web/src/components/modules/channel/Form.tsx`，模型授权矩阵是 `FormGrants.tsx`。
- DSH `tools.register()` 支持带图像 ContentBlock 的渲染结果；`sessions.get(agent.id)` 可读取该 session；`attachments.saveImage()` 持久化图像。图像请求目标沿用已通过 DSH 实测的限制：每张硬/软上限 1 MiB、尺寸上限 2000px。

## 方案比较

1. **A：只加协议总开关**——实现较少，但一个渠道只能配置一种协议，无法满足混合 API 网关。
2. **B：渠道默认协议 + 模型覆盖（选定）**——常见模型继承渠道默认值，需要时逐模型选择；现有 grant 位掩码作为既有凭据/协议路由保留，并让明确的模型覆盖优先，未迁移配置保持旧协议选择顺序。适合已有多协议渠道且旧数据要继续工作。
3. **C：每个 grant 独立下拉，不设渠道默认**——表达力高但要逐模型×key 操作，增加设置复杂度，也不符合所选的 DSH 风格默认项。

## 设计

### 协议选择与持久化

- 渠道提供 `default_protocol`，限定一个协议：`openai-chat-completions`、`openai-responses`、`anthropic-messages`、`google-gemini`。连接页显示带协议名称的下拉框和对应的可编辑默认路径；图片 generation/edit 路径从连接页移除，按 OpenAI 图片 API 内置默认 `/v1/images/generations` 与 `/v1/images/edits`，旧字段暂留数据库/导出格式以免丢旧 preset 信息。
- `channel_models` 增加可空 `protocol_override`；null 表示继承渠道默认值。有效协议优先级为：显式模型覆盖 > 旧 `channel_grants.protocols` 依现有 `selectProtocol()` 选择结果 > 渠道默认协议。模型覆盖对该模型全部凭据一致生效；不覆盖时旧 grant 仍保留原来的 per-key 路由。协议位仅决定旧授权的 wire protocol，不是 grant 存在的 ACL；显式覆盖可换协议，但必须仍有该 model/key 的 grant，不能借此创建或扩大凭据/模型授权。
- 手动新增模型默认继承渠道协议；模型下拉显示「继承渠道默认」和四个协议；刷新目录只增加模型/授权，不改已有覆盖。
- 旧数据库迁移给渠道默认值写入 Chat，但有非零旧 grant 的模型仍优先按其旧协议走；导入/导出包含新字段，缺少新字段的旧 dump 可继续导入。
- Channel 级 API key 和 Chat/Responses 的 Bearer auth 保留；Anthropic 继续用 `x-api-key` + `anthropic-version`；Gemini 使用 Google Generative Language API：models discovery GET `/v1beta/models?key=…`，生成/流式为 `models/{model}:streamGenerateContent?alt=sse&key=…`（非流式可用 `:generateContent`），保留通道代理与自定义 Header。

### 图像工具

- 注册 `octopus_image_generation` 与 `octopus_image_edit` DSH tools；schema 清晰约束 prompt、可选 image model/size/quality 等参数。
- 工具仅可从 Octopus provider 当前请求路由到 Chat Completions 或 Responses 的 session 使用；session 当前模型/分组解析出的 grant 提供渠道、Key、代理、路径和 headers。group 的自动/故障切换按 Octopus 既有选择和重试规则处理；无法获得有效 grant 或 API 不支持图像端点时返回明确错误。
- Generation 调 `/v1/images/generations`，Edit 调 `/v1/images/edits`，默认图像模型 `gpt-image-1`；若工具允许覆盖 image model，由工具参数显式传递。Edit 从当前 session 最近的非 offloaded user image 取输入，缺图时拒绝；不接受路径和跨 session 引用。
- 仅接受 `data[0].b64_json` base64 图片响应；拒绝 URL-only/缺失 base64 的响应，完全不进行远程 URL 下载以避免 SSRF。校验格式/大小后用 DSH `attachments.saveImage()` 保存，tool render 返回 ImageBlock；保持 abort 信号传播，不在日志中持久化密钥或原始 base64。

## 验收

1. 四协议下拉变更保存/重开一致；每模型 override 优先于默认，清除 override 退回默认；刷新不丢 override。
2. 对旧数据库与旧 dump，升级后 key、模型、分组、Headers 及现有 Chat/Responses/Anthropic 路由保留；备份往返保留新字段。
3. Gemini mock 覆盖发现列表、API-key URL 编码、代理/自定义 headers、SSE 文本/function call/usage/error/cancel；现有三协议测试不回归。
4. 两个图像工具分别验证必须存在 grant、模型覆盖只改协议不扩大 Key 权限、路由路径/headers、group model resolution、generation base64 输出、edit 最近图像、缺图与不支持错误、URL-only 响应拒绝、attachment 保存、取消；不得真实调用供应商 API。
5. Web 类型检查、完整插件 Node tests、web tests、clean build 和 release material check 通过；安装后的插件状态与实际配置 UI 再核验。

## 留给实施者的决定

- 将协议选择 helper 置于共享的小模块或 `lib/upstream.js`，以最少重复接入 model discovery、probe 和 adapter。
- 延续项目现有组件/locale 风格；对无法在工具参数中可靠表达的大图片 API 选项采用供应商明确默认值，并在 tool schema 描述其可覆盖项。
