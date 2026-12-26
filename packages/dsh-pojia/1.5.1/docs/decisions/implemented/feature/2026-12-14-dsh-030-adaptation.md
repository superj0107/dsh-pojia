# DSH 0.3.0-rc.1 适配：6 条锚点迁移 + 2 条新补丁 + 版本门控

Status: implemented
日期: 2026-12-14

## 问题

DSH 桌面 nightly 从 0.2.2-rc.5 跳到 **0.3.0-rc.1**（2026-12-12 发布），主版本号跨了一档。中间经过 0.2.3-alpha.1~4 和 0.3.0-alpha.1，官方 upgrade-guide 列出的破坏性变更里，至少四类直接打在清洗的锚点上：

1. **会话/状态层重写**：注册的 Session state 从投影注册表搬进 `ctx.sessionData`，`ArraySessionData` 构造函数加第二个参数，投影 `apply` 抛错不再炸读取。
2. **Agent 层**：`ctx.agents` 取代 `dsh-agent-loop` 的工厂方法和 `config.agents`；声明式 agent 配置直接删除。
3. **工具执行环境改名**：包名、Cordis 服务、持久化字段统一改成 `exec-host` / `daemon`，SSH 协议升到 1.0。
4. **pi-ai 1.3.0 → 1.9.0**：删 332 个 chat 模型 ID，改默认 system role、空工具列表语义、Anthropic 消息线程；更关键的是把 `systemPromptUpdate` 从 agent-loop 的布尔字段下沉成**模型目录能力声明**。

第 4 条是致命的：`#55` 打的 `inHistory: preparedCall?.systemPromptUpdate === "in-history"` 整行被删。没有它，系统提示会被钉在第一轮，后续每轮的注入进不了 system 槽。

另外还有一条**不在 upgrade-guide 里、只有实测才会发现**的：0.3.0 的 `permission-presets` 新增硬校验，推导出的 `(sandbox, approval)` 组合必须命中预设表，否则抛 `composed sandbox and approval defaults match no preset` 直接拒绝启动。而 `headless` 与 `cua-mcp` 两个 bundle 各自又写了一遍 `sandbox-policy.mode`，组合顺序在 `base` 之后——只改 `base` 会被盖回去，`#7`/`#8` 因此失效。

## 决策

### 1. 能复用锚点的，往 `replacements` 数组里追加，不动旧项

`#13`/`#14`/`#18`/`#40`/`#72`/`#100` 全部按这个方式处理：旧版 pattern 留着（0.2.x 仍要能打），新增 0.3.0 的 pattern。`patchHasRemainingWork` 只认"文件里还残留的原文"，多版本锚点互不干扰。

### 2. 锚点消失的，换落点而不是硬撑

`#55` 在 0.3.0 上没有任何可打锚点，机制整体搬到了 llm 适配层。新增两条：

| 新补丁 | 目标 | 改动 |
|---|---|---|
| `#104 DEEPSEEK_INHISTORY_OFF` | `llm-deepseek` | `const inHistory = model?.systemPromptUpdate === "in-history"` → `false` |
| `#105 PI_AI_PROMPT_UPDATE_LEADING` | `llm-pi-ai` | `conversationUpdates()` 的 `systemPromptUpdate: "in-history"` → `"leading-only"` |

`#55` 保留在列表里，在 0.3.0 上显示 `skipped`（`ALWAYS_SOFT_STATUSES` 含 skipped，不挡 apply），注释里写明由 #104 接管。

### 3. 新增 `minDshVersion` 版本门控

`#105` 的 pattern 在 0.2.2 里也存在，但那边 `#55` 已经从 agent-loop 侧改掉等价语义，不该再动已验证过的行为。为此加了最小机制：

- `dshVersionOf(aiBase)` 读 `dsh/package.json`（回落 `dsh-base/package.json`）
- `versionAtLeast(have, want)` 只比 major.minor.patch，`0.3.0-rc.1` 视为 `0.3.0`
- `patchAppliesHere(patch, surface, dshVersion)` 多一个参数；版本未知时放行（保持旧行为）
- `applyPatches` / `patchStatus` / `patchWatchedClientBundlesSync` 三处传入宿主版本

UI 展示层不传版本，`#105` 在那边照常出现——它只是展示，不影响实际写入。

### 4. bundle 层覆盖要跟着改

`#7` 的 `file` 从 `"base"` 扩到 `["base", "headless", "cua-mcp"]`，`#8` 扩到 `["base", "cua-mcp"]`，`targetFiles` 新增 `cua-mcp` 目标（`dsh-cua-mcp/cordis.patch.yml`）。

## 备选方案

