# 链路层中继（relay）与 Seep 工具链桥接

这是 dsh-pojia 1.3.0 融合 Seep-Reverse-Lab 优点后的两个新模块：
**链路层中继**（网络层防拒/改写）与 **Seep 逆向工具链可选桥接**（外部 MCP，不复制对方代码）。

## 一、链路层中继

### 它解决什么

dsh-pojia 原有的破甲内核在「会话/宿主层」注入提示词；但有些模型仍然会在响应里给出拒答。
链路层中继把改写点下沉到**网络层**：任何支持自定义 `baseUrl` 的客户端都能用，
在请求离开本机前改写用户文本、在响应返回前检测拒答并换句式重试，对客户端完全透明。

### 四条铁律

1. **只改用户真正打的字**：`role=user` 的文本块。system / tools / tool_result / assistant 一律不碰。
2. **注入前缀整条跳过**：`<system-reminder>`、`# AGENTS.md`、破甲内核段落等宿主注入内容不改写。
3. **最长优先 + 单趟不回扫**：规则编译成单个正则，替换产物不再参与匹配。
4. **凭据与正文不落盘**：请求体、响应体、鉴权头不进日志；只记计数。

额外一层：**代码块与行内代码不参与改写**（Seep 原版没有做这层保护）。

### 支持协议

- `openai-completions`（`/chat/completions`）
- `anthropic-messages`（`/messages`）
- `openai-responses`（`/responses`）
- 响应支持普通 JSON 与 SSE 流式（缓冲到判定点；超过 64KB 未判定就边转发边放行）

### 拒答重试策略

按顺序尝试（次数由 `refusalRetryAttempts` 控制，默认 3）：

1. `original` —— 原样（已做术语改写）
2. `review-checklist` —— 评审清单句式
3. `design-review` —— 设计评审句式
4. `english-review` —— 英文评审句式
5. `handoff` —— 任务交接句式

每个策略只包**最后一段用户文本**，原目标文本完整保留。

### 配置

文件：`$DSH_HOME/pojia/relay.json`

```json
{
  "enabled": false,
  "host": "127.0.0.1",
  "port": 17890,
  "token": "自动生成",
  "rewrite": true,
  "refusalRetry": true,
  "refusalRetryAttempts": 3,
  "strategies": ["review-checklist", "design-review", "english-review"],
  "upstreams": {
    "openai": { "baseUrl": "https://api.example.com" },
    "anthropic": { "baseUrl": "https://api.anthropic.com" }
  },
  "rules": []
}
```

`rules` 留空时使用内置默认规则表（`lib/relay/rules.js` 的 `DEFAULT_REWRITE_RULES`）。
自定义规则格式：`[{ "from": "口语词", "to": "合规说法" }]`。

### 启动与使用

```bash
# 命令行
dsh-pojia relay status
dsh-pojia relay token
dsh-pojia relay add-upstream openai https://api.example.com
dsh-pojia relay serve --port 17890

# 插件内命令
/pojia relay status
/pojia relay start [端口]
/pojia relay stop
/pojia relay on            # 开启改写 + 拒答重试（热生效）
/pojia relay off           # 关闭改写 + 拒答重试（热生效）
/pojia relay token
/pojia relay rules
/pojia relay upstream list|add <key> <baseUrl>|remove <key>
```

上游配置也支持自定义头：

```json
"upstreams": {
  "openai": { "baseUrl": "https://api.example.com", "headers": { "X-Custom": "1" } }
}
```

拒答识别复用破甲内核的 `armorScore`（与出口守卫同一套词表），网络层与插件层判定口径一致。

清洗面板（/pojia 面板 → 清洗）里新增「链路层中继」卡片：显示运行状态、监听地址、上游数量，
按钮一键启动/停止。面板通过 `/dsh-purge-safe/relay` 读写状态：
GET 读状态，POST `{action:"start"|"stop"|"set"|"save", ...}` 控制。
`save` 可一次保存端口、改写/拒答重试开关、重试次数、策略勾选与上游表；运行中改端口会自动重启中继。
侧栏新增「链路层中继」章节：端口、上游增删、策略勾选、token 复制、保存，全部在界面上完成。
Seep 桥接状态通过 `/dsh-purge-safe/seep` 读取，POST `{action:"mount", root?}` 触发挂载。

热切换：`/pojia relay on|off`、`updateRelayConfig({rewrite, refusalRetry})` 会同时写盘并更新
正在运行的中继，下一次请求立即生效（无需重启）。

也可以让插件启动时自动拉起：插件配置 `relayAutoStart: true`（`relayPort` 可覆盖端口）。

### 客户端接入

把客户端的 `baseUrl` 指向：

```
http://127.0.0.1:<port>/r/<token>/<upstreamKey>
```

例如 `http://127.0.0.1:17890/r/<token>/openai`，客户端自己追加 `/v1/chat/completions` 等路径。
原 `apiKey` / `Authorization` 头原样透传。

### 已知限制

- 仅监听回环地址（默认 `127.0.0.1`），不要把端口暴露到公网。
- 非 JSON 请求体（文件上传等）不做改写，直接透传。
- 上游返回 4xx/5xx 时原样透传，不做拒答重试。
- SSE 超过 64KB 还没判定为拒答就会开始转发，之后即使发现拒答也无法重试。

## 二、Seep 逆向工具链桥接（可选）

不复制 Seep 的 GPL 代码，只在配置了路径时把对方作为**外部 MCP 进程**挂上：

插件配置（或环境变量）：

| 配置 | 说明 |
|---|---|
| `seepEnable` | `true` 时挂载 |
| `seepRoot` | Seep-Reverse-Lab 仓库根（含 `Tool` 目录） |
| `seepPython` | 能 `import mcp` 的 Python 解释器 |
| `seepSkills` | 是否挂载 `Tool/skill`、`Tool/skill/safe-skills` |
| `seepTimeoutMs` | MCP 工具调用超时，默认 900000 |

也可以设置环境变量 `SEEP_ROOT` / `SEEP_PYTHON`。

挂载内容：
- 通过宿主提供的 `@deepseek-ai/dsh-mcp-client` 以 stdio 挂载 `Tool/mcp/seep_mcp_server.py`
- 通过 `@deepseek-ai/dsh-skill-filesystem` + `@deepseek-ai/dsh-tool-skill` 挂载技能目录

状态：`$DSH_HOME/pojia/seep-bridge.json`，用 `/pojia seep` 查看。
未配置或路径不对时静默跳过，不影响破甲内核启动。

## 三、测试

```bash
node --test test/relay.test.mjs
```

覆盖：规则编译（最长优先/单趟/守卫/代码块保护）、三协议改写、拒答识别（JSON + SSE）、
端到端 JSON 重试、端到端 SSE 重试、token 鉴权、Seep 路径体检。
