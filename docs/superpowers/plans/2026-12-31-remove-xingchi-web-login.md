# 星驰网页登录移除实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 完整移除星驰网页登录功能及专属代码，并删除其 Host 凭据记录，同时保留独立余额功能。

**Architecture:** 删除网页登录 UI、Host route/service/browser automation 及旧客户端实现。通过 DSH credentials service 的 list/delete API 做幂等、精确前缀清理；独立余额路径不变。Web 与 legacy 两个客户端都由现有构建脚本重新生成。

**Tech Stack:** Node.js 22.19+、ESM、TypeScript/React、Node test runner、pnpm/Vite、DSH credentials Service。

**Spec:** `docs/superpowers/specs/2026-12-31-remove-xingchi-web-login-design.md`

## Global Constraints

- 只删除 `octopus/xingchi-login-<正安全整数渠道ID>` 凭据；不读取值、不触碰其它 CredentialKey。
- 保留独立余额查询、`balance-token`、渠道余额配置和 `lib/balance.js`。
- 不增加依赖，不改 schema，不调用真实上游，不提交或推送。
- 保留既有脏工作树；不 reset、checkout、restore 或覆盖无关改动。
- Host 凭据清理只在新插件代码实际加载后执行；已按用户授权对当前已启用的 linked 插件执行重组。若运行日志未提供清理计数，必须明确记为未知，不得推断已删除条数。

## Review Focus

- 类似前缀或无效/超出安全整数范围的键必须保留；Task 1 测试精确匹配规则。
- 凭据服务缺失、枚举失败或单条删除失败不能导致 Host 插件崩溃；Task 1 测试容错并仅报告非敏感计数。
- GET/POST 登录 API 删除后不得继续路由；Task 1 断言返回未路由结果。
- 两套客户端都不得残留网页登录组件/API 调用；Task 2 检查源与生成 bundle。
- 余额查询及无关凭据不受影响；Task 1/2 保留余额 API/UI 测试并断言非目标键未删。

---

### Task 1: 移除 Host 登录 API/服务并清理历史凭据

**Files:**
- Create: `lib/legacy-xingchi-credential-cleanup.js`
- Modify: `lib/http.js`, `lib/index.js`, `test/http-admission.test.js`
- Create/modify: `test/xingchi-login-removal.test.js`
- Delete: `lib/xingchi-login.js`, `lib/xingchi-login-browser.js`, `test/xingchi-login.test.js`, `test/xingchi-login-browser.test.js`

**Interfaces:**
- Produces: `async function deleteLegacyXingchiLoginRecords(credentials): Promise<{ deleted: number; failed: number }>`；对 `credentials.listRecords()` 返回项只读取 `key` 字符串，对符合 `^octopus/xingchi-login-[1-9][0-9]*$` 且后缀为 safe integer 的键调用 `credentials.deleteRecord(key)`。不读 credential record 值。

