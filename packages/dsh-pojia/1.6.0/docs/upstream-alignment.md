# 上游对齐状态（dsh-purge-safe）

dsh-pojia 的宿主清洗层继承自上游 [`CallMeGuLab/dsh-purge-safe`](https://github.com/CallMeGuLab/dsh-purge-safe)。上游迭代很快（一个月内 2.0.2 → 2.0.5 三次），没有机械检查就会悄悄落后。

**当前基线：上游 `669d6b7`（v2.0.5）**

## 怎么查

```bash
# 先拉上游
git -C <上游目录> fetch origin --tags

# 逐文件对比（有"需要同步"时退出码 1，可进 CI）
node scripts/align-upstream.mjs
node scripts/align-upstream.mjs --upstream /path/to/dsh-purge-safe --ref origin/main
```

脚本按 sha256 把 `lib/` 的每个文件分五类：

| 状态 | 含义 | 处理 |
|---|---|---|
| `INHERITED-SAME` | 两边一致 | 无 |
| `SYNCED` | 我们已同步到上游最新 | 无 |
| `INHERITED-UPSTREAM-CHANGED` | 我们原样继承、上游已更新 | **整文件同步**（字节复制，别用 PowerShell 管道，会转码） |
| `DIVERGED` | 同名但内容不同 | 人工判断：是我们的增量还是该合并上游改动 |
| `KNOWN-DIVERGENT` | 有意与上游不同（白名单，理由写在脚本里） | 无 |
| `POJIA-ONLY` | 上游没有，自研 | 无 |

## 当前状态（2026-12-02，基线 v2.0.5）

| 类别 | 数量 |
|---|---:|
| INHERITED-SAME | 63 |
| SYNCED | 14 |
| DIVERGED（我们的增量） | 4 |
| KNOWN-DIVERGENT | 6 |
| POJIA-ONLY（自研） | 15 |

**四个 DIVERGED 都是设计上的增量，不是落后：**

| 文件 | 我们的增量 |
|---|---|
| `continue-retry.js` | drift 判据（交付不完整补跑）+ commitment 纠偏（承诺违约）+ 上游的 filterContinue |
| `index.js` | 插件入口定制：armor / doctor / validate / 命令面 / 面板 |
| `glass-skin.css` | 皮肤定制 |
| `redteam/client.js` | 控制台定制 |

**六个 KNOWN-DIVERGENT（有意分歧，不计待办）：**

| 文件 | 分歧理由 |
|---|---|
| `core.js` | 只改一行：`findAiBaseDesktop` 传 `discover: true`。CLI 进程里 `execPath` 是 node、`resourcesPath` 空，上游的探测规则全落空——用户把 DSH 装在非标准目录（如 `F:\app\dev\...`）时永远报「插件根缺失」，必须手设 `DSH_BASE`；扫运行中的客户端才能命中 |
| `preset-default.js` | 我们是上游的**超集**：保留 `holdOwnedPresetAlive` / `scheduleOwnedSelectedDefaultSweep`（热重载时不误清用户选的 selectedDefault），上游 2.0.5 删掉了这两个函数，直接改成停用时立即清 |
| `continue-retry.js` | 见上表 |
| `index.js` | 见上表 |
| `glass-skin.css` | 见上表 |
| `redteam/client.js` | 见上表 |

## 2.0.2 → 2.0.5 同步记录（2026-12-02）

上游这一轮的核心是三件事：**续写重试**、**上下文组装去重**、**提示词增强按钮**。

**已同步（14 个文件）：**

| 文件 | 变化 |
|---|---|
| `anchor.js` | 5.7KB → 23.1KB，尾部锚点重写。带四条回归约束：不写自评 / 不列禁词表 / 正向描述工作区 / 保持同一语域 |
| `identity.js` | 38.2KB → 45KB，新增 `removeDuplicateInjectSections`（通用重复注入段移除）、`prepareInjectText`（插值转义 + ChatML 归一）、cwd 占位符填充 |
| `core.js` | 148 个导出与上游完全一致，纯内部实现更新 |
| `subagent-control.js` | 12KB → 4.7KB，上游精简 |
| `net-scope.js` | 28.2KB → 24.3KB，上游精简 |
| `asset-table.js` / `capability-protocol.js` / `product-shell.css` | 常规更新 |
| `redteam/` 六件套 | bootstrap-runtime / index / schema / store-core / tools / ui |
| **新增** `pe-enhance.js` + `pe-rules.mjs` | 提示词增强按钮（六维骨架 + `validateRewrite` 守门） |
| **新增** `send-json.js` / `text-utils.js` | 小工具 |

**移植的能力（写进我们的 `continue-retry.js`）：**

- `commitmentRetry`：会话里说过「N 可以」却拒了 → 用模型自己的判断纠偏，优先于普通拒答补跑
- `filterContinue`：`content_filter` 截断时换表述续写，不原样重发
- 补跑延迟 280ms → **1200ms**（上游实测：280ms 会与用户紧接着的 submit 抢跑）

**没跟的两处，理由：**

- `preset-default.js`：我们的是超集（见上）
- 上游删掉的 `holdOwnedPresetAlive`：上游换了机制，我们的延迟清理解决了上游没覆盖的热重载场景

## 升级流程

1. `git -C <上游> fetch origin --tags`
2. `node scripts/align-upstream.mjs` —— 看有没有 `INHERITED-UPSTREAM-CHANGED`
3. 对每个要同步的文件：`git -C <上游> worktree add <tmp> origin/main`，然后 **`Copy-Item` 字节复制**（不要 `git show | Out-File`，PowerShell 管道会把 UTF-8 中文转坏）
4. 对每个 `DIVERGED` 文件：先比导出列表，再看上游改了什么，手工合并
5. `node scripts/gate.mjs` —— 5/5 才算完
6. 更新本文档的状态表与同步记录

## 已知坑

- **不要用 PowerShell 管道写上游文件**：`git show ... | Out-File -Encoding utf8` 会把中文注释转成乱码、并加 BOM，`node --check` 直接语法失败。用 `git worktree` + `Copy-Item`。
- **导出契约先核对**：上游删导出是常事（`preset-default.js` 就删过两个），盲抄会让 `index.js` 的 import 直接炸。
- **`git diff --stat` 会骗人**：大文件被清空/替换时，删除行数远超实际改动量，别拿行数判断改动规模。
