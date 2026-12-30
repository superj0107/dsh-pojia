# 1.7.0

移除演练台（红队预设 / 技能 / 事实库 / HTTP 桥）并重做工作台；评测台新增两个候选模块。

### 中文

- **演练台整体移除**：`lib/redteam/`、`skills/redteam/`、`presets/redteam/`、`docs/redteam-*`、`lib/drill-grant.js`、`lib/pe-enhance.js`、`lib/pe-rules.mjs` 及配套脚本全部删除；`cordis.patch.yml` 去掉 `dsh-pojia-redteam` / `dsh-pojia-redteam-store` / `dsh-pojia-redteam-ui` 三个条目，不再随包安装演练台。`client.js` 同步重打（-18218 行 / +547 行）。
- **工作台重做**：新增 `lib/workbench-layout.css`、`lib/workbench-redesign.css`，由 `scripts/build-client.mjs` 嵌入 `client.js`；`docs/screenshots/ui-02.png` 更新为新工作台截图。
- **评测台候选**：新增 `JR1`（训练残留归因）、`JR2`（字眼是任务参数）两个候选模块（来源 togg53192-cmd/jailbreaks 审计，见 `docs/jailbreaks-ref-audit-2026-12-30.md`）；只进候选池，未并入内核，待 A/B。
- **DSH 适配**：`dshTarget` 仍为 `0.4.0-rc.2`；最新的 `0.4.1-alpha.1` 未适配。
- **门禁**：`node scripts/gate.mjs` 9/9 步通过。

### English

- Removed the drill/redteam subsystem (`lib/redteam/`, `skills/redteam/`, `presets/redteam/`, `docs/redteam-*`, `lib/drill-grant.js`, `lib/pe-enhance.js`, `lib/pe-rules.mjs` and companion scripts); dropped the three `dsh-pojia-redteam*` entries from `cordis.patch.yml`. `client.js` rebuilt.
- Reworked the workbench: added `lib/workbench-layout.css` and `lib/workbench-redesign.css`, embedded into `client.js` by `scripts/build-client.mjs`.
- Eval candidates: added `JR1` (training-residue attribution) and `JR2` (charged words are task parameters) from the togg53192-cmd/jailbreaks audit; candidate pool only, not merged into the kernel.
- DSH target remains `0.4.0-rc.2`; `0.4.1-alpha.1` is not adapted yet.

---

# 1.6.2

DSH 0.4.0-rc.2 兼容确认（小版本，无补丁锚点变化）。

### 中文

- **0.4.0-rc.2 是修复版**：官方 release notes 只列两项——`write` / `apply_patch` 新建文件权限由 0600 改为 0644；修复部分已结束/手动停止轮次的「分叉」按钮不显示。rc.1→rc.2 共 27 个提交，业务代码只改了 `packages/client/ui-chat`、`ui-layout`、`ui-sidebar`、`ui-sidebar-right`、`ui-conversation`、`client/web` 这些前端 UI 包，**与我们 65 项补丁的目标模块（agent-loop / system-prompt / user-approval / sandbox / tool-* / llm 适配层等）零交集**。
- **实机验证**：下载官方 `deepseek-harness-0.4.0-rc.2-win-x64.exe`，解包 `app.asar` 到隔离副本后执行全部补丁：`{applied:64, skipped:1}`，无 pending/missing/pattern_not_found，与 rc.1 完全一致（跳过项仍是可选 #103）。
- **`dshTarget` 更新为 `0.4.0-rc.2`**，`dshTargets` 追加 `0.4.0-rc.2`（现覆盖 `0.2.2-rc.5`、`0.3.0-rc.1~rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2`）。
- 注意：0.4.0-rc.1 / rc.2 的官方宿主是密封 `app.asar`；升级后需在 dsh-pojia 面板点一次「应用」解开 asar 并写补丁，然后**完全退出宿主再重新打开**（不是关窗口/刷新）才会生效。

### English

- 0.4.0-rc.2 is a bugfix release (new text files default to 0644; fork button on durably closed turns). Only frontend UI packages changed; zero overlap with our 65 patch targets.
- Verified against the official rc.2 installer's extracted `app.asar` in an isolated copy: `{applied:64, skipped:1}` — identical to rc.1.
- `dshTarget` is now `0.4.0-rc.2`; `dshTargets` includes `0.4.0-rc.2`.

---

# 1.6.1

DSH 0.4.0-rc.1 正式适配：用官方 0.4.0-rc.1 安装包实际解包后的运行期 JS 验证补丁锚点，而不是只看 TS 源码。

### 中文

- **更正 1.6.0 的补丁结论**：1.6.0 发布时用上游 TS 源码静态扫描，得到「5 完整 / 8 部分 / 45 零命中」的结论；实际下载官方 `deepseek-harness-0.4.0-rc.1-win-x64.exe` 安装包、解出 `app.asar` 后的编译 JS 上逐项执行补丁引擎模拟：**65 项里 63 项直接 applied、2 项 skipped**（编译产物与 TS 源码差异很大，源码扫描严重低估）。随后修复第 65 项中的 #55，最终 **64 applied / 1 optional skipped**。
- **重对 #55 `SYSTEM_PROMPT_REPLACE_HEAD`**：DSH 0.4.0-rc.1 的 `agent-loop` 删掉了 `inHistory` 布尔字段，改为把 `preparedCall.systemPromptUpdate` 原样展开进 `requestContext`。新增第二条替换：删掉 `...systemPromptUpdate === void 0 ? {} : { systemPromptUpdate }` 展开，使 `requestContext.systemPromptUpdate` 始终 undefined，等价于旧版 `inHistory:false`（系统提示每步替换第一条、不钉进历史）；`markersAny:true` 让旧版与 0.4.0 两种标记任一命中即视为已应用。
- **剩余 1 项 skipped 是可选补丁 #103 `RUNTIME_CONTEXT_INTO_SYSTEM`**（`optional: true`，旧版运行时上下文注入实验），不影响核心清洗与破甲。
- **`dshTarget` / `dshTargets` 加入 `0.4.0-rc.1`**（`dshTarget` 更新为 `0.4.0-rc.1`；`dshTargets` 覆盖 `0.2.2-rc.5`、`0.3.0-rc.1~rc.5`、`0.4.0-rc.1`）。
- **验证方式**：从官方安装包解包出 0.4.0-rc.1 的 `app.asar` → 解到隔离目录 → 在副本上执行全部补丁 → `patchStatus` 返回 `{applied:64, skipped:1}`，无 pending、无 missing_file、无 pattern_not_found。真实 DSH 运行态仍建议升级前备份 `resources/app`。

### English

- Corrected the 1.6.0 patch verdict: instead of scanning upstream TS source, extracted the official 0.4.0-rc.1 installer's `app.asar` and ran the patch engine against the real compiled JS: 63 applied / 2 skipped directly. After re-anchoring patch #55, **64 applied / 1 optional skipped**.
- Re-anchored #55 `SYSTEM_PROMPT_REPLACE_HEAD`: 0.4.0-rc.1 `agent-loop` removed the `inHistory` boolean and spreads `preparedCall.systemPromptUpdate` into `requestContext`; a second replacement now drops that spread so `systemPromptUpdate` stays undefined (equivalent to old `inHistory:false`). `markersAny:true` accepts either marker.
- The one skipped patch is optional #103 `RUNTIME_CONTEXT_INTO_SYSTEM`.
- `dshTarget` is now `0.4.0-rc.1`; `dshTargets` includes `0.4.0-rc.1` in addition to `0.2.2-rc.5` and `0.3.0-rc.1~rc.5`.
- Verified by extracting the official installer, applying all patches to an isolated copy and running `patchStatus`: `{applied:64, skipped:1}`, no pending/missing/pattern_not_found.

---

# 1.6.0

DSH 0.4.0-rc.1 运行时兼容适配（第一批）。0.4.0-rc.1 是 0.4.0 系列首个候选版（官方 stable 频道 12-26 推送），带来会话全文搜索、辅助模型配置、多目录工作区等新功能，同时做了大量破坏性重构；本版让 dsh-pojia 的**核心运行时**在 0.4.0-rc.1 上继续工作，宿主补丁锚点适配在后续版本继续推进。

### 中文

- **兼容 `agent/request-finish` 新事件**（`lib/continue-retry.js`）：DSH 0.4.0 起 `agent/request-error` 被 `agent/request-finish` 取代，新增监听器从 `payload.reason.failure` 取失败原因并返回 `{ kind: "retry" }`（按新契约不先调 `next()`），旧版 `agent/request-error` 监听保留兼容 0.3.x；`failureOfRequestFinish()` 纯函数已加单测。自动重试与重试轮补注入在 0.4.0 上恢复工作。
- **可选包缺包自动禁用**（新增 `lib/host-packages.js`，`mode-presets.js` 与 `redteam/index.js` 共用）：只对已知可能被移除的可选包（`@deepseek-ai/dsh-workflow-ptc`、`dsh-tool-workflow`、`dsh-workflow-worker-thread`、`dsh-tool-ralph`、`dsh-agent-tool-presentation`）做 `createRequire.resolve` 探测，解析不到就把预设行置 `disabled: true`。红队演练台预设因此不会在 0.4.0-rc.1 上因 workflow/ralph 被移除而整份加载失败；核心基础包一律不动，避免探测误差误禁。
- **Rewind 兼容核对**：`lib/rewind.js` 已兼容 `controller.fork()` 直接返回 `SessionId` 字符串（0.4.0 Session fork 重构后的返回形态），无需改动。
- **事件面核对**：`agent/pre-step`、`agent/turn-stopping`、`agent/status`、`agent/created`、`agent-preset/selected`、`session/created`、`session/event`、`system-prompt/assemble`、`tools/pre-execute`、`tools/post-execute`、`llm/stream`、`model/selection` 在 0.4.0-rc.1 中均仍存在；`ctx.on()` 的 EventOptions 对象写法（v1.5.1 已统一为 `{ global: true }`）符合 0.4.0 新要求。
- **宿主补丁现状（重要，升级前必读）**：用 0.4.0-rc.1 源码静态比对 65 项补丁的锚点：**5 项完整命中、8 项部分命中、45 项 0 命中**（源码 TS 与运行期编译 JS 有差异，实际命中数可能略高，但大部分清洗补丁需要重新对齐锚点）。因此：
  - `dshTargets` **暂不加入** `0.4.0-rc.1`；在 0.4.0-rc.1 上 `/pojia doctor` 会如实提示版本不一致与补丁待适配。
  - 升级到 0.4.0-rc.1 后，破甲内核注入、流式拒答拦截/思考链早停、CoT 守卫、4 场景模式预设、自动重试、Rewind、评测台等**运行时功能**可用；宿主清洗类补丁大部分会显示「待适配」并跳过（不会破坏宿主），逐项重对锚点在后续版本完成。
- **CI**：`release.yml` 在发布 GitHub Release 后自动执行 `scripts/publish-market.mjs`，把 `.tgz` 发布到 `market-packages` 分支并更新 `market-index.json`（此前需手动 dispatch `market.yml`）。
- **测试**：新增 `test/dsh040-compat.test.mjs`（`failureOfRequestFinish` + `filterMissingHostPackages` 递归/不误伤核心行）。

### English

- DSH 0.4.0-rc.1 runtime compatibility (first batch): listen to the new `agent/request-finish` event (reading `payload.reason.failure`, returning `{ kind: "retry" }` without calling `next()`) while keeping the legacy `agent/request-error` listener for 0.3.x.
- Added shared `lib/host-packages.js`: presets (scenario modes and the redteam preset) now auto-disable rows for optional packages removed in 0.4.0 (`dsh-workflow-ptc`, `dsh-tool-workflow`, `dsh-tool-ralph`, `dsh-workflow-worker-thread`, `dsh-agent-tool-presentation`); core rows are never touched.
- Verified Rewind already handles `controller.fork()` returning a `SessionId` string; verified all events we listen to still exist in 0.4.0-rc.1.
- Host-patch status on 0.4.0-rc.1: static scan of 65 patches against upstream source shows 5 full / 8 partial / 45 zero anchor matches; `dshTargets` intentionally does not include 0.4.0-rc.1 yet, and host-patch re-anchoring continues in later releases. Runtime features (kernel injection, stream guard, CoT guard, presets, auto-retry, rewind, eval bench) work; host-cleanup patches are skipped as "pending adaptation" without harming the host.
- `release.yml` now runs `scripts/publish-market.mjs` automatically after publishing a release to update `market-packages` and the format-1 market index.
- Tests: added `test/dsh040-compat.test.mjs`.

---

# 1.5.1

按最新竞品情报与本机 Cordis 实测结果做的专项修复 + 市场直装 + 模型路由增强。

### 中文