- [x] **Step 1: 写清理 helper 的失败测试**：记录固定为匹配键、相似前缀键、非数字/零/超安全整数后缀、其它插件键；断言只删除匹配合法键、从不调用 `readRecord`，并覆盖无 service / list 失败 / 单个 delete 失败。
- [x] **Step 2: 跑 RED**：`C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/xingchi-login-removal.test.js`；当前 helper 不存在或行为未实现时测试失败。
- [x] **Step 3: 实现 `deleteLegacyXingchiLoginRecords`**：逐条尝试删除匹配记录，汇总成功/失败数量；调用方只输出计数或固定非敏感错误消息。
- [x] **Step 4: 写 Host route 删除回归测试并跑 RED**：在 `test/http-admission.test.js` 用 owner peer 对 GET 和 POST 请求登录路径，断言两者均为 404；运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/http-admission.test.js`，旧 route 仍存在时应稳定失败。
- [x] **Step 5: 删除登录 Host service/route/browser automation**：移除 `createXingchiLoginService`、`openXingchiLogin` 的 import、构造、dispose 和 `createHttpHandler` 参数/route；删除两个专属 Host 实现文件及其旧功能测试。
- [x] **Step 6: 接入凭据迁移**：在 `apply` 以非阻塞、失败可见方式启动幂等清理，不改变独立 balance-token 注入和行为。
- [x] **Step 7: 跑 GREEN**：`C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/xingchi-login-removal.test.js test/http-admission.test.js test/balance.test.js`；确认清理和余额路由通过，旧登录 route 不存在。

### Task 2: 移除 Web/legacy UI 与客户端残留

**Files:**
- Modify: `web/src/components/modules/channel/Form.tsx`, `web/test/channel-balance-ui.test.mjs`, `test/xingchi-login-ui.test.js`, `src/legacy/client-prefix.js.txt`
- Delete: `web/src/components/modules/channel/FormXingchiLogin.tsx`, `web/test/xingchi-login.test.mjs`
- Regenerate: `lib/client.js`

**Interfaces:** 无新运行时接口。`FormBalance` 与独立余额功能保持原样。

- [x] **Step 1: 更新登录移除回归测试**：将 `test/xingchi-login-ui.test.js` 改为断言 legacy bundle/source 不含登录组件或 `/api/v1/channel/xingchi-login`，并在余额 UI 测试移除无用 `FormXingchiLogin` mock。
- [x] **Step 2: 跑 RED**：`C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/xingchi-login-ui.test.js`；旧 bundle 中登录实现应使测试失败。
- [x] **Step 3: 删除源 UI**：移除 `Form.tsx` import/渲染点、组件文件、专属 Web 测试；删除 legacy prefix 中 `OctopusXingchiLogin` 定义和余额组件中的调用。
- [x] **Step 4: 重建 legacy bundle**：运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe scripts/build-client.mjs`，只从 `src/legacy/client-prefix.js.txt`、既有模型 UI、suffix 与 adapter inputs 生成 `lib/client.js`。
- [x] **Step 5: 跑 GREEN**：在 Octopus 根目录运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/xingchi-login-ui.test.js test/balance-newapi-ui.test.js test/balance-animation.test.js web/test/channel-balance-ui.test.mjs`；网页登录残留断言通过且 legacy/Web 余额行为继续通过。

### Task 3: 重建 Web bundle、完整验证并审查差异

**Files:**
- Regenerate: `lib/client-source.js`, `lib/client-source.provenance.json`, `web/plugin-dist/client.js`, `web/plugin-dist/client.js.map`, `web/plugin-dist/client-styles.css`, `web/plugin-dist/source-inputs.json`
- Review: `lib/http.js`, `lib/index.js`, `lib/legacy-xingchi-credential-cleanup.js`, `web/src/components/modules/channel/Form.tsx`, `src/legacy/client-prefix.js.txt`, generated clients, tests, superseded channel UI design/plan docs

- [x] **Step 1: 重建当前 Web release client**：Octopus 根目录运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs run build`；应由现有脚本生成客户端和 provenance，并更新既有源哈希。
- [x] **Step 2: 完整后端测试**：在 Octopus 根目录用 bundled Node `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/*.test.js`；预期 0 failures。
- [x] **Step 3: 完整 Web 测试与类型检查**：在 `web/` 运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe --experimental-vm-modules --test test/*.test.mjs`，再运行 `C:\Users\MyPC\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe node_modules/typescript/bin/tsc --noEmit`；预期 0 failures / exit 0。
- [x] **Step 4: 复核生成物和材料**：沿用 Step 3 的 Node + pnpm.mjs 执行 `run build:check` 与 `run materials:check`，均 exit 0；对源码、legacy bundle 和 standalone client 搜索网页登录 route/component，除凭据清理迁移的精确 key prefix 外不得有可运行登录代码。
- [x] **Step 5: 标记旧 UI-cleanup 文档为 superseded**：在 `docs/superpowers/specs/2026-12-31-channel-ui-cleanup-design.md` 和 `docs/superpowers/plans/2026-12-31-channel-ui-cleanup.md` 加注新的完整移除设计取代旧“仅移除提示”范围，避免旧计划继续描述仍在运行的登录组件。
- [x] **Step 6: 审阅精准 diff 与工作树**：确认无依赖/lockfile/schema 变更、无不相关 dirty 文件被覆盖、余额功能保留；独立 review 未发现 Critical/Important 问题。报告 Host 插件是否实际重载及可观察到的凭据清理计数；若计数不可观测，明确报告未知，不得声称已删除特定条数。

## Execution Record

- Final fresh verification: full build succeeded; backend suite exit 0 (588 tests); Web suite exit 0 (321 tests); `tsc --noEmit` exit 0; `build:check` exit 0 (102 lockfile-pinned packages, one reconstructed ModuleLoader registration); `materials:check` exit 0 (144 reference files, 142 packages, 159 licenses, no missing/blockers; release-client SHA256 `7a1e1c7774cea4252cee128b44802b6e21d9d4d7ba8d7e6ee48b172ad108dad9`); `scripts/build-client.mjs --check` reports `Client bundle matches assembly inputs`.
- Source grep found no runtime login component, route, service, or browser-automation references in `lib/`, `web/src/`, or `src/legacy/`. Separate Xingchi balance support remains. No package/lockfile/schema change was made; broad pre-existing dirty worktree was preserved.
- User-authorized `plugin_manager set_plugin` recomposition returned `{stage:'enable', changed:false, application:'applied', warnings:[]}`. Octopus Logs showed `暂无日志`; exact cleanup messages were absent from `C:\Users\MyPC\.dsh\profiles\desktop\hub.log`. No credential values were read. The cleanup hook was triggered by recomposition, but the number of records deleted/failed is **unverified**; do not claim that a specific number of records was removed.
- Independent review found no Critical/Important findings. Its optional Minor suggestion was to add a persistent regression assertion for the standalone Web bundle; the final direct search found no sign-in symbols/API/labels in `web/plugin-dist/client.js`, `build:check` passed, and `source-inputs.json` matches the current form source. No extra test was added; this remains a non-blocking test-coverage improvement, not an unverified artifact concern.
