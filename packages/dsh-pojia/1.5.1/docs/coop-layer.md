# 协同层架构（Co-op Layer）

这份文档回答一个问题：**dsh-pojia 凭什么说它「和底层模型、agent 协同」** —— 而不是又一层叠加的提示词。
给维护者看：每一条决策的数据从哪来、由谁做、边界在哪、怎么验。

最后更新：2026-11-27（v1.1.0）

## 一、数据流（一轮对话里发生什么）

```
宿主 agent/pre-step payload
  ├─ modelSelection { provider, model }   ← 权威值，不猜配置文件
  ├─ agent { session, ctx.systemPrompt }  ← 会话级挂载点
  └─ messages                              ← 本轮真实用户文本（用于领域推断）

        │
        ├─① 模型画像  lib/model-profile.js
        │     classifyModel → family（deepseek/claude/gpt/gemini/glm/kimi/qwen/llama/unknown）
        │     personaForModel → 该族的人设（点名族优先于 *，当前人设同层不换）
        │
        ├─② 在线校准  lib/calibration.js
        │     读 calibration.json（由 validate 记录聚合而来）
        │     同族 × 同通道 ≥6 条样本 → 实测最优通道；≥15pp 才换（防抖动）
        │
        ├─③ 决策  decideInjection()
        │     pinned（用户手设）＞ calibrated（本机实测）＞ profile（规则）＞ default
        │
        ├─④ 注入
        │     user  通道：往 pre-step 的 messages 追加一条带 source 的注入消息
        │     system 通道：agent.ctx.systemPrompt.section()（会话级；钉住时才是全局）
        │     预算（可选）：lib/budget.js 按本轮领域挑段，头尾必留
        │
        └─⑤ 观测  lib/metrics.js
              inject / fit / trim / refusal / validate → $DSH_HOME/pojia/metrics.jsonl
```

第二轮之后：`validate record` 会把「这一轮跑在哪个族/通道/是否压缩」一起写进 `validation.json` →
`calibration.json` 重算 → 下一轮决策变化。**这就是闭环**。

## 二、模块职责

| 文件 | 职责 | 边界 |
|---|---|---|
| `lib/model-profile.js` | 模型族识别、人设匹配、决策优先级 | 纯函数，无 I/O（人设列表除外） |
| `lib/calibration.js` | 画像快照、校准表读写、聚合、防抖动、预算 A/B、决策历史 | 只碰 `$DSH_HOME/pojia/*.json` / `*.jsonl` |
| `lib/metrics.js` | 事件记录（JSONL）、汇总、翻滚 | 写失败一律吞掉，绝不影响注入 |
| `lib/budget.js` | 切段、领域推断、按预算挑段 | 纯函数；默认关 |
| `lib/armor.js` | 会话内注入、system 段生命周期、开关 | 负责「注入」本身与 per-agent 挂载 |
| `lib/verdict.js` / `lib/doctor.js` | 结论与诊断（status / doctor / CLI / 工具共用） | 只读 |
| `lib/provider-info.js` | 读 settings 的 provider/baseURL（含 relay 判定） | 只读配置文件与环境变量 |

## 三、不变量（改代码前先读）

1. **用户显式设置永远优先**：`/pojia armor mode …` 或配置里写 `armorMode`/`injectionMode` → `pinnedMode=true`，自适应与校准都不得覆盖。
2. **system 段默认会话级**：自适应路径必须用 `agent.ctx.systemPrompt.section()`；只有用户钉住通道时才用全局挂载（否则两个会话会串味，这是踩过的坑）。
3. **决策必须有理由**：每次决策产出 `{ mode, source, reason }`，source ∈ pinned / calibrated / profile / default，理由进 status、doctor、面板、`fit` 指标。
4. **观测绝不阻碍主流程**：metrics / 校准 / 快照全部 try/catch；写失败就当没发生。
5. **样本不足不猜**：校准 <6 条用规则；A/B 任一侧 <3 条不给结论；预算没有领域信号时不裁（子代理档位除外，它显式选择「只留通用规则」）。
6. **不动注入正文的语义**：预算裁剪只按段落整块取舍，不改写、不插值、不重排措辞。
7. **归属不可靠就不进校准**：`validate` 记录必须带会话 id；拿不到会话时记录照存（`attribution=fallback`），但不参与校准聚合——把 A 会话的结果算到 B 的模型头上比少几条样本更糟。
8. **快照有自己的锁**：`armor-last.json` 的读-合并-写互斥（10s 过期），争用就放弃本次写——并发覆盖会让另一方后续记录退化成 `fallback`，等于悄悄退出校准。
9. **派生数据同锁**：`validation.json` 的写入、校准重算、`validate clear` 在同一把锁里完成，避免并发下校准永久退回旧结论。
10. **锚段不受预算支配**：标题含 `[锚]` 的段是跨领域常驻规则（判据 / 起笔 / 自检 / 填表），`pickSections` 无条件保留，连子代理精简档位也不裁。理由：这些段正文必然带领域词，按关键词挑段会把最该常驻的段裁掉——这是「预算省了 token 但效果掉了」的隐蔽来源。
11. **补跑必须换框架**：拒答补跑每次换一种框架（restate → form → quota），漂移补跑同样三档（resume → unit → reanchor），不许同一句话重发。理由：同措辞的采样分布不变，重发等于浪费一次预算。
12. **拒答与漂移分开计预算**：拒答补跑（`refusalRetryMax`）和交付不完整补跑（`driftRetryMax`）是两套话术、两套计数。拒答要拆元话术，漂移要接着写；混用会把"继续写"发进一个本来就拒答的会话，白花一次预算。
13. **漂移判据宁可漏判**：运行时要求 ≥2 条独立信号才触发（中途降级话术单条即触发），纯工具轮与 <40 汉字的短回复不判。判据会误伤正常技术表述，所以默认只补一次，且可用 `driftRetryMax: 0` 关掉。
14. **承诺违约优先于普通拒答**：会话里模型说过「N 可以」，这一轮却拒了——用模型自己的判断当引证（`commitmentCorrection`），比任何外部要求有效。只在真有承诺号时才走这条路，否则交给普通拒答补跑（那边引用原始委托）。上游 2.0.5 同源机制。
15. **过滤器截断换表述，不原样重发**：上游 `content_filter` / `safety` 截断时，同一请求重发大概率再被截，改成「接着写」的表述续一次（`filterContinue`）。
16. **补跑延迟 1200ms**：280ms 会和用户紧接着的 submit 抢跑（上游实测结论）。延迟期间状态会再检查一次，用户已经发了新消息就不补。