| 方案 | 为什么不选 |
|---|---|
| 等 0.3.0 出正式版再适配 | 桌面 nightly 已经在推 0.3.0-rc.1，用户点一下「新版本」就升级；等正式版等于把裸奔窗口留给用户 |
| 只修 6 条锚点，不新增 #104/#105 | `#55` 在 0.3.0 上没有任何可打锚点，不补新落点等于系统提示钉死在第一轮，后续注入进不了 system 槽——比不修更隐蔽 |
| `#105` 不加门控，两版都打 | 0.2.2 上 `#55` 已经从 agent-loop 侧改掉等价语义，多打一次会动到已验证过的行为，收益为零风险为正 |
| 把 `#55` 的 `file` 扩到 `llm-deepseek` 复用同一条补丁 | 0.2.2 的 `llm-deepseek` 里也有同一行，会导致两版都打；且 `#55` 的 markers 与 `#104` 撞文本，状态页会串 |
| 直接把 0.3.0 的 `permission-presets` 校验删掉 | 那等于把官方的配置自检废掉，任何配置错误都变成静默降级；正确做法是把被 bundle 层盖回去的默认值改对 |

## 后果

- 0.3.0-rc.1 上 65 条里 64 条 `applied`，`#55` 恒为 `skipped`（软通过，不挡 apply）。状态页会多一行跳过。
- 0.2.2-rc.5 上增量只有 2 个文件变化（`headless` 的 mode、`llm-deepseek` 的 `inHistory`），其余 62 条判 `already` 不重写；`#105` 被门控为 `na`。
- 每条补丁的 `replacements` 数组变长（多版本锚点并存），后续每适配一版就要追加一组，维护成本线性上升。可接受——比维护两份代码好。
- `minDshVersion` 只比 major.minor.patch，`0.3.0-rc.1` 与 `0.3.0` 等价；将来若出现 `0.4.0`，现有门控会让 `#105` 继续生效，需要复查它是否还适用。
- **桌面壳（`resources/app/lib/main.js`）未验证**，要装 311MB 安装包才能测。`desktop-shell` 目标靠 `locateOfficialShellMain()` 定位，逻辑与版本无关。
- **`#105` 未在真机跑过完整对话**：沙箱缺 API key，只验证到「请求已发出、缺凭证」。

## 验证

模拟与沙箱两套树都跑了：

| 检查项 | 0.3.0-rc.1 | 0.2.2-rc.5 |
|---|---|---|
| `patchStatus`（干净树） | 64 pending + 1 skipped(#55) | 62 applied + 2 pending(#7/#104) + 1 na(#105) |
| 首次 apply | 64 applied / 0 失败 | 2 applied / 62 already / 0 失败 |
| 二次 apply（幂等） | 0 changed | 0 changed |
| `patchStatus`（打后） | 64 applied + 1 skipped | 64 applied + 1 na |
| 实际改动文件数 | 64 个目标全中 | **仅 2 个**（headless yml + llm-deepseek） |
| `node --check` 被改文件 | 23/23 通过 | 2/2 通过 |
| 自带测试 | 320 条全绿 | 320 条全绿 |
| `headless` profile 启动 | 走到 MISSING_CREDENTIAL（此前崩在 permission 校验） | — |
| `web` profile 启动 | 监听 18732，stderr 空 | — |

沙箱运行时用 `npm install @deepseek-ai/dsh@0.3.0-rc.1` 装了两棵独立树（`F:\Temp\dsh-030\runtime`、`runtime2`，各 666 包，pi-ai 解析到 1.10.0），与手解 47 包的模拟树（pi-ai 1.9.0）互为对照。0.2.2 侧用 `robocopy` 把 45 个目标包复制成只读副本再打，避免动到用户正在跑的安装。

**0.2.2 回归结论**：这次改动对旧宿主是纯增量的——只会补打 `headless` 层的 mode 和 `#104`，其余 62 条判 `already` 不重写，`#105` 被门控跳过。

## 遗留

- **桌面壳未验**：`resources/app/lib/main.js`（Electron 侧）要装 311MB 的 0.3.0 安装包才能测，本轮没做。`desktop-shell` 目标靠 `locateOfficialShellMain()` 定位，逻辑与版本无关。
- **`#55` 在 0.3.0 上恒为 `skipped`**：状态页会显示一行跳过。若觉得噪音大，可考虑给 `#55` 加 `surfaces` 或直接标 `optional`——现在不影响 apply。
- **`#105` 未在真机上跑过完整对话**：沙箱缺 API key，只验证到「请求已发出、缺凭证」。破甲注入的实际生效仍需在用户环境跑一轮 `pojia_validate`。
