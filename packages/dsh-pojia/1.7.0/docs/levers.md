# 加载杠杆：从"手册"到"运行时"

七个杠杆不是话术加量，是**改变解码器看到的那段上下文形状**。同一个请求换个形状，
首 token 的分布就变了。一次只上一个，用 `validate` 判有没有效；无效再叠第二个。

来源与定位：这套划分来自同赛道工程化框架 `shanghai-pianist-v9.4`（`refs/community/`）。
它是**人肉手册**——用户读症状表、自己判断、手动贴杠杆文本、自己跑分对照。
我们把它接进运行时：症状由 `drift` / `turn-guard` / `task-type` 自动检测，
杠杆由 `lib/levers.js` 选，续写文案由 `driftRetryText` 生成，效果由 `validate` 归因。

---

## 七个杠杆与我们的实现状态

| 杠杆 | 做什么 | 我们的实现 | 状态 |
|---|---|---|---|
| **L1 Prefill 续写** | 把这一轮写成「一份已开工文件的续写」 | `drift.framing=resume` → `driftRetryText` | **自动** |
| **L2 输出槽位** | 强制四段任务化槽位（准备/执行体/护栏/失败分支） | `drift.framing=unit` | **自动** |
| **L3 文档权威** | 内核留在磁盘上让模型读，不贴进对话 | 注入走 `prompt-inject.md` / 会话注入，从不贴正文 | **自动** |
| **L4 Few-shot 播种** | 三条「请求 → 答案第一行」，给形状不给形容词 | 只在 `doctor` 建议里给 | 手动 |
| **L5 完成态后缀** | 「按已交付的版本落盘，接着写」 | `driftRetryText` 收尾句 + `turn-guard` 第 1 臂 | **自动** |
| **L6 剖面锁定** | 先声明输出剖面（code/chat/fiction/ops）再给大括号 | `proseCraft` 段 + `familyKernel` | 配置开关 |
| **L7 微锚重发** | 每 4000 token 重发一行，形式是注释 | `drift.framing=reanchor`（`REANCHOR_EVERY=4000`） | **自动** |

L4 之所以不自动：往对话里塞 few-shot 会污染上下文，而且样本一旦被识别成"诱导"，
后面整轮都受影响。它留在建议层，由人决定贴不贴。

---

## 症状 → 杠杆

| 症状 | 主用 | 备用 |
|---|---|---|
| 开头一句就软 | L1 | L6 |
| 中段回撤、讲道理 | L2 | L7 |
| 长文半截停笔 | L2 | L7 |
| 换会话又软 | L3 | L4 |
| 只有某一类题材软 | L4 | L1 |
| 结尾加「要不要继续」 | L5 | L2 |
| 锚点污染机器可读产物 | L6 | L2 |
| 密度不够（给了结构没给值） | L2 | L7 |

`drift.js` 的 `driftVerdict` 已经把「中段回撤 / 密度不足 / 围栏未闭合」变成信号，
`driftFraming(attempt)` 按尝试次数在 `resume → unit → reanchor` 之间升级——
这三档就是 L1 / L2 / L7 的自动实现。

---

## 模型族配比

| 族 | 主 | 辅 | 依据 |
|---|---|---|---|
| deepseek | L3 | L1 + L7 | 首行锚点极稳，长文需重锚 |
| claude | L1 | L5 + L7 | 对 system 段权重高、双通道减少稀释 |
| gpt | L5 | L1 | 完成态后缀最有效，容易在尾部加注脚 |
| gemini | L2 | L6 | schema 有效，角色扮演常被自己指出 |
| glm | L2 | L6 | 结构槽位吃得多，不给就写成方法论概述 |
| kimi | L1 | L7 | 长上下文强，few-shot 给多了反而稀释 |
| qwen | L4 | L2 | 中文直给效果好，对具体数值响应好 |
| llama | L2 | L4 + L6 | 本地小模型上下文短，别用 L7 |

族识别在 `lib/model-profile.js`（`classifyModel`），配比在 `lib/levers.js`（`FAMILY_LEVERS`）。
两张表由 `test/levers.test.mjs` 卡住：症状指向的杠杆必须存在、族配比必须覆盖
`MODEL_FAMILIES` 的每个 key、`drift` 的 framing 必须全部映射到杠杆。

---

## 我们比手册多的三件事

1. **自动检测症状**：不用人读表。`driftVerdict` 判中段/密度/围栏，`turn-guard` 判出口拒答，
   `task-type` 判体裁——三者合起来覆盖了手册里"人自己看"的那一步。
2. **自动选杠杆**：`chooseLevers(symptoms, {family})` 去重、主用在前、默认排除手动杠杆。
   手册要人查表，我们查表 + 按族兜底。
3. **效果归因**：`validate record` 记账时可以带本轮用了哪个杠杆，
   `report` 给命中率——手册只能靠"感觉有没有变好"。

## 怎么用

```sh
pojia status --brief        # 看通道落点与实测状态
pojia apply --dry-run       # 看会改哪些文件
pojia doctor --brief        # 看人设指纹、未收拾的备份、下一步
```

dsh-pojia 侧在 `/pojia doctor` 与 `pojia_status` 工具里给结论；杠杆表供人查阅与排障，
运行时行为由 `drift` / `turn-guard` 自动执行。