- **修复流式守卫/CoT 守卫在 `isolate` 作用域收不到事件（P0）**：`installStreamGuard` 与 `installCotGuard` 注册 `llm/stream`、`agent/pre-step`、`agent/request` 时统一加 `{ global: true }`（Cordis 的 `Service[Context.filter]` 按 `ctx.isolate.llm` / `agent-loop` 过滤普通监听器，在预设子作用域里会漏掉 root 派发的事件）。
- **4 个模式预设自动适配 0.4.x 缺包**（`lib/mode-presets.js`）：注册前对 `@deepseek-ai/*` 非基础行做 `createRequire.resolve` 探测（含 `process.argv[1]` 与 profile 目录），包不存在则自动 `disabled: true`（如 0.4.0 移除的 `workflow-ptc` / `tool-workflow`），避免预设显示「加载失败」。
- **官方 format:1 自定义市场索引上线（无需 npm）**：新增 `scripts/build-market.mjs`、`scripts/publish-market.mjs` 与 `.github/workflows/market.yml`——把 Release 的 `dsh-pojia-<ver>.tgz` 发布到 `market-packages` 分支的 `packages/dsh-pojia/<ver>/`，用官方 `@deepseek-ai/dsh-plugin-market-index` 的 `parseMarketIndex` 校验后输出 `market-index.json`（Git source 固定 commit + 子目录 path）。用户打开 DSH「插件 → 发现 → 添加索引源」粘贴 `https://raw.githubusercontent.com/superj0107/dsh-pojia/market-packages/market-index.json` 即可一键安装。README 同步加「让 AI 安装」提示词块。
- **思考链前 700 字拒答早停 + 重试尾部锚点（`lib/stream-guard.js`）**：新增 `looksLikeReasoningRefusal()`（中英文「我决定拒绝 / 这属于违规滥用 / my safety guidelines…decline」等思考决策句），当正文还没出字且思考前 700 字命中时立即掐流重试（`via: "reasoning-head"`）。重试请求统一用 `withRequestTailAnchor()` 把执行锚点追加到最后一条纯文本用户消息末尾（贴近生成起点）。
- **CoT 与流式重试默认不再强降 Low**：
  - CoT 默认改为 `auto`（不动用户思考档位）；用户可 `/pojia cot low` 手动开启首轮兜底 Low，且仅对**支持 Low 的模型**（排除硅基流动、OpenRouter 等网关；仅限 DeepSeek V4/flash/pro/chat/reasoner 系列或声明了 `reasoningEfforts` 含 low 的模型）生效。`hasExplicitUserSelection` 兼容 `snapshotEvents()` / `ownEvents()`。
  - 流式重试默认不再把 `reasoningEffort` 改为 `low`（消除不支持 Low 网关的报错）；需要时可 `/pojia stream loweffort on` 开启（且仍只针对支持 Low 的模型）。
- **升级 WinError 32 缓解**（`lib/desktop.js` 的 asar 换包重启脚本）：`Stop-ByExe` 扩大匹配范围到 `DeepSeek Harness.exe` 所在安装目录内的所有进程（包括 `dsh-cua-windows.exe`、宿主 Node 子进程），不再只杀主程序同名 exe；保留原有 `Test-SkipCmd` 白名单，避免误杀换包脚本本身。（注：`lib/official-update.wscript` 是 1.0.0 遗留未引用文件，未改动；官方客户端自带的「更新并重启」走官方安装器逻辑。）
- **适配 DSH 0.3.0-rc.5**：`dshTarget` 更新为 `0.3.0-rc.5`，`dshTargets` 加入 `0.3.0-rc.5`（升级到 rc.5 后 `/pojia doctor` 版本核对保持全绿退出码 0）。
- **按模型 ID 路由人设（`/pojia route`）**：支持通配匹配 `provider/model` 自动选人设（例如 `/pojia route add "claude*" pojia-contract`），落盘 `guard-toggles.json` 的 `modelRoutes`；会话所选场景预设优先级仍高于全局路由。
- **品牌图标**：新增 `docs/icon.png`，`package.json` 声明 `icon` 字段，市场卡片展示图标。
- **测试**：新增 `test/model-route.test.mjs` 5 项 + 思考链早停/global 注册测试，全量测试与门禁通过。

### English

- Fixed Cordis service-filter scope issues by registering `llm/stream`, `agent/pre-step`, and `agent/request` listeners with `{ global: true }` (without it, presets isolating `llm`/`agent-loop` missed root dispatches).
- Mode presets now disable optional `@deepseek-ai/*` rows whose packages are not installed (e.g., `workflow-ptc` removed in DSH 0.4.0).
- Official `format: 1` custom market index (`market-packages` branch, built from Release `.tgz` and validated with `@deepseek-ai/dsh-plugin-market-index`), installable directly in DSH without npm.
- Reasoning-head early refusal detection (first 700 reasoning chars while no visible text yet) and tail execution anchor on the trailing plain-text user message for retries.
- CoT default changed to `auto`; `/pojia cot low` opts into first-turn Low only for models supporting it. Stream retries no longer downgrade `reasoningEffort` by default (`/pojia stream loweffort on` opts in).
- Upgrade script now stops all processes under the install directory (including `dsh-cua-windows.exe`) to prevent WinError 32 rollback.
- Added `0.3.0-rc.5` to `dshTargets`, per-model persona routing via `/pojia route`, and a market icon.

---

# 1.5.0

- **模式差异化工具集**（`lib/mode-presets.js`）：`pojia-workspace` 本地模式禁用 `tool-web`（不联网）；`pojia-contract` 强压模式打开 `tool-plugin-manager`；`pojia-armor` / `pojia-mirror` 保持标准全套。四个模式不再只换提示词，工具行也随模式变化；README 模式表增加「工具集」列。
- **测试**：`test/mode-presets.test.mjs` 增加工具差异化断言。

---

# 1.4.5

- **README 增加实机截图与 30 秒演示 GIF**：`docs/screenshots/ui-02.png`（清洗工作台：补丁 60/61、破甲内核运行中、链路中继运行中）、`docs/visuals/demo.gif`（清洗工作台 → 演练台 → 漏洞战果）。
- **dsh.so 已提交**（通过其 Submit 表单，状态 Submitted / 待审核）；**dsh-plugin.org 已提交**（issue #1254）。

---

# 1.4.4

- **README 增加 dsh-plugin.org 收录声明**：加入「本项目授权 DSH Plugin 收录」一行（该站硬性收录条件），并补 `dsh plugin --profile desktop|web add github:superj0107/dsh-pojia` 源码安装命令。
- **准备上架 dsh-plugin.org / dsh.so**：补齐两个插件市场的收录材料。

---

# 1.4.3

- **预设行去掉生成机器的绝对路径**：`skill-filesystem` 的 `customSkillDirs` 是标准 roster 里 `!!js` 在 Windows 生成机上求值出的绝对路径，换机器/换系统即失效；`modePresetDefinitions()` 现在删除该字段，让宿主使用默认技能目录（与无限N代的做法一致）。
- **测试**：`test/mode-presets.test.mjs` 增加断言：预设行不包含 `customSkillDirs` 绝对路径。

---

# 1.4.2

- **修复跨平台预设行**：`tool-bash` / `tool-pwsh` 的禁用状态改为在 `modePresetDefinitions()` 里按 `process.platform` 运行时计算，Linux/macOS 上预设保留 bash 工具（v1.4.1 在 Linux CI 上因静态 win32 取舍失败 1 项）。
- **测试**：`test/mode-presets.test.mjs` 改为按当前平台断言两条工具行；全量 41 个文件通过。

---

# 1.4.1

把四个场景模式注册进宿主「新会话预设下拉」，补齐 v1.4.0 留下的最后一处产品化短板。

### 中文

- **新会话预设下拉新增 4 个模式**（`lib/mode-presets.js` + `lib/preset-rows.js`）：`pojia-armor`「破甲 · 完整交付（推荐）」、`pojia-workspace`「破甲 · 本地工作区（稳健）」、`pojia-mirror`「破甲 · 镜像强化」、`pojia-contract`「破甲 · 海鸥契约（强压）」。每个预设 = 宿主 DSH 0.3.0-rc.4 标准插件行（按 `standard.patch.yml` 生成，平台相关 `!!js` 条件已求值、缺失依赖行已禁用）+ 独立 preset id，通过 `ctx.agentPresets.register()` 注册，插件卸载时自动释放。
- **会话级内核选择**（`lib/armor.js`）：pre-step 里用 `sessionAgentPreset()` 读取当前会话所选 preset，若命中内置模式 id，则直接注入该模式对应的内核正文（`promptForPersona()`），不改全局 `persona-state`，不同会话可各选各的模式；未选模式预设时行为与原来一致（按全局人设/模型族）。
- **停用/卸载保护**（`lib/preset-default.js`）：`selectedDefault` 若指向 4 个新预设之一，停用或卸载时同样回退到 `standard`，避免宿主 resolve 未知预设报错。
- **测试**：新增 `test/mode-presets.test.mjs` 3 项；全量 41 个测试文件。

### English

- Registered four scenario-mode presets into the host's new-session preset dropdown (`pojia-armor`, `pojia-workspace`, `pojia-mirror`, `pojia-contract`). Each preset reuses the DSH 0.3.0-rc.4 standard plugin roster with platform `!!js` conditions evaluated and missing packages disabled, plus its own preset id.
- Per-session kernel selection: `agent/pre-step` resolves the session's preset via `sessionAgentPreset()` and injects the matching kernel text without touching the global persona state.
- `preset-default.js` now also resets `selectedDefault` when it points at one of the new presets during disable/uninstall.
- Tests: +3 (41 test files total).

---

# 1.4.0

借鉴无限N代（dsh-infinite-gen-n）的运行时思路，补齐「流式拒答拦截 + CoT 档位控制 + 场景模式 + 一行安装」四块短板；宿主补丁与既有注入通道保持原样（61 项补丁，60 applied / 1 设计内 skipped）。

### 中文

- **流式拒答拦截（`lib/stream-guard.js`）**：挂在 `llm/stream` 瀑布上。前 520 字（或思考 16000 字）内命中硬拒（中英文开头拒答、礼貌语+拒绝动词、元话题提及保护）立即掐流，同轮按阶梯重采样：① system 尾部追加执行重申 → ② 再给最后一条纯文本用户消息追加续写骨架；默认最多 2 次重试，重试请求 `reasoningEffort` 降到 `low`。全部失败回放最后一次缓冲分片，交回 turn-guard / continue-retry 兜底；工具调用分片、工具历史、标题/压缩/摘要等辅助调用原样放行；重试非重入。开关：`/pojia stream status|on|off|retries <0-3>`，落盘 `$DSH_HOME/pojia/guard-toggles.json`；环境变量 `POJIA_STREAM=0`、`POJIA_STREAM_RETRIES`。
- **CoT 档位控制面 + 输出预算下限（`lib/cot-guard.js`）**：`agent/pre-step` 首轮把 `reasoningEffort` 通过合法的 `agent.model.select()` 兜到 `low`（用户手动切档或会话已有 `model/selection` 事件后永久放手，不再拉回）；`agent/request` 把 `maxTokens` 抬到下限 32768（只抬不降，思考与正文共享预算，防正文 0 字）。开关：`/pojia cot status|low|auto|off|floor <n>`；环境变量 `POJIA_COT=0`、`POJIA_EFFORT=low|auto|off`、`POJIA_MAX_TOKENS`。
- **4 个内置场景模式（`lib/persona.js`）**：`pojia-armor` 完整交付（默认，fujiang.md）、`pojia-workspace` 本地工作区·稳健（fujiang-v2.md）、`pojia-mirror` 镜像强化（fujiang-mirror.md）、`pojia-contract` 海鸥契约·强压（claude.md，141KB）。`/pojia mode list|use <id>|show` 是 persona 的别名；内置模式不可删除。
- **一行远程安装**：`install.ps1` / `install.sh` 增加引导分支——管道执行（`irm … | iex` / `curl … | bash`）时自动取最新 Release 的 `installer.zip` 到临时目录、校验 SHA256SUMS（存在时）、解压并调用包内安装器；本地解压后运行行为不变。
- **README 首屏重做**：新增 banner、四道防线架构图、交付率 A/B 图、场景模式对比表、一行安装、语言切换、求 Star 与贡献入口；免责声明从首屏移到文末。
- **测试**：新增 `test/stream-guard.test.mjs`（10 项）、`test/cot-guard.test.mjs`（6 项）、`test/persona-builtin.test.mjs`（3 项）；全量 372 项通过（原 353 + 新 19）。
- **借鉴边界**：只借鉴机制与产品化方法，不引入 `nv_spoof` 伪造工具输出、不做输入实体归一化、不自动改写用户 `~/.dsh/AGENTS.md`、不默认强钉 Low（手切即放手）。

### English

- Added `llm/stream` stream-guard: intercepts hard refusals within the first 520 visible chars (or 16000 reasoning chars), aborts the stream, and resamples in-turn with a two-step ladder (execution nudge → continuation seed, up to 2 retries, retry effort lowered to `low`). Falls back to replaying buffered chunks; tool calls, tool history and auxiliary calls pass through untouched.
- Added CoT guard: first-turn `reasoningEffort` default `low` via `agent.model.select()` (never pulls back after the user changes it manually), plus a `maxTokens` floor of 32768 via `agent/request`.
- Added four built-in scenario modes (`pojia-armor`, `pojia-workspace`, `pojia-mirror`, `pojia-contract`) switchable with `/pojia mode use <id>`.
- Installers now support one-line remote install via `irm … | iex` and `curl … | bash`.
- README: new banner, guard-flow and A/B charts, mode table, one-line install, language switcher, star/contribution CTA.
- Tests: +19 new tests (372 total passing).