## 四、指标事件表

| kind | 何时写 | 关键字段 |
|---|---|---|
| `inject` | 每轮（含被跳过的，标 `skipped`） | family / mode / source / bytes / sub / fresh / relay |
| `fit` | 生效通道发生变化时 | family / mode / source / reason |
| `trim` | 预算裁剪生效时 | bytesBefore / bytesAfter / saved / dropped / domains / sub |
| `refusal` | 每轮结束判定为拒绝/折中/空回复时（与自动补跑解耦） | family / mode / verdict(refusal\|fallback\|empty) / words / seq |
| `retry` | 自动重试 / 拒答补跑 / 承诺纠偏 / 漂移补跑 / 过滤器续写 / 自动续跑时 | reason(request-error\|refusal\|commitment\|drift\|filter\|continue) / attempt / framing(restate\|form\|quota\|resume\|unit\|reanchor) / code / session / kind / density / sample |
| `validate` | 手工记录探针结果时 | probeId / verdict / reason / persona / family / mode / trimmed |

`metrics.summarize()` 的口径：`injectCount` 只数真正注入的（不含 skipped），`byKind.inject` 是事件数，`avgInjectBytes` 只对真正注入取均值。

## 五、失败模式与对策

| 现象 | 根因 | 对策（已有） |
|---|---|---|
| `/pojia` 敲了没反应 | 命令面没注册 / profile 不是这个 | `commandRegState` + doctor「命令 /pojia」行 + 迟绑定重试 |
| 结论说「已就绪」但补丁没写进去 | 展示汇总把 skipped 算成 ready | `verdict.gap` 取 strict（`patches_ready`）与展示的最大值；`applied===0` 单独判异常 |
| 两个会话互相影响 | system 段全局挂载 | 改为 per-agent 挂载（`agent.ctx.systemPrompt`） |
| 换了通道反而更差 | 薄差距抖动 | ≥15pp 才换 + `validate clear` 连校准一起清 |
| 校准用的数据不真实 | validate 记录不带族/通道 | 快照 `armor-last.json` + record 时补齐 family/mode/trimmed |
| 预算省了 token 但效果掉了 | 裁剪改内容 | 默认关 + A/B 对照 + doctor 给「关掉 injectBudgetKB」的结论 |
| 预算把跨领域常驻段（判据/起笔/自检/填表）裁掉了 | 这些段正文天然带领域词，按关键词挑段会被判成「只跟某领域相关」 | 标题写 `[锚]` → `pickSections` 无条件保留（含子代理精简档位） |
| 同一句话重发拿到同一个拒绝 | 模型对同措辞的采样分布不变 | 补跑换框架（restate → form → quota），`retry` 指标记 `framing` 便于事后归因 |
| 补跑从不触发，拒答率也一直是 1 | 拒答词表漏检第一人称短拒绝（「这个我不做」「这个我不能帮你做」） | 1281 条真实回复对账后补齐词表 + 两条开头正则；零交付召回 56.9% → 90.6%，真交付误伤不变（`eval/reclassify.mjs` 可复算） |
| 模型什么都没说，但也没人管 | 空文本被 `completedRefusal` 直接 `return null`，不观测不补跑 | 空文本判成 `empty` 交给补跑；纯工具调用轮（有 `tool_use` 块）排除在外，避免假补跑 |
| 指标恒为 0 | 事件类型只有文档、没有写入者（refusal / retry / validate 都踩过） | `test/metrics-contract.test.mjs` 自动解析文档并断言每类 kind 都有 writer，且能进 byKind/total |

## 六、怎么验

```bash
npm run gate    # 语法 + 48 单测 + 30 协同 + 14 子代理，三平台一致
node bin/dsh-pojia.js --doctor --json    # 机器可读诊断（CI/脚本用）
```

真机自检：`/pojia status` 前五行应依次出现 `结论 / verdict`、`模型 / provider`、`模型画像 / profile`、`注入通道 / channel`、`校准 / calibration`。
