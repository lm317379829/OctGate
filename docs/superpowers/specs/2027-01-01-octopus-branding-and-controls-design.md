# 章鱼网关文案与控制项调整设计

## 意图

按用户提出的七项调整，统一章鱼网关的中文品牌展示、请求头/子会话文案、仓库入口与分组自动模型展示；让渠道交接 Token 上限支持常见 K/M 缩写。保留已有存储值、内部模式 ID 和手动分组的旧配置解析能力。

## 范围与非目标

- 交接 Token 上限输入接受不带后缀的整数或 `K/k/M/m` 后缀；复用现有纯解析器的十进制规则（K=1,000，M=1,000,000），保存和 API 继续使用正安全整数。编辑过程保留输入草稿，非法/超安全范围的值不能保存。
- “固定任务子会话指引”改为“启用子会话”；“自定义 Header”改为“自定义请求头”，子项改为“Header 键”“Header 值”。英文及繁体中文同步采用自然对应译文。
- 中文网关标题改为“章鱼网关”；提供商分组名改为“章鱼网关·{分组名}”；failover 自动模型显示“故障转移”。英文品牌名不变。
- 仓库入口、npm repository/homepage、README 克隆地址和 NOTICE 当前 origin 描述改指 `lm317379829/OctGate`；本地 Git `origin` 改为 `https://github.com/lm317379829/OctGate.git`。`upstream` 保留为历史上游 `AzlmZ-del/Octopus`，不改 package 名、插件 ID、数据库、渠道/组配置或内部 `manual`/`failover` ID。
- 手动模式的合成 `auto` 模型不再出现在 `listModels` 发现列表中；`resolveModel` 对既有 `auto` 值保持兼容。failover 模式仍展示自动模型。
- 不改 `reference/upstream-v0.13.13/` 的原始上游快照，不触碰无关 dirty files，不安装依赖，不提交或推送。

## 方案与取舍

1. **按现有结构做本地、向后兼容的改动（采用）**：在 Web 表单复用 `parseCapabilityTokenCount` 并增加回归测试，canonical number/API 不变；通过 locale 更新文案；在 Host 模型发现层只隐藏手动模式的 `auto` 项；同步 source links、包元数据和文档，并更新本地 origin。覆盖用户可见名称和实际新建选择，又保留旧配置和上游 provenance。
2. **只改表面文案**：不支持 K/M 输入、不隐藏手动模式自动模型，也不更新仓库 metadata；不满足明确请求。
3. **彻底移除手动模式的 `auto` 模型**：从发现和解析路径一起删除；会使旧保存配置失效，风险高于用户目标，因此不采用。

## 验收

- 单位解析测试覆盖大小写、乘数、空格/非法字符、零、非整数和超安全整数；表单保持原始草稿显示，成功保存时提交换算后的数字。
- 三种 locale 文案断言、提供商自动模型名称及 manual/failover 列表行为有回归测试；已有 `auto` 仍可 resolve。
- 仓库 URL 所有面向用户/包 metadata 的活动引用更新；上游快照和 upstream remote 不变。
- Web、Host 测试、TypeScript、构建与生成物检查通过；只改本次相关内容，保留工作树其它改动。