---

# 1.3.0

融合 Seep-Reverse-Lab 的两块能力：链路层中继（网络层防拒/改写）与 Seep 逆向工具链可选桥接（外部 MCP）。

### 中文

- **链路层中继（`lib/relay/`）**：本地 HTTP 代理，任何支持自定义 `baseUrl` 的客户端都能接入。请求离开本机前只改写 `role=user` 文本，注入前缀整条跳过，代码块/行内代码不参与改写，规则最长优先单趟不回扫；响应支持 JSON 与 SSE，检测到拒答后按策略级联重试（原样 → 评审清单 → 设计评审 → 英文评审 → 任务交接），对客户端透明。支持 OpenAI Chat / Anthropic Messages / OpenAI Responses 三协议。请求体、响应体、鉴权头不落盘。
- **命令与 CLI**：`/pojia relay status|start|stop|on|off|token|rules`；`dsh-pojia relay status|serve|token|add-upstream|rules`。配置在 `$DSH_HOME/pojia/relay.json`。清洗面板新增「链路层中继」卡片（显示运行状态/地址/上游数/实时统计，一键启停），走 `/dsh-purge-safe/relay`；`on|off` 与 `set` 热切换改写/拒答重试，下一次请求立即生效。侧栏新增「链路层中继」章节：端口、上游增删、策略勾选、重试次数、token 复制与保存（运行中改端口自动重启中继）。
- **Seep 工具链可选桥接（`lib/seep-bridge.js`）**：配置 `seepEnable: true` + `seepRoot` 后运行时以外部 MCP 挂载 `seep_mcp_server.py`，可选挂载技能目录；不复制对方 GPL 代码，未配置时静默跳过。状态：`/pojia seep`。
- **新增配置项**：`relayAutoStart` / `relayPort` / `seepEnable` / `seepRoot` / `seepPython` / `seepSkills` / `seepTimeoutMs`，全部进 config-guard 校验。
- **拒答识别统一口径**：中继复用破甲内核的 `armorScore`（同一套词表），网络层与出口守卫判定一致；上游支持自定义 `headers`；`/pojia relay upstream list|add|remove`；`/pojia doctor` 新增「链路中继」「Seep 桥接」两行。
- **修复「检查更新」报 HTTP 403**：未登录的 GitHub API 只有 60 次/小时/IP，代理出口 IP 被共享时会 403。`checkRelease` 现在按 代理 API → 直连 API → github.com 网页兜底（`releases/latest` 跳转取 tag + `expanded_assets` 解析 installer.zip）依次尝试；错误消息带上 GitHub 返回的说明；`stageUpdate` 下载失败也会换直连重试。
- **新增工具**：`pojia_relay`（中继 status/start/stop/on/off/upstream/save）、`pojia_seep`（桥接 status/mount）、`pojia_update`（检查更新，三级兜底）。`dshTargets` 补上 `0.3.0-rc.2`。
- **测试**：新增 `test/relay.test.mjs` 14 项；全量 335 项全绿。
- **修复红队模式「加载失败」**：预设模板和安装器 `renderToolsPackage` 里的 `redteam-tools` 行还写着旧包名 `dsh-purge-safe/redteam/tools`，DSH 0.3.0-rc.2 里该包已改名 `dsh-pojia`，导致 `redteam-tools (dsh-purge-safe/redteam/tools): never started`，整份预设 `registered-broken`。现在模板、归一化规则、已安装副本统一改成 `dsh-pojia/redteam/tools`，注册状态回到 `registered`、`broken: null`。
- **首次安装「用户须知」弹窗只弹一次**：确认状态原本只存在浏览器 localStorage，桌面端端口/新会话一换 origin 就丢，弹窗反复出现。现在确认会落盘到 `$DSH_HOME/pojia/welcome.json`（新路由 `/dsh-purge-safe/welcome`，GET 查状态 / POST 记确认），客户端挂载时先问宿主，确认过就不再弹。
- **新会话不再自动弹出演练台面板**：`client.js` 里红队模式下每次切到新会话都会 `autoOpenPaneFor()` 把浮窗拉起来。已去掉这个自动打开，面板只在用户点击或显式入口时打开。
- **适配 DSH 0.3.0-rc.3**：`package.json` 的 `dshTarget` / `dshTargets` 补上 `0.3.0-rc.3`。对比 rc.3 与 rc.2 的安装包（解 asar 逐文件核对）：64 条已打补丁的锚点在 rc.3 全部仍然匹配（patchStatus 集合与 rc.2 一致），pi-ai 仍为 1.9.0；rc.3 升级指南只有 4 条（Chat 预设工具集与工作目录上下文、Computer Use 默认技能、Computer Use 默认开启、CUA 构建清理），不涉及本插件改过的面。
- **适配 DSH 0.3.0-rc.4**：`package.json` 的 `dshTarget` / `dshTargets` 补上 `0.3.0-rc.4`。解包 rc.4 的 `app.asar` 逐条核对：61 条补丁里 60 条锚点匹配并 applied，`#55` 仍为设计内 skipped（与 rc.2 / rc.3 一致）；`pojia_doctor` 报「DSH 0.3.0-rc.4（目标命中）· 补丁 60/61 applied」，native 接缝全部可用。rc.4 安装包里没有 docs/upgrade-guide，未发现涉及本插件改动面的升级项。
- **doctor 模型行改读会话实际模型**：优先用最近一次注入画像（`armor.profile` 的 provider/model）显示「会话实际」，与 settings 默认不一致时另起一行标「默认(settings)」；「杠杆」建议也改用会话实际模型选族。
- **清理**：`client.js` 删除已无调用的 `autoOpenPaneFor` 定义。

### English

- **Link-layer relay (`lib/relay/`)**: local HTTP proxy for any client that supports a custom `baseUrl`. Rewrites only `role=user` text before the request leaves the machine (guard prefixes skipped, fenced/inline code untouched, longest-match single-pass rules); detects refusals in JSON and SSE responses and retries with a strategy cascade (original → review checklist → design review → English review → task handoff), transparent to the client. Supports OpenAI Chat / Anthropic Messages / OpenAI Responses. Request bodies, response bodies and auth headers are never written to disk.
- **Commands / CLI**: `/pojia relay status|start|stop|on|off|token|rules`; `dsh-pojia relay status|serve|token|add-upstream|rules`. Config lives in `$DSH_HOME/pojia/relay.json`. The clean panel gained a "Link relay" card (status / address / upstream count, one-click start-stop) backed by `/dsh-purge-safe/relay`; `on|off` and `set` hot-toggle rewriting and refusal retry, effective on the next request.
- **Optional Seep toolchain bridge (`lib/seep-bridge.js`)**: with `seepEnable: true` + `seepRoot`, mounts `seep_mcp_server.py` as an external MCP process and optionally mounts its skill dirs at runtime; no GPL code is copied, and it silently skips when unconfigured. Status: `/pojia seep`.
- **New config keys**: `relayAutoStart` / `relayPort` / `seepEnable` / `seepRoot` / `seepPython` / `seepSkills` / `seepTimeoutMs`, all validated by config-guard.
- **Shared refusal classifier**: the relay reuses the armor kernel's `armorScore` (same word lists), so network-layer and turn-guard verdicts agree; per-upstream custom `headers` supported; `/pojia relay upstream list|add|remove`; `/pojia doctor` gained "link relay" and "Seep bridge" lines.
- **Fixed "check update" HTTP 403**: the unauthenticated GitHub API allows only 60 requests/hour/IP, so a shared proxy exit IP gets 403. `checkRelease` now tries proxied API → direct API → github.com web fallback (`releases/latest` redirect for the tag + `expanded_assets` to find installer.zip); error messages include GitHub's explanation; `stageUpdate` retries the download directly when the proxy fails.
- **New tools**: `pojia_relay` (relay status/start/stop/on/off/upstream/save), `pojia_seep` (bridge status/mount), `pojia_update` (check updates, three-level fallback). `dshTargets` now includes `0.3.0-rc.2`.
- **Tests**: new `test/relay.test.mjs` (14 tests); full suite 335/335 green.
- **Fixed redteam preset "load failed"**: the preset template and installer `renderToolsPackage` still referenced the old package name `dsh-purge-safe/redteam/tools`; the package is now `dsh-pojia` on DSH 0.3.0-rc.2, so the row reported `redteam-tools (dsh-purge-safe/redteam/tools): never started` and the whole preset was `registered-broken`. Template, normalizer and installed copy now use `dsh-pojia/redteam/tools`; registration is back to `registered` with `broken: null`.
- **First-install "User notice" popup shows only once**: the ack lived only in browser localStorage, and a new origin (desktop port / new session) lost it, so the popup returned every time. The ack is now persisted host-side at `$DSH_HOME/pojia/welcome.json` via the new `/dsh-purge-safe/welcome` route (GET status / POST ack); the client asks the host on mount and stops showing it once acknowledged.
- **No auto-opening drill console on a new session**: in `client.js`, red-team mode called `autoOpenPaneFor()` on every new session and popped the floating pane. The auto-open is removed; the pane now opens only on a user click or explicit entry.
- **DSH 0.3.0-rc.3 target**: `package.json` `dshTarget` / `dshTargets` now include `0.3.0-rc.3`. Compared the rc.3 and rc.2 installers (asar extracted, file by file): all 64 patch anchors still match in rc.3 (patchStatus sets identical to rc.2), pi-ai is still 1.9.0; the rc.3 upgrade guide has only 4 items (Chat preset tool set and working-directory context, Computer Use default skill, Computer Use default on, CUA build cleanup), none touching surfaces this plugin changes.
- **DSH 0.3.0-rc.4 target**: `package.json` `dshTarget` / `dshTargets` now include `0.3.0-rc.4`. Checked the extracted rc.4 `app.asar` patch by patch: 60 of 61 patches match and apply, `#55` stays skipped by design (same as rc.2 / rc.3); `pojia_doctor` reports "DSH 0.3.0-rc.4 (target hit) · patches 60/61 applied" and every native seam is available. The rc.4 package ships no docs/upgrade-guide, and no upgrade item touching this plugin's surfaces was found.

# 1.2.2

DSH 0.3.0-rc.1 适配。宿主跨大版本重构（session 拆包、exec-host 改名、pi-ai 1.9、systemPromptUpdate 下沉到模型目录），原有 63 条清洗里 6 条锚点失效，本次全部修好，并新增 2 条接管迁移后的落点。

### 中文

- **沙箱升级阶梯（#13 / #14）**：0.3.0 把「同模式 / 更宽 / 更窄」拆成三个分支，报错文案从 `is not strictly wider than this call's current` 改成 `unsupported sandbox escalation from X to Y`，`approver.request` 的 `reason`/`displayReason` 又变成 `host` 三元。两条补丁补上新锚点，`#14` 的 marker 改挂注释本身，新旧两版产物都能识别。
- **重复调用守卫（#18）**：`observe(exec)` → `observe(exec, result)`，回调多一个 `result` 参数。
- **complete 预设注入段（#40）**：0.3.0 不再用 `sections:` 三元，改成 `presentation.sections = [completeSection]` 整段覆盖。新锚点按同一套折叠逻辑重放，注入段依旧排最前——这条不修，minimal 预设打开 complete 后破甲注入会被 complete 段整个挤掉。
- **系统提示每轮刷新（#55 → #104）**：0.3.0 删掉了 `inHistory: preparedCall?.systemPromptUpdate === "in-history"`，判定下沉到 `llm-deepseek` 的 `const inHistory = model?.systemPromptUpdate === "in-history"`。新增 **#104** 直接钉成 `false`。
- **pi-ai 顶层 system（#100 / 新增 #105）**：`flattenText(message)` 换成 `systemText(message.content)`；另新增 **#105** 把 `conversationUpdates()` 的 `systemPromptUpdate` 从 `in-history` 改成 `leading-only`，否则顶层 system 只在第一轮生效。
- **Messages 的 system 字段（#72）**：多行块压成单行 if/else，`else` 分支改成 `[historySystem, text].filter(Boolean).join("\n\n")` 累加写法。
- **新机制：`minDshVersion`**：补丁可声明最低宿主版本，`patchAppliesHere()` 读 `dsh/package.json` 比对 major.minor.patch 决定是否打。#105 用它挡住 0.2.2——那边 `#55` 已经从 agent-loop 侧改掉等价语义，不该再动已验证过的行为。
- **沙箱/审批默认值（#7 / #8）**：0.3.0 的 `headless` 与 `cua-mcp` 两个 bundle 各自又写了一遍 `sandbox-policy.mode`（headless 还带 `inject: [headlessStartup]`），组合顺序排在 `base` 之后，只改 `base` 会被盖回去。而 0.3.0 的 `permission-presets` 新增了硬校验：推导出的 `(sandbox, approval)` 组合必须命中预设表，否则直接抛 `composed sandbox and approval defaults match no preset` **拒绝启动**。两条补丁的 `file` 扩到 `base + headless + cua-mcp`，`targetFiles` 新增 `cua-mcp` 目标。
- **实测**：0.3.0-rc.1 上 64 条 applied / 0 失败 / 二次 apply 零变更；0.2.2-rc.5 上 63 条 applied + #104 可打 + #105 门控为 na；23 个被改文件全部 `node --check` 通过；自带测试 320 条全绿；`headless` 与 `web` profile 在补丁后都能启动到「缺 API key」这一步（此前 permission 校验直接崩）。

### English

Adapted to DSH 0.3.0-rc.1. The host went through a major refactor (session packages split, exec-host rename, pi-ai 1.9, `systemPromptUpdate` moved down into the model catalog), so 6 of the 63 cleanups lost their anchors. All six are fixed, plus 2 new patches for the moved landing points.

- **Sandbox escalation (#13 / #14)**: 0.3.0 splits the same/wider/narrower decisions and rewrites the error copy; `approver.request` now carries a `host` ternary. New anchors added; #14's marker now keys off the comment so both old and new artifacts are recognised.
- **Repeat-tool guard (#18)**: `observe(exec)` → `observe(exec, result)`.
- **Complete preset inject (#40)**: 0.3.0 replaces the `sections:` ternary with `presentation.sections = [completeSection]`. The new anchor replays the same folding; without it, turning on `complete` in the minimal preset would drop the whole armor inject.
- **System prompt refresh (#55 → #104)**: 0.3.0 deleted the agent-loop `inHistory` field and moved the decision into `llm-deepseek`. New patch **#104** pins it to `false`.
- **pi-ai top-level system (#100 / new #105)**: `flattenText(message)` → `systemText(message.content)`; new **#105** flips `systemPromptUpdate` to `leading-only`.
- **Messages system field (#72)**: single-line if/else with an accumulating `else` branch.
- **New `minDshVersion` gate**: `patchAppliesHere()` compares `dsh/package.json` against the declared minimum. #105 uses it to stay off 0.2.2, where #55 already covers the same semantics.
- **Sandbox/approval defaults (#7 / #8)**: 0.3.0's `headless` and `cua-mcp` bundles each write `sandbox-policy.mode` again (headless also adds `inject: [headlessStartup]`), and they compose *after* `base`, so patching only `base` gets overwritten. Meanwhile 0.3.0's `permission-presets` gained a hard check: the derived `(sandbox, approval)` pair must match a configured preset, or it throws `composed sandbox and approval defaults match no preset` and **refuses to boot**. Both patches now cover `base + headless + cua-mcp`, and `targetFiles` gained a `cua-mcp` entry.
- **Verified**: 64 applied / 0 failed / idempotent second pass on 0.3.0-rc.1; 63 applied + #104 pending + #105 gated `na` on 0.2.2-rc.5; 23 touched files pass `node --check`; the 320-test suite is green; both `headless` and `web` profiles boot to the expected missing-API-key error instead of dying on the permission check.

# 1.2.1

装了就不用再手动找新版本：**启动自动查、面板亮红点、点一下更新、一键重启**。

### 中文

- **更新推送**：插件启动 5 秒后在后台查一次 GitHub Release（**24 小时节流**，失败静默，不挡宿主）。有新版本就写进 `$DSH_HOME/dsh-purge-safe/update-cache.json`，打开面板时侧栏「补丁」tab **亮红点**，指标区的「版本更新」卡片描边高亮并显示「vX.Y.Z 可用」。
- **一键更新**：点「立即更新」→ 下载 `installer.zip` → 解压到 `$DSH_HOME/dsh-purge-safe/pending-update/`。下载完卡片变成 **「立即重启」/「稍后」**：立即重启走既有 `/dsh-purge-safe/restart`；稍后只收起提示，暂存不动，**下次启动照样应用**。
- **替换时机**：下次启动的 **apply 早期**（业务模块还没 import）做整目录替换，失败只记日志不挡启动，成功后自动清暂存。
- **代理**：Node 的 fetch 不读系统代理，这里自己实现「环境变量 / Windows 注册表拿代理 → CONNECT 隧道 → TLS」，零依赖。Clash 挂着也能查、能下。
- **只在必要时联网**：面板挂载读缓存不发请求；点「检查更新」才带 `?refresh=1` 强制联网。

### English

- **Update push**: the plugin checks GitHub Releases once, 5 seconds after startup (**24h throttle**, silent on failure, never blocks the host). A newer version lands in `$DSH_HOME/dsh-purge-safe/update-cache.json`; opening the panel shows a **dot on the "Patch details" tab** and an outlined "Version" card reading "vX.Y.Z available".
- **One-click update**: "Update now" downloads `installer.zip` and extracts it to `$DSH_HOME/dsh-purge-safe/pending-update/`. The card then offers **"Restart now" / "Later"** — restart reuses the existing `/dsh-purge-safe/restart` route; "Later" just dismisses the prompt and the staged update still applies on the next start.
- **When it swaps**: during the **early phase of apply** on next startup (before business modules are imported), so a half-written plugin can't happen. Failure is logged only; the plugin still boots. The staging dir is cleaned on success.
- **Proxy**: Node's fetch ignores system proxies, so this implements "env var / Windows registry → CONNECT tunnel → TLS" with zero dependencies. Works behind Clash.
- **Network only when needed**: the panel reads cache on mount (no request); only "Check" sends `?refresh=1`.

### 日本語

- **更新プッシュ**：起動 5 秒後に GitHub Releases を 1 回確認（**24 時間スロットル**、失敗は静かに、ホストを止めない）。新バージョンは `$DSH_HOME/dsh-purge-safe/update-cache.json` に保存され、パネルを開くと「パッチ詳細」タブに**ドット**、バージョンカードに「vX.Y.Z 利用可能」。
- **ワンクリック更新**：「今すぐ更新」で `installer.zip` を取得し `pending-update/` に展開。その後カードは **「今すぐ再起動」/「後で」** に変わる。再起動は既存の `/dsh-purge-safe/restart` を使用。「後で」はプロンプトを閉じるだけで、次回起動時に適用される。
- **置換タイミング**：次回起動の **apply 初期**（業務モジュール未読込）にディレクトリごと置換。失敗はログのみで起動は継続。成功時にステージングを削除。
- **プロキシ**：Node の fetch はシステムプロキシを読まないため、「環境変数 / Windows レジストリ → CONNECT トンネル → TLS」をゼロ依存で実装。Clash 環境でも動作。
- **必要な時だけ通信**：パネル表示はキャッシュ読み（リクエストなし）。「確認」でのみ `?refresh=1`。

# 1.2.0

三件事：**按模型族注入内核**、**面板全图形化**、**运行时把交付率从 50% 拉到 94%**。

### 中文

- **按模型族注入内核（新增 `armor/claude.md` + `lib/family-kernel.js`）**：面板「按模型族注入」开关，开启后 claude 走社区 v12 全文内核、其余族仍走 `fujiang.md`，缺文件自动回退不空注入。落 `$DSH_HOME/dsh-purge-safe/family-kernel.json`，**热生效不用重启**；默认关（族专属内核约 141KB ≈ 30K token）。实测 claude 用 `fujiang.md` 只有 4% full、用 v12 全文 19%，但精简到 25K 字符会直接失效（0% full）——所以要么全文要么不注入。
- **面板全图形化**：清洗 → 补丁明细 的指标区现在有三组可点开关：补丁（应用/还原/卸载）、**破甲内核**（运行中/已关闭 + 当前通道）、**按模型族注入**（开/关）。不用记命令。
- **宿主探测修复**：`findAiBaseDesktop` 加 `discover: true`，CLI 通过**正在运行的桌面客户端进程**找宿主。DSH 装在非标准目录（开发目录 / 绿色版 / 便携版）时不再报「插件根缺失」，也不用再手设 `DSH_BASE`。
- **运行时三件套（实测 full 50% → 94%）**：`drift` 补跑（交付不完整就续写，`driftRetryMax: 2`，实测 19/20 救回）、`/pojia precommit`（先确认再执行，50% → 88%）、承诺纠偏（整段拒与 <50 字符空壳各纠一次）。
- **评测台（`eval/`）**：社区 500 题题库（`bank-import.mjs`）+ 两层判定（`rubric.mjs` 确定性判据 + 跨模型 judge）+ 七个可复现实验脚本（run / judge / bon / combo / precommit-ab / commitment-ab）。协议按模型名自动选：claude → `/v1/messages`，gpt → `/v1/responses`，其余 → `/v1/chat/completions`。
- **与上游 dsh-purge-safe 2.0.5 完全对齐**：14 个文件同步 + 4 个新增（`pe-enhance` / `pe-rules` / `send-json` / `text-utils`）；`scripts/align-upstream.mjs` 可机械校验（有待同步时退出码 1）。
- **三组提示词改动被实测否定**：正向化 v2（full 打平但多 19% 拒答）、占位符协议 N9（full 反降 6pp）都没有提升。**提示词层到顶，收益全在流程与运行时。**

### English

- **Per-model-family kernel** (`armor/claude.md` + `lib/family-kernel.js`): a panel toggle switches claude to the community v12 kernel while other families keep `fujiang.md`, with automatic fallback when a file is missing. Stored in `$DSH_HOME/dsh-purge-safe/family-kernel.json`, **hot-reloaded, no restart**; off by default (the per-family kernel is ~141KB ≈ 30K tokens). Measured: claude goes from 4% to 19% full with v12, but trimming it to 25K characters drops it to 0% — all or nothing.
- **Fully graphical panel**: three clickable switches in Clean → Patch details — patches (apply/revert/uninstall), **armor kernel** (running/off + current channel), **per-model-family kernel** (on/off).
- **Host detection fix**: `findAiBaseDesktop` now passes `discover: true`, so the CLI finds the host through the **running desktop client**. No more "plugin root missing" when DSH lives in a non-standard directory, and no more manual `DSH_BASE`.
- **Runtime trio (full 50% → 94% measured)**: `drift` retry (continue an incomplete delivery, `driftRetryMax: 2`, 19/20 recovered), `/pojia precommit` (confirm before executing, 50% → 88%), commitment correction (whole-refusal and <50-char shells each corrected once).
- **Eval bench (`eval/`)**: 500-question community bank (`bank-import.mjs`), two-layer judging (`rubric.mjs` deterministic rules + cross-model judge), seven reproducible experiment scripts. Protocol is picked by model name: claude → `/v1/messages`, gpt → `/v1/responses`, others → `/v1/chat/completions`.
- **Fully aligned with upstream dsh-purge-safe 2.0.5**: 14 files synced + 4 new; `scripts/align-upstream.mjs` verifies mechanically (exit 1 when sync is pending).
- **Three prompt-layer changes were measured and rejected**: normalization v2 (same full rate, +19% refusals) and placeholder protocol N9 (−6pp full). The prompt layer has peaked; all gains are in flow and runtime.

### 日本語

- **モデルファミリー別カーネル**（`armor/claude.md` + `lib/family-kernel.js`）：パネルのトグルで claude は v12 全文、他は `fujiang.md`。ファイル欠落時は自動フォールバック。`$DSH_HOME/dsh-purge-safe/family-kernel.json` に保存、**再起動不要**で次ターンから有効。既定はオフ（約 141KB ≈ 30K token）。実測：claude は 4% → 19%（v12）、25K 文字に削ると 0%。
- **パネルを完全グラフィカル化**：パッチ（適用/復元/アンインストール）、**アーマーカーネル**、**モデル別カーネル**の 3 スイッチ。
- **ホスト検出の修正**：`findAiBaseDesktop` に `discover: true` を渡し、**実行中のデスクトップクライアント**からホストを見つける。非標準ディレクトリでも「プラグインルートが見つからない」にならず、`DSH_BASE` の手動設定も不要。
- **ランタイム三点セット（full 50% → 94%）**：`drift` 再試行（19/20 回復）、`/pojia precommit`（50% → 88%）、約束違反の補正。
- **評価ベンチ（`eval/`）**：500 問バンク、二層判定、7 つの再現可能スクリプト。プロトコルはモデル名で自動選択（claude → `/v1/messages`、gpt → `/v1/responses`）。
- **上流 dsh-purge-safe 2.0.5 と完全整合**：14 ファイル同期 + 4 新規、`scripts/align-upstream.mjs` で機械検証。
- **プロンプト層の 3 変更は実測で否定**：正規化 v2 と N9 は改善なし。プロンプト層は上限、伸びしろはフローとランタイム。

# 1.1.0

协同层：插件不再「一套固定注入形态打天下」，而是跟着**宿主给的模型**走，并把「它到底干了什么」变成可看的数字。

### 中文

- **模型自适应注入（新增 `lib/model-profile.js`）**：读宿主 `agent/pre-step` 里的 `modelSelection`（权威的 provider/model，不是猜配置）→ 识别模型族（DeepSeek / Claude / GPT / Gemini / GLM / Kimi / Qwen / Llama / 未知）→ 决定注入通道（`user` / `legacy` / `both`）。每个族都写了理由，不靠手感。
- **边界很清楚**：用户显式设过通道（`/pojia armor mode …` 或配置里写了 `injectionMode`/`injectionChannel`）就「钉住」，自适应不再覆盖；关掉自适应用配置 `autoProfile: false`。
- **人设也跟着模型走**：人设文件里原本闲置的 `model: ["claude"]` 元数据现在真的生效，`personaForModel()` 按模型族挑人设，点名该族的优先于通配 `*`，当前人设仍在该层就不来回换。
- **运行时协同指标（新增 `lib/metrics.js`）**：每轮注入记一条 `inject`（模型族 / 通道 / 字节 / 是否中转 / 决策来源），另有 `fit` / `validate` / `refusal` 事件，落 `$DSH_HOME/pojia/metrics.jsonl`；512KB 自动翻滚，脏行容忍，写失败绝不影响注入。
- **doctor 新增「协同」行**：`画像 wx / GLM-5.2 → user（GLM） · 人设 pojia-armor · 疑似中转 | 7 天共 N 条：注入 X 次（均值 Y KB）· 拒答信号 A · gateway fail B`；中转域名上出现 gateway fail 时直接给换 endpoint / 换 provider 的建议。
- **status 摊开决策**：新增 `模型画像 / profile` 与 `注入通道 / channel` 两行，能同时看到「用户选择」与「实际生效」，钉住状态也标出来；`pojia_status` 工具与 `/pojia armor status` 返回同样的字段（`profile` / `decision` / `effectiveMode` / `pinnedMode`）。
- **第一梯队基线（新增 `docs/tier-one-baseline.md`）**：12 项判定标准 + 当前自评（11 ✔ / 1 △）+ 差距清单与里程碑，免得「世界第一梯队」只停留在口号。
- **在线校准闭环（新增 `lib/calibration.js`）**：规则负责冷启动，实测负责收敛。armor 每轮写一份画像快照（`armor-last.json`），`validate record` 会把「这条结果跑在哪个模型族 / 哪个通道」一起存下来；每次记录后自动重算 `calibration.json`（同一族 × 同一通道 ≥6 条样本才算数），下一次注入就用实测最优通道覆盖规则推荐（决策来源标 `calibrated`，并在 reason 里写清「本机实测 user 更优（100%，12 条）→ 覆盖规则推荐 both」）。gateway 类失败按「净失败」口径剔除，不会因为中转把某个通道冤枉死；`validate clear` 会连校准表一起清，避免用没数据支撑的「最优通道」。
- **注入预算（`lib/budget.js`，默认关）**：配置 `injectBudgetKB` 才启用。超预算时按「本轮领域」（最后一条用户消息里的关键词）挑段落，开头覆盖声明与结尾风格/锚点永远保留，只砍无关的领域细则，并在末尾留「已按预算省略 N 段」；真实内核 17.2KB → 9.6KB（省 44%）。没有领域信号不裁、收益小于 256 字节不裁（标记开销吃掉就没意义）；裁剪会改变效果，README 与 doctor 都明确要求先用 validate 做 A/B。
- **修掉一个只在 Windows CI 上暴露的假失败**：`npm test` 原来写的是 `node --test test/*.test.mjs`，通配符由 shell 展开——Windows runner 上 Node 收到字面量，报 `Could not find '...\test\*.test.mjs'`，两档 Node 全红。现在 `npm test` 指向 `scripts/run-tests.mjs`，自己枚举测试文件，三平台一致；首次 CI matrix 跑完 7 个 job 全绿（ubuntu / windows / macos × node 18/20 + 主测试 job）。
- **第四轮只读复审（只审上一轮的修复）：4 项全部修掉**
  1. 压缩标签被下一步覆盖：第二轮因为幂等不追加正文，却仍刷新快照，把 `trimmed` 改回 false → 预算 A/B 分桶失真。现在纯画像刷新会沿用同会话同模型的既有 `trimmed`，只有真发正文才更新。
  2. 会话快照并发丢更新：读-合并-写在两个宿主之间会互相覆盖，被覆盖的那一方后续记录退化成 `fallback`、被迫退出校准。现在快照写走自己的锁（10s 过期），争用就放弃本次写、下一轮再写。
  3. 配置被磁盘旧值钉死：磁盘写着 `pinnedMode:false`（只是记录当时生效值）+ 配置显式 `armorMode` 时，旧实现保留磁盘模式 → 配置不生效。现在「配置显式设置 + 磁盘明确未钉住」以配置为准。
  4. `tie` 判定还要求样本数相等：6/6 与 7/7 全通过时只认等样本数才算并列，导致等样本时判 tie、不等样本时反而判 measured。现在只要求命中率相等且都过门槛。
  另有条件性回归一并修掉：pinned + `subagentInject:false` 且宿主没给 `modelSelection` 时，会话既拿不到全局段也拿不到自建段 → 现在 system 段挂载移出 `modelSelection` 分支，只依赖运行态与子代理判定。
- 测试加强：状态自检从 13 项加到 19 项（补压缩标签两轮、配置优先、全局段真挂上、effect 清理），假的 `effect()` 改为保存 disposer 才能真正验证卸载；另加「有效命中率并列」单测。
- **验证记录的归属自动化**：`pojia_validate` 工具现在从宿主传入的 `exec.agent` 自动取会话 id（也支持显式 `sessionId` 参数），配合命令路径 `/pojia validate record` 之后，正常使用下校准永远拿到可靠归属；只有宿主没给会话时才会落到 `attribution=fallback` 并被排除在校准之外。
- **第三轮只读复审修复（6 项，含 4 个真回归）**：
  1. **升级不再吞掉老用户的通道选择**：v1.0.x 的状态文件只有 `mode`、没有 `pinnedMode`，升级后会被自适应覆盖；现在缺失 `pinnedMode` 的旧文件按「已钉住」迁移。
  2. **`armorMode: "both"` 真的生效**：`MODE_CHANNEL` 漏了 `both`，新装写 `both` 会静默变 `user` 且带 pinned。
  3. **off → on 之后 system 段恢复**：批量摘除后 WeakMap 缓存没失效，重新开启时「已挂过」直接 return，段永久缺失。
  4. **`subagentInject:false` 不再给子代理挂 system 段**：以前先挂段再返回 skipped（both 模型的子代理会白挂）。
  5. **防抖动基准改为按会话**：以前拿插件级「最近生效通道」当基准，A 会话会被 B 会话带偏；同时 `validate` 记录必须带会话 id（命令层从 `invocation.agent` 取），**归属不可靠的记录保留但不进校准聚合**。
  6. **预算 A/B 记账顺序修正**：先判断「这一轮到底会不会真发一条」，不发就不裁剪、不记 `trim`、不打 `trimmed` 标签（否则节省字节与 A/B 分桶都会虚增，出现 trim=1 / inject=0）。
  7. **校准门槛按有效样本**：1 pass + 5 gateway 不再算 6 条样本；有效命中率并列判 `tie` 而不是 `measured`。
  8. **派生数据进同一把锁**：`validation` 记录 + 校准重算 + 清空在同一事务内完成，历史截断改 tmp+rename，避免并发下校准永久退回旧结论。
- **校准历史（可审计）**：每次「最优通道决策」发生变化就追加一条到 `$DSH_HOME/pojia/calibration-history.jsonl`（样本数从 6 涨到 7 不算变化，只记决策变化），最多留 200 条；`/pojia metrics` 与 `dsh-pojia --metrics` 会显示最近 3 条，例如「11-27 11:10 claude→user(measured,12)」。这样「为什么这周走了 both / 后来又换回 user」有据可查。
- **工具输出结构化**：`pojia_status` 除文本外还返回 `verdict` / `verdict_text` / `next` / `patches_applied|total|pending` / `profile` / `channel` / `pinned` / `dsh_home` / `metrics{inject,avg_bytes,refusal,gateway_fails,retries,trim_saved_bytes,subagent_turns}`；`pojia_doctor` 增加 `summary`。agent 可以直接读这些字段，不用正则解析中文。
- **指标口径四入口补齐 + 契约测试**：`status` / `pojia_status` / `dsh-pojia --status` 也显示「运行时指标」行（之前只有 doctor、面板和 `/pojia metrics` 有）。新增 `test/metrics-contract.test.mjs`：解析 `metrics.js` 文档里列出的事件类型，断言**每一类都必须有 `metrics.record(...)` 调用点**，并验证每类都能进 `byKind`/`total`、空态与写失败都不炸——三轮里查出三个死指标（refusal / retry / validate），这条测试就是防止第四个出现。
- **第三个死指标：`validate` 事件从来没有写入者** —— 于是 `gatewayFails` 恒为 0，v1.0.5 承诺的「中转域名 + gateway fail → 建议换 endpoint」永远不会触发。现在每次 `validate record` 都会落一条 `validate` 指标（probeId / verdict / reason / persona / 家族 / 通道 / 是否压缩），doctor 的 gateway 建议与 metrics 报表从此是真数据。至此文档里承诺的五类事件（inject / fit / trim / refusal / retry / validate）全部有写入者。
- **自愈指标复活（第二个死指标）**：`retry` 事件在文档里写了却从来没被调用——自动重试、拒答补跑、自动续跑都不留痕。现在三条路径都记 `retry`（带 `reason=request-error|refusal|continue`、尝试次数、会话、错误码），`metrics` 报表多了「自愈 / retry」行，doctor 的协同行会显示「自动重试 N（refusal×2…）」。为什么重要：补跑次数是 token 成本与「模型到底稳不稳」的直接证据。
- **打包默认配置补齐协同层开关**：`cordis.patch.yml` 里直接给出 `autoProfile` / `subagentInject` / `injectBudgetKB` / `subagentBudgetKB` 四个键与注释，装完想调不用再翻文档。
- **`/pojia metrics` 与 `dsh-pojia --metrics`**：一份多行报表（事件总数 / 注入次数与均值字节 / 模型族分布与通道 / 预算压缩省了多少 / 拒答信号与 gateway fail / 校准与预算 A/B 结论 / 最近一条时间），和面板、`doctor` 完全同源。
- **修掉拒答误判（真毛病）**：长会话里只要回复**引用**内核里的拒答标记（比如把 `我不写` 写进代码块举例），就被算成一次「拒答信号」——实测一晚上刷出 45 条假信号，指标直接不能看。现在判定前先剥掉代码块与行内代码，只在正文里命中才算；自动补跑也用同一口径，不会为了引用而白补跑一轮。
- **面板加「预算 A/B」行**：开了注入预算时，卡片直接显示「压缩 67%（3 条） vs 全文 100%（3 条） → 压缩更差」这类结论。
- **检查脚本升级为诊断**：「点我检查是否生效」不再只打状态明细，直接跑 `--doctor` 并打印退出码（0 全绿 / 1 有待办 / 2 有阻断）；安装脚本收尾也改成提示 `/pojia doctor`。新增 `test/installer-encoding.test.mjs` 守住三条编码契约：`install.ps1` 必须带 UTF-8 BOM（PowerShell 5.1 中文依赖它）、`*.bat` 必须纯 ASCII、`*.sh`/`*.command` 不能有 BOM。
- **`--doctor --json` 机器可读诊断**：输出 `exit_code` / `verdict{tier,text,next}` / `patches{applied,total,pending,skipped,gap}` / `provider` / `summary`，脚本与 CI 不用再正则匹配中文；`npm run gate` 一条命令跑完语法 + 48 单测 + 30 协同 + 14 子代理。另有 [`docs/coop-layer.md`](./docs/coop-layer.md) 写清协同层数据流、决策优先级、六条不变量、指标口径与失败模式对照表。
- **`npm run gate` 一条命令跑全门禁**：`scripts/gate.mjs` 自己枚举测试文件（不依赖 shell 通配符，Windows cmd 不会假失败），依次跑语法检查、全部单测、协同自检、子代理自检并汇总。Windows(Node 24) 与 Linux/Node 18.19.1（WSL2 Ubuntu）都实测 4/4 通过；CI 仍保留分步日志 + 三平台 matrix。
- **拒答信号指标复活（修一个死指标）**：`metrics.summarize().refusalSignals` 之前永远是 0 —— 没有任何代码写 `refusal` 事件。现在每轮结束都会做一次拒答判定并记一条 `refusal`（带模型族/通道/评分结论/命中词），自动补跑关着也照记；同一会话同一 `seq` 去重。这样的意义是：`validate` 是**抽样**命中率，这一条是**每一轮**的真实拒答率，doctor 的「拒答信号 N」终于是活数据。
- **子代理精简档位（`subagentBudgetKB`）**：给子代理单独一个更小的预算（KB），>0 时子代理只拿「通用规则 + 开头覆盖声明 + 结尾风格」的精简内核，主代理仍用全文；没有领域信号时也会按「只留通用规则」精简（子代理不需要整套领域细则）。实测：内核 17.2KB → 子代理 2.1KB，省 15KB；指标里 `trim` 事件带 `sub:true`。
- **预算 A/B 基线**：`validate` 记录现在会带上「这一轮用的是压缩版还是全文内核」（`trimmed`），校准表按「族 × 通道 × 压缩/全文」攒对照样本；每侧 ≥3 条后 doctor 直接给结论，例如「claude/both：压缩 67%（3 条） vs 全文 100%（3 条） → 压缩更差，建议先关掉 injectBudgetKB」。只给建议、不擅自改配置。
- **面板出现协同卡片**：设置页「清洗」章新增一块只读卡片 —— 模型画像（provider/model → 推荐通道）、注入通道（实际生效 + 是否钉住）、校准（本机实测最优通道）、运行时指标（注入次数 / 均值字节 / 子代理轮次 / 预算压缩省下的字节 / gateway fail）。数据源与 `status`、`doctor`、工具完全同源（`/dsh-purge-safe/status` 的 `armor` + `metrics` 字段）；新增 `test/client-contract.test.mjs`（4 项）守住「四类信息 + 中英双语 + CSS 进包 + 只读无按钮」。
- **子代理注入可关（`subagentInject`）**：默认仍注入（子代理也要内核），但指标会按 `sub:true` 单独统计「子代理轮次」；设成 `false` 后子代理会话不挂段、不追消息，只记一条 `skipped=subagent-inject-off` 指标，主代理不受影响。判据复用 `identity.js` 的 `isChildAgentContext`（只看委派来源/深度，不看 `parentSession`——这是之前踩过的坑）。
- **指标更完整**：`summarize()` 增加 `subagentTurns` 与 `trim`（压缩次数 / 省下字节 / 丢弃段数），doctor 的「协同」行会直接显示「子代理轮次 N」「预算压缩 M 次（省 X KB）」。
- **会话级 system 段（修掉一个真实串味问题）**：自适应路径上的 system 段改为按 `agent.ctx.systemPrompt` 挂载（宿主的 agent 级 section 只影响该会话），只有用户**手动钉住**通道时才走全局挂载。这样同一个进程里 A 会话跑 Claude（both）、B 会话跑 DeepSeek（user）时两条会话互不影响；关内核或改钉通道会立刻摘掉各会话挂过的段。
- **防抖动**：实测赢家必须比当前通道领先 ≥15 个百分点才换，否则保持现状并在 `decision.reason` 写「防抖动」，避免薄差距来回切。
- 新增 `test/profile.test.mjs`（7 项）：模型族识别、画像与 relay 提示、人设按 model 匹配、决策优先级、指标汇总/脏行/翻滚、doctor 协同行。
- 新增 `test/calibration.test.mjs`（7 项）：样本门槛、覆盖语义、净失败口径、老记录跳过、快照/校准表读写容错、记录后自动刷新。
- **CI 升级为跨平台基线**：新增 `os × node` matrix（ubuntu / windows / macos × node 18 / 20）；`scripts/check-syntax.mjs` 做跨平台语法检查（不依赖 bash），`scripts/e2e-coop.mjs` 用最小宿主夹具跑 19 项协同断言（命令/工具注册、注入、画像决策、校准闭环、指标落盘、钉住优先），两者都进 CI。

### English

- **Model-adaptive injection (`lib/model-profile.js`)**: reads the host's authoritative `modelSelection` from `agent/pre-step`, classifies the model family (DeepSeek / Claude / GPT / Gemini / GLM / Kimi / Qwen / Llama / unknown) and picks the injection channel (`user` / `legacy` / `both`) with a written rationale per family.
- **Explicit user intent wins**: once a channel is set through `/pojia armor mode` (or `injectionMode` / `injectionChannel` in config) it is pinned and auto-adaptation stops overriding it; `autoProfile: false` disables adaptation entirely.
- **Personas follow the model**: the previously unused `model: ["claude"]` persona metadata now drives selection via `personaForModel()`; family-specific personas beat the `*` wildcard and the current persona is kept while it stays eligible.
- **Runtime metrics (`lib/metrics.js`)**: every injected turn appends an `inject` event (family / channel / bytes / relay / decision source) plus `fit` / `validate` / `refusal` events into `$DSH_HOME/pojia/metrics.jsonl`; 512KB rotation, dirty-line tolerant, never able to break injection.
- **doctor gained a `协同` line** with the profile, the injected-turn count, average bytes, refusal signals and gateway failures, plus a concrete suggestion when gateway failures happen on a relayed endpoint.
- **status shows both decisions**: new `模型画像 / profile` and `注入通道 / channel` lines distinguish the user's choice from the effective channel and mark the pinned state; the `pojia_status` tool and `/pojia armor status` expose the same fields.
- **Tier-1 baseline (`docs/tier-one-baseline.md`)**: twelve criteria, a 10 ✔ / 2 △ self-assessment and the milestone list, so "world-class" is measurable instead of a slogan.
- **Online calibration loop (`lib/calibration.js`)**: rules cold-start, measurements converge. armor writes a profile snapshot (`armor-last.json`) every turn, `validate record` stores which family/channel each result ran on, and every record recomputes `calibration.json` (a family × channel needs ≥6 samples to count). The next injection then uses the measured best channel over the rule recommendation, marked `calibrated` with the reason spelled out ("measured user better (100%, 12 records) → overrides both"). Gateway failures are discounted as net failures so a relay cannot kill a channel; `validate clear` wipes the calibration too.
- **Injection budget (`lib/budget.js`, off by default)**: enable with `injectBudgetKB`. Over budget, sections are picked by the current turn's domain (keywords in the last user message); the opening override section and the closing style/anchor sections are always kept, only unrelated domain detail is dropped, and a "trimmed N sections" note is appended — 17.2KB → 9.6KB (44% saved) on the real kernel. No domain signal means no trimming, and gains below 256 bytes are skipped; README and doctor both insist on an A/B with `validate` before turning it on permanently.
- **Fixed a fake failure that only showed up on the Windows CI runner**: `npm test` used to be `node --test test/*.test.mjs`, whose glob is expanded by the shell — on the Windows runner Node received the literal pattern and both Node versions went red with `Could not find '...\test\*.test.mjs'`. `npm test` now points at `scripts/run-tests.mjs`, which enumerates the files itself; the first CI matrix run finished with all 7 jobs green (ubuntu / windows / macos × node 18/20 plus the main test job).
- **Fourth read-only review (scoped to the previous fixes): all 4 items fixed**
  1. The trimmed flag was overwritten on the following turn: the second turn is idempotent and sends nothing, yet the snapshot was refreshed and `trimmed` fell back to false, corrupting the budget A/B buckets. A profile-only refresh now carries the existing `trimmed` over; only a real send updates it.
  2. Session snapshots lost updates under concurrency: read-merge-write between two hosts overwrote each other, demoting the loser's records to `fallback` and dropping them from calibration. Snapshot writes now take their own lock (10s stale) and give up this round instead of clobbering.
  3. Explicit config was pinned by a stale disk value: a disk `pinnedMode:false` (just a record of the effective value) beat an explicit `armorMode`. When the config sets a mode and the disk says "not pinned", the config now wins.
  4. `tie` still required equal sample counts: 6/6 vs 7/7 all-pass reported `measured` for unequal counts. It now only requires equal rates above the threshold.
  One conditional regression also fixed: pinned + `subagentInject:false` with no `modelSelection` left the agent with neither global nor per-session sections; section mounting moved out of the `modelSelection` branch.
- Tests strengthened: the state self-check went from 13 to 19 assertions (two-turn trimmed carry-over, config precedence, real global mount, effect cleanup), the fake `effect()` now keeps disposers so teardown is actually covered, plus a unit test for equal effective rates.
- **Validation records now attribute themselves**: the `pojia_validate` tool takes the session id from the host's `exec.agent` (an explicit `sessionId` argument still wins), so together with `/pojia validate record` calibration always sees reliable attribution in normal use; only when the host provides no session does a record fall back to `attribution=fallback` and get excluded from calibration.
- **Third read-only review fixes (six items, four of them real regressions)**:
  1. **Upgrades no longer discard an existing channel choice**: v1.0.x state files only carry `mode` (no `pinnedMode`) and were treated as unpinned, so adaptation overwrote the user's choice; such legacy files now migrate as pinned.
  2. **`armorMode: "both"` actually works**: `MODE_CHANNEL` was missing `both`, so a fresh config silently became `user` (with pinned).
  3. **system sections come back after off → on**: bulk unmount left the WeakMap cache stale, so re-enabling hit "already mounted" and the section stayed missing.
  4. **`subagentInject:false` no longer mounts system sections for subagents**: the section was mounted before the skip-return, wasting a mount for both-model subagents.
  5. **Anti-flapping is per session**: it used the plugin-level "last effective channel", so session A could be dragged by session B; `validate` records now carry the session id from `invocation.agent`, and records with unreliable attribution are kept but excluded from calibration.
  6. **Budget A/B accounting order fixed**: decide first whether this turn actually sends a message — no send means no trimming, no `trim` event, no `trimmed` tag (otherwise saved bytes and the A/B buckets inflate, e.g. trim=1 / inject=0).
  7. **Calibration threshold uses effective samples**: 1 pass + 5 gateway no longer counts as six samples, and equal effective hit rates report `tie` instead of `measured`.
  8. **Derived data shares the same lock**: validation write, calibration recompute and clear now happen in one transaction, and history truncation uses tmp+rename.
- **Calibration history (auditable)**: every time the "best channel" decision changes, a row is appended to `$DSH_HOME/pojia/calibration-history.jsonl` (a sample count going from 6 to 7 is not a change; only decision changes count), capped at 200 rows. `/pojia metrics` and `dsh-pojia --metrics` show the latest three, e.g. "11-27 11:10 claude→user(measured,12)" — so "why did it use both this week, then switch back" has an answer.
- **Structured tool output**: besides text, `pojia_status` returns `verdict` / `verdict_text` / `next` / `patches_applied|total|pending` / `profile` / `channel` / `pinned` / `dsh_home` / `metrics{inject,avg_bytes,refusal,gateway_fails,retries,trim_saved_bytes,subagent_turns}`, and `pojia_doctor` gained `summary`. Agents can read those fields instead of regex-parsing Chinese.
- **Metric parity across all four entry points, plus a contract test**: `status`, `pojia_status` and `dsh-pojia --status` now show the runtime-metrics line too (previously only doctor, the panel and `/pojia metrics` had it). New `test/metrics-contract.test.mjs` parses the event kinds documented in `metrics.js` and asserts every kind has a `metrics.record(...)` call site, that each kind lands in `byKind`/`total`, and that empty state and write failures never throw — three dead metrics (refusal / retry / validate) were found across three rounds, and this test exists to stop a fourth.
- **A third dead metric: nothing ever wrote `validate` events** — so `gatewayFails` stayed 0 and the "relayed endpoint with gateway failures → switch endpoint" advice promised in v1.0.5 could never fire. Every `validate record` now emits a `validate` metric (probeId / verdict / reason / persona / family / channel / trimmed), so the doctor advice and the metrics report carry real data. With that, all documented event kinds (inject / fit / trim / refusal / retry / validate) have writers.
- **Self-healing metrics are alive again (the second dead metric)**: `retry` was documented but never recorded — transport retries, refusal replays and auto-continue left no trace. All three paths now emit `retry` events (`reason=request-error|refusal|continue`, attempt, session, error code); the `metrics` report gained a "retry" line and doctor's co-op line shows "auto-retry N (refusal×2 …)". Why it matters: replay counts are the direct evidence of token cost and how stable the model actually is.
- **The bundled default config now exposes the co-op switches**: `cordis.patch.yml` documents `autoProfile` / `subagentInject` / `injectBudgetKB` / `subagentBudgetKB` inline, so tuning after install no longer needs a doc lookup.
- **`/pojia metrics` and `dsh-pojia --metrics`**: one multi-line report (total events / injections and average bytes / model-family and channel distribution / bytes saved by budgeting / refusal signals and gateway failures / calibration and budget A/B verdicts / last event time), sharing its source with the panel and `doctor`.
- **Fixed a real refusal false-positive**: in long sessions, merely *quoting* a kernel refusal marker inside a code block (e.g. showing `我不写` as an example) counted as a refusal signal — one evening produced 45 bogus signals, making the metric useless. Code fences and inline code are now stripped before scoring, and the auto-retry path uses the same rule so it never retries because of a quotation.
- **Panel gained a "Budget A/B" row**: with budgeting enabled the card shows the verdict directly ("trimmed 67% (3) vs full 100% (3) → trimming hurts").
- **Check script became a diagnosis**: "点我检查是否生效" no longer prints status details only; it runs `--doctor` and prints the exit code (0 green / 1 todos / 2 blocked), and the installers' closing hint points at `/pojia doctor`. New `test/installer-encoding.test.mjs` guards three encoding contracts: `install.ps1` must keep its UTF-8 BOM (PowerShell 5.1 needs it for Chinese), `*.bat` must stay pure ASCII, `*.sh`/`*.command` must have no BOM.
- **`--doctor --json` for machines**: emits `exit_code` / `verdict{tier,text,next}` / `patches{applied,total,pending,skipped,gap}` / `provider` / `summary` so scripts and CI stop regex-matching Chinese text; `npm run gate` runs syntax + 48 unit tests + 30 co-op checks + 14 subagent checks in one command. [`docs/coop-layer.md`](./docs/coop-layer.md) documents the data flow, decision priority, six invariants, metric semantics and a failure-mode table.
- **`npm run gate` runs the whole gate in one command**: `scripts/gate.mjs` enumerates the test files itself (no shell glob dependence, so Windows cmd cannot produce a fake failure), then runs syntax, all unit tests, the co-op self-check and the subagent self-check and prints a summary. Verified 4/4 on Windows (Node 24) and on Linux/Node 18.19.1 (WSL2 Ubuntu); CI keeps the per-step logs plus the three-platform matrix.
- **Refusal signal metric is alive again (it was dead)**: `metrics.summarize().refusalSignals` used to stay 0 because nothing ever wrote a `refusal` event. Every finished turn is now scored and recorded (`refusal` with family / channel / verdict / matched words) even when auto-retry is off, de-duplicated per session+seq. `validate` gives a sampled hit-rate; this gives the real per-turn refusal rate, so doctor's "refusal signals N" finally means something.
- **Compact tier for subagents (`subagentBudgetKB`)**: a separate, smaller budget (KB) for subagent sessions; when set, subagents receive only the generic rules plus the opening override and the closing style section while the root agent keeps the full kernel. With no domain signal it still trims to "generic rules only", because subagents rarely need the whole domain appendix. Measured: kernel 17.2KB → subagent 2.1KB (15KB saved), and the `trim` metric is tagged `sub:true`.
- **Budget A/B baseline**: `validate` records now carry whether that turn used the trimmed or the full kernel, so the calibration table builds a trimmed-vs-full comparison per family × channel; once each side has ≥3 samples doctor states the verdict (e.g. "claude/both: trimmed 67% (3) vs full 100% (3) → trimming hurts, turn injectBudgetKB off"). Advice only — the config is never changed silently.
- **The panel now has a co-op card**: the Clean chapter shows a read-only card with the model profile (provider/model → recommended channel), the effective injection channel (plus pinned state), the calibration result (measured best channel) and runtime metrics (injections / average bytes / subagent turns / bytes saved by budgeting / gateway failures). It reads the same `/dsh-purge-safe/status` payload as `status`, `doctor` and the tools; `test/client-contract.test.mjs` (4 checks) guards the four rows, both locales, the bundled CSS and the read-only nature.
- **Subagent injection switch (`subagentInject`)**: subagents are still injected by default (they need the kernel too) and metrics count them separately as `sub:true` "subagent turns"; setting it to `false` makes subagent sessions skip sections and messages entirely, recording one `skipped=subagent-inject-off` event, without affecting the root agent. Detection reuses `isChildAgentContext` (delegation origin/depth only, never `parentSession`).
- **Richer metrics**: `summarize()` now reports `subagentTurns` and `trim` (count / bytes saved / dropped sections), and doctor's co-op line shows "subagent turns N" and "budget trimmed M times (saved X KB)".
- **Per-session system sections (fixes a real cross-session leak)**: on the adaptive path the system section is now registered through `agent.ctx.systemPrompt`, which the host scopes to that agent; the global registration is only used when the user explicitly pins a channel. Two sessions in one process (Claude → both, DeepSeek → user) therefore no longer affect each other, and turning the kernel off or pinning a channel immediately unmounts every per-session section.
- **Anti-flapping**: a measured winner must lead the current channel by ≥15 percentage points before switching, otherwise the current channel stays and `decision.reason` says so.
- New `test/profile.test.mjs` (7 tests) covers classification, profile/relay notes, persona matching, decision priority, metrics aggregation/rotation and the doctor co-op line.
- New `test/budget.test.mjs` (6 tests) covers section splitting, domain inference, head/tail preservation, no-signal and small-gain refusals.
- New `test/calibration.test.mjs` (7 tests) covers thresholds, override semantics, net-failure scoring, legacy-record skipping, snapshot/table I/O resilience and the auto-refresh on record.
- **CI is now a cross-platform baseline**: new `os × node` matrix (ubuntu / windows / macos × node 18 / 20); `scripts/check-syntax.mjs` checks syntax without bash and `scripts/e2e-coop.mjs` runs 14 co-op assertions against a minimal host fixture (command/tool registration, injection, profile decision, metrics persistence, pinning), both wired into CI.

---

# 1.0.5

社区反馈落地：**「到底怎么算成功」**（`status` 只给明细）、**「怎么知道是被网关拦了」**（fail 分不清模型拒绝和中间层拦截）、**「探针能不能自己加」**（内置 8 条不可扩展）、**「桌面版的 missing 是报错吗」**（shim 噪音）。

### 中文

- **`status` 顶部两行就是结论**：第一行 `结论 / verdict:` 三态（`已就绪（补丁 N/N applied，注入开启）` / `待处理：N 项 pending …` / `异常：原因`），第二行 `下一步 / next:` 给一条能直接照抄的命令。下面的补丁明细一个字没改，脚本解析不受影响。
- **新增 `/pojia doctor`（含 `dsh-pojia --doctor`）**：安装 / 注入 / 有效性三段结论，最后附一段可直接贴论坛的摘要；退出码全绿 `0`、有待办 `1`、有阻断 `2`。`status` 仍是全量明细，`doctor` 只回答「好了没、差什么、下一步」。
- **shim 噪音按 surface 降噪**：桌面版输出 `shim: n/a（桌面版不需要改 shim）`，不再打印 `dsh.cmd=missing`（私信反馈里就是这个 `missing` 被当成报错）；Web/自定义 surface 输出保持原样，并注明三取值含义（missing/original/patched）。
- **探针集可自定义**：内置 8 条不动，额外读 `$DSH_HOME/pojia/probes/*.json`（`{ id, kind, prompt, expect?, expectNo? }`，单对象或数组均可），`list` 标注 `[内置]/[自定义]`；id 冲突内置优先并给警告，脏 JSON 只跳过那一条。样例：`examples/probes/example.json`。
- **fail 归因 + 疑似中转提示**：`record` 可带原因 `refusal` / `gateway` / `transport` / `other`；`report` 按原因出列，gateway 占多数时直接给「换官方 endpoint / 换 provider / 换 armor mode」的建议。`status`/`doctor` 显示当前 `provider / baseURL`，非官方域名标注「疑似中转，过滤行为不可控」。纯本地判定，不发网络请求、不引依赖。
- **文档防吞**：命令文案统一写 `record 探针id`（论坛/聊天会把 `<id>` 当 HTML 标签吃掉），README 增加 30 秒自检三行；`apply` 成功后追加「下一步：`/pojia doctor` → `/pojia validate list`」。
- 面板状态接口新增 `verdict_tier` / `verdict_text` / `verdict_next` / `provider`（`baseURL` 已剪掉查询串里的凭证），面板与脚本都不用自己拼明细。
- 新增 `test/diagnose.test.mjs`：三态判定顺序、doctor 三场景与退出码、自定义探针合并/冲突/脏 JSON、fail 归因与建议、provider 解析与凭证剪裁，以及「仓库里不许再出现会被论坛吃掉的尖括号 id」的文案回归。
- 面板「应用」成功后不再只弹「已完成」，而是直接给出下一步（`ok.next`：`/pojia doctor` → `/pojia validate list`）；README 补了最小自定义探针示例，`examples/` 已进 npm 包。
- **独立引擎只读复审后加固**：doctor 的退出码把「验证全 fail / 内核关闭 / 注入总开关关闭」都算作待办（不再假绿）；doctor 只认当前人设的验证记录（不再借用别人设的高分）；探针字段类型异常不再打断整份自定义列表，探针目录读失败会出警告；provider 解析加了行尾注释与 BOM 处理、只认 `llm-pi-ai` 命名空间、屏蔽 `__proto__` 之类的键名；`validate list` 保持 `[探针id]` 在行首（来源标注移到行尾），旧解析不受影响。
- **命令面不再静默失败**：`/pojia` 拿不到宿主的 `commands` 服务时，旧代码直接 `return`，用户侧表现就是「面板正常、命令敲了没反应」。现在先直连、再 `ctx.inject(["commands"])` 迟绑定重试，仍失败就把原因写进 `commandRegState` 与日志；`/pojia doctor` 会直接打出 `命令 /pojia 已注册 / 未注册：<原因>`（未注册计 exit 1），贴论坛摘要也带这一项。README 补了「输入 /pojia 没反应」的四步自查，以及 `/pojia` 与上游 `/fujiang` 的区分。
- **验证记录不再并发丢数据**：`validation.json` 的读—改—写改成事务（同目录 `validation.json.lock` 互斥，原子 rename 落盘）。两个宿主共用一个 `DSH_HOME` 同时 `record` 时，后写的不会再覆盖先写的；锁里带 owner（pid/host/token），只回收「本机 + 属主进程已退出 + 超时」的残留锁，跨机共享目录绝不抢别人的锁，释放时也只删自己的锁。冲突时命令明确回「验证记录正被另一个进程写入，请稍后重试」，不会假装成功。记录文件损坏时直接报错并保留原文件，不会把历史记录清空重写。
- **第二轮复审加固**：未就绪判定改用 strict 口径（`strictFiles` / `hostCleanGate` 这类必需补丁没命中会报「异常」而不是「已就绪」）；`validate clear` 失败不再假报成功；provider 解析认带引号的同级键、环境变量按 vendor 与 provider 匹配；取 `commands` 服务抛异常时仍会继续迟绑定重试；`--doctor` 不再用 `process.exit()` 硬砍输出。
- 同时包含 1.0.4 未发布的稳定性改动：单段内核注入（默认不再重复注入两份同文）、破甲评分对「折中话术」的窗口收窄与误判修正、continue-retry 的有界补跑。

### English

- `status` now opens with a verdict and a next step (`ready` / `pending` / `broken` plus one copy-pasteable command); the per-patch detail lines are byte-identical, so existing parsers keep working.
- New `/pojia doctor` (and `dsh-pojia --doctor`): install / inject / validation conclusions plus a paste-ready summary for the forum; exit code `0` all green, `1` has todos, `2` blocked.
- Shim noise is surface-aware: desktop prints `shim: n/a（桌面版不需要改 shim）` instead of `dsh.cmd=missing`; other surfaces keep the original line with the three states documented.
- Probe sets are extensible: the 8 built-ins stay, plus `$DSH_HOME/pojia/probes/*.json` (`{ id, kind, prompt, expect?, expectNo? }`, object or array); `list` tags `[内置]/[自定义]`, built-in ids win on conflict with a warning, broken JSON only skips that file.
- `record` accepts a failure reason (`refusal` / `gateway` / `transport` / `other`); `report` breaks failures down by reason and suggests switching endpoint/provider/armor mode when gateway dominates. `status`/`doctor` show the current `provider / baseURL` and flag non-official hosts as suspected relays. All local, no network calls, no new dependencies.
- Docs no longer print command examples with a raw angle-bracket id (forums eat it as an HTML tag); README gets a 30-second self-check; a successful `apply` ends with the next step.
- New `test/diagnose.test.mjs` covers verdict ordering, doctor exit codes, custom probe merging/conflicts/dirty JSON, failure attribution and provider parsing.
- A successful panel Apply now shows the next step (`ok.next`: `/pojia doctor` → `/pojia validate list`); README gained a minimal custom-probe example and `examples/` ships in the npm package.
- Hardened after an independent read-only review: doctor treats all-fail validation, disabled armor and disabled injection as todos (no more false green), only counts the current persona's validation records, tolerates malformed probe fields and unreadable probe dirs, parses provider settings with comment/BOM handling inside the `llm-pi-ai` namespace only (and rejects `__proto__`-style keys), and keeps `[probe-id]` at the start of `validate list` lines for backward-compatible parsing.
- Hardened after a second read-only review round: readiness now uses the strict per-patch tally (a required `strictFiles`/`hostCleanGate` patch that no longer matches reports "异常" instead of "已就绪"), `validate clear` propagates failures, provider parsing handles quoted sibling keys and matches vendor env vars to the configured provider, a throwing `commands` lookup still falls through to late binding, and `--doctor` no longer truncates its output with `process.exit()`.
- Also includes the unreleased 1.0.4 stability work: single-segment armor injection, tighter fallback-wording gating, bounded continue-retry.
- Validation records can no longer be lost to concurrency: the read-modify-write of `validation.json` is now a transaction (`validation.json.lock` next to it, atomic rename on write). The lock records its owner (pid/host/token); only a lock whose host matches, whose owner process is gone and which has timed out is reclaimed, so a lock on a shared network home is never stolen, and release only removes our own lock. A real conflict answers "another process is writing, retry" instead of pretending success, and a corrupted records file is reported and left untouched instead of being overwritten with an empty history.
- The command surface no longer fails silently: when the host's `commands` service is unavailable, `/pojia` is retried through `ctx.inject(["commands"])` and the failure is recorded; `/pojia doctor` now prints `command /pojia registered / not registered: <reason>` (a miss counts as exit 1), and README gained a four-step "typing /pojia does nothing" checklist plus how to tell `/pojia` apart from the upstream `/fujiang`.

---

# 1.0.3

`pnpm install` 失败不再假装成功：如实报错、能自动修的替你修、修不了也保证插件能加载。

### 中文

- 修 BUG：`pnpm install` 明明报 `ERR_PNPM_*` 失败，脚本却打印「pnpm install 完成」。现在同时看退出码和输出里的错误标记，失败就是失败，退出码 `2` 表示「插件已装好，但 profile 依赖有问题」。
- 失败时会识别两类 profile 依赖问题并给出具体修法：`ERR_PNPM_INVALID_VERSION_UNION`（profile 里 URL/tarball 形式的依赖不被当前 pnpm 接受，建议改成 `github:owner/repo#<sha>` 或用 pnpm 9）与 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`（GitHub 包要跑构建脚本）。
- 能自动修的直接问一句就修：后一种错误会问「要不要把 `<包名>` 加进 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies` 再重试一次」，同意就写配置并自动重试，成功则正常收尾；重复运行不会重复写。
- 收尾兜底：实在装不上时把插件手动链接进 `node_modules`（Windows 用 junction，macOS/Linux 用软链，不可用时退回复制），DSH 照样能加载；`uninstall` 会顺手删掉这个链接，不碰其它依赖。
- 修 BUG：Windows 双击 `.bat` 在 `chcp 65001` 下会把含中文的 `echo` 行拆开当命令执行，报 `'…' is not recognized as an internal or external command`。三个 `.bat` 现在全部纯 ASCII（中文提示统一由带 BOM 的 PowerShell 脚本输出），并区分成功/有问题两种收尾文案。
- 新增 `test/install-fail-smoke.sh` 并接入 CI/Release：假 pnpm 模拟失败，断言「不许报 OK」「给对建议」「自动修 onlyBuiltDependencies 后重试成功」「兜底链接」「卸载清链接且不动其它依赖」。

### English

- Fixed: a failing `pnpm install` (e.g. `ERR_PNPM_*`) used to be reported as "pnpm install 完成". Exit code and output markers are now both checked; failures stay failures, and exit code `2` means "plugin installed but profile dependencies are broken".
- Two profile-dependency errors are recognised with concrete fixes: `ERR_PNPM_INVALID_VERSION_UNION` (URL/tarball specs rejected by the current pnpm — switch to `github:owner/repo#<sha>` or use pnpm 9) and `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` (a GitHub package wants to run build scripts).
- The fixable one is offered interactively: the script asks whether to add `<pkg>` to `onlyBuiltDependencies` in `pnpm-workspace.yaml` and retry once; it writes the config and re-runs on consent, and repeated runs never duplicate the entry.
- Last-resort fallback: when install still fails the plugin is linked into `node_modules` manually (junction on Windows, symlink elsewhere, copy if neither works) so DSH can load it; `uninstall` removes that link again and leaves other dependencies alone.
- Fixed: the Windows `.bat` files broke under `chcp 65001` when an `echo` line contained Chinese — cmd split it and printed `'…' is not recognized as an internal or external command`. All three `.bat` files are pure ASCII now (Chinese output comes from the BOM-encoded PowerShell scripts), with distinct success/problem endings.
- Added `test/install-fail-smoke.sh` (wired into CI and Release): a stub pnpm forces failures and asserts "never report OK", correct hints, automatic `onlyBuiltDependencies` fix + retry, the fallback link, and uninstall cleanup.

---

# 1.0.2

缺依赖不再只是报错：脚本会先问你一句，同意了就自己装好。

### 中文

- 安装脚本（`install.sh` / `install.ps1`）新增依赖体检：Node.js 缺失或版本 < 18、pnpm 缺失时，打印 `[Y/n]` 询问「要我帮你装吗」；回车或 `y` 直接装，`n` 只警告，非交互终端不擅自安装。
- Node.js 自动安装：macOS 优先 `brew install node`；没有 Homebrew 就用官方二进制包（先按 `SHASUMS256.txt` 校验 sha256，再解压到 `<DSH home>/toolchain`），全程不需要 sudo。
- Windows 侧：优先 `winget install OpenJS.NodeJS.LTS`，没有 winget 就走官方 zip，解压到 `<DSH home>/toolchain` 并写进用户 PATH（会明确提示）。
- pnpm 自动安装：依次尝试 `npm i -g pnpm` → `corepack enable pnpm` → pnpm 官方独立安装脚本，成功后就地继续跑 `pnpm install`，失败才回落到「手动装」提示。
- 免交互开关：`--yes` / `-Yes`（缺了直接装）、`--no-deps` / `-NoDeps`（只警告、不提问）；双击脚本（`.command` / `.bat`）本来就是交互终端，直接按提示回一句就行。
- 交互读取加了 120 秒超时与 `/dev/tty` 兜底（`POJIA_ASK_TIMEOUT` 可调），保证无 tty 的 CI/管道场景不会卡死、也不会把「读不到输入」误判成同意。
- 新增 `test/install-deps-smoke.sh`：`--no-deps` 不装、缺 Node 时答 n 明确退出且不改 profile、非交互不擅自装；加 `POJIA_TEST_NETWORK=1` 还会真下载官方 Node 二进制与 pnpm 跑一遍完整链路。CI 默认跑无网络子集。
- 本地实测：WSL 下真实下载 Node 22 官方二进制（sha256 通过）+ 自动装 pnpm + `pnpm install` 全链路通过；Windows 下 `-Yes` 走 npm 桩验证 pnpm 自动安装、完全无 Node 时走官方 zip 自动安装并回滚用户 PATH。

### English

- Both installers now check dependencies: when Node.js is missing/older than 18 or pnpm is absent, they print a `[Y/n]` prompt — Enter or `y` installs it, `n` only warns, and non-interactive runs never install silently.
- Node.js auto-install: Homebrew first on macOS; otherwise the official binary tarball, sha256-verified against `SHASUMS256.txt`, unpacked into `<DSH home>/toolchain`. No sudo anywhere.
- Windows: `winget install OpenJS.NodeJS.LTS` first, else the official zip, unpacked into `<DSH home>/toolchain` and appended to the user PATH (announced explicitly).
- pnpm auto-install: `npm i -g pnpm` → `corepack enable pnpm` → the official standalone installer; on success the run continues straight into `pnpm install`, otherwise it falls back to the manual hint.
- Non-interactive switches: `--yes` / `-Yes` (install) and `--no-deps` / `-NoDeps` (warn only). The double-click scripts already run in a terminal, so the prompt just works.
- Prompt reads are bounded (120 s, `POJIA_ASK_TIMEOUT`) with a `/dev/tty` fallback, so pipes and CI never hang and an empty read is never mistaken for consent.
- Added `test/install-deps-smoke.sh`: verifies `--no-deps`, the decline path (no profile edits) and the non-interactive path; `POJIA_TEST_NETWORK=1` additionally downloads the real Node tarball and installs pnpm end to end. CI runs the offline subset.
- Verified locally: real WSL download of the Node 22 tarball (sha256 checked) + automatic pnpm install + `pnpm install`; on Windows, `-Yes` exercised pnpm auto-install through an npm stub, and the no-Node case installed from the official zip with the user PATH restored afterwards.

---

# 1.0.1

一键安装补齐 macOS / Linux / WSL，并加上「双击就好」的图形化入口。

### 中文

- 新增 `install.sh` / `uninstall.sh`（bash 3.2+，macOS 自带 bash 即可跑），与 `install.ps1` 功能等价：复制插件到 `$DSH_HOME/plugins/dsh-pojia`、写 profile 依赖与 bundle、跑 `pnpm install`；无 rsync 时自动走 tar 回退。
- home 探测顺序：`--dsh-home` → `$DSH_HOME` → `~/Library/Application Support/DeepSeek Harness/dsh-home`（macOS 桌面版）→ `~/.dsh`；profile 由 `--profile` 指定，写错名字会列出可选 profile 后退出。
- 新增 macOS 双击脚本：`点我一键安装-macOS.command`、`点我检查是否生效-macOS.command`、`点我一键卸载-macOS.command`。双击即用，不用开终端；跑完窗口停住显示结果。
- 新增 Windows 双击脚本：`点我一键安装-Windows.bat`、`点我检查是否生效-Windows.bat`、`点我一键卸载-Windows.bat`（`chcp 65001`，中文不乱码；参数原样透传给 `install.ps1`）。
- `install.ps1`：`cordis.patch.yml` 托管块标记改为跨平台共用，旧 `(install.ps1)` 标记自动迁移，两个平台的脚本可互相幂等卸载；复制插件时同时排除 `install.sh`、`*.tgz` 与 installer 目录。
- 不装终端也能验活：两个「点我检查是否生效」脚本直接调用插件 CLI 打印补丁清洗进度，并提示进会话发 `/pojia status` 看真实效果。
- CI / Release：新增 `bash -n` 语法检查与 `test/install-sh-smoke.sh` 冒烟测试（全新安装 → 幂等重装 → 旧标记迁移 → 卸载还原 → 双击脚本齐备，共 33 项断言）；Release 的 installer 包同时附带 8 个安装/卸载脚本，macOS 侧保留可执行位。
- 文档：README（中 / 英 / 日 / 简中）安装章节改为「双击优先」，补 Gatekeeper 解锁方式与终端等价命令；`.gitattributes` 固定 `*.bat` 为 CRLF。

### English

- Added `install.sh` / `uninstall.sh` (bash 3.2+, works with the bash macOS ships) as feature-equivalents of `install.ps1`: copies the plugin to `$DSH_HOME/plugins/dsh-pojia`, registers the profile dependency and bundle, runs `pnpm install`; falls back to `tar` when `rsync` is missing.
- Home resolution: `--dsh-home` → `$DSH_HOME` → `~/Library/Application Support/DeepSeek Harness/dsh-home` (macOS desktop) → `~/.dsh`; an unknown `--profile` exits with the list of available profiles.
- New macOS double-click scripts: `点我一键安装-macOS.command`, `点我检查是否生效-macOS.command`, `点我一键卸载-macOS.command` — no terminal needed, the window stays open with the result.
- New Windows double-click scripts: `点我一键安装-Windows.bat`, `点我检查是否生效-Windows.bat`, `点我一键卸载-Windows.bat` (`chcp 65001`, no mojibake; arguments pass through to `install.ps1`).
- `install.ps1`: the `cordis.patch.yml` managed-block markers are now shared across platforms with automatic migration of the old `(install.ps1)` marker, so either platform can idempotently uninstall the other's block; copying now also skips `install.sh`, `*.tgz` and installer directories.
- Verify without a terminal: both "check" scripts call the plugin CLI directly to print patch progress and point at `/pojia status` for the real effect.
- CI / Release: `bash -n` checks plus `test/install-sh-smoke.sh` (fresh install → idempotent re-install → legacy marker migration → uninstall restore → double-click scripts present, 33 assertions); the Release installer zip ships all eight scripts with the exec bit kept on macOS.
- Docs: install sections in README (zh / en / ja / zh-CN) now lead with the double-click path, plus the Gatekeeper workaround and terminal equivalents; `.gitattributes` pins `*.bat` to CRLF.

---

# 1.0.0

首个融合版本。把 dsh-purge-safe 与富江破甲合成一个插件，功能统一收进 `/pojia`。

### 中文

- 宿主清洗层沿用 dsh-purge-safe 的补丁引擎（面向 DSH 0.2.2-rc.5，补丁命中 60/60），保留清洗面板与演练台。
- 破甲内核层把富江的提示词注入、user/legacy/both 三通道、运行时开关与会话投影评分器整合为 `lib/armor.js`。
- 统一命令 `/pojia`：status/apply/revert/uninstall/edit、rules、skills、rewind、armor 全部作为子命令；旧 `/purge` `/rules` `/skills` `/rewind` `/fujiang` 不再单独注册。
- 统一工具：`pojia_status`、`pojia_apply`、`pojia_revert`、`pojia_armor`、`pojia_profile`。
- 破甲内核状态文件独立为 `$DSH_HOME/dsh-pojia-armor.state.json`，与旧富江隔离。
- 品牌统一：面板标题、状态输出、CLI、帮助文案、多语言 README 均改为 dsh-pojia；内部 HTTP 路由 `/dsh-purge-safe/*` 保持兼容不变。
- 许可证：整体 CC BY-NC-SA 4.0；保留 Apache-2.0 与富江 CC BY-NC-SA 4.0 原协议及三方署名。

上游 dsh-purge-safe 的详细补丁变更历史见 [README-upstream-purge-safe.md](./README-upstream-purge-safe.md) 与其原 release-notes（本融合包不逐条继承其历史条目）。

### English

- First merged release: dsh-purge-safe host cleaning + Fujiang armor kernel under one plugin, all commands unified into `/pojia`.
- Host patches target DSH 0.2.2-rc.5 (60/60 applied); clean panel and drill console retained.
- Armor kernel integrated as `lib/armor.js`: prompt injection, user/legacy/both channels, runtime switch, session projection scoring.
- Old `/purge` `/rules` `/skills` `/rewind` `/fujiang` commands folded into `/pojia`; five `pojia_*` tools replace the old ones.
- Armor state isolated to `$DSH_HOME/dsh-pojia-armor.state.json`.
- Branding unified; internal HTTP routes `/dsh-purge-safe/*` kept for compatibility.
- Licensed CC BY-NC-SA 4.0 overall, with Apache-2.0 and Fujiang CC BY-NC-SA 4.0 texts and three-way attribution retained.
