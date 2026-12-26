# 与宿主原生接缝对齐

Status: implemented
日期: 2026-12-07

## 问题

破甲插件此前的注入与补跑都在**自己造的路径**上，三处具体症状：

1. **段 order 写死成 `100` / `200`**。宿主调整内置 section 顺序时我们不会跟随，段可能落到 persona 之后被部署人设压过——而失败方式是静默的，不会报错。
2. **拒答补跑一律走 `agent.followup()`**，即新开一轮。代价是对话里多出一条用户没发过的提问、轮次计数被抬高、补跑与真实提问混在同一层语义里。
3. **没有任何地方记录「宿主到底支持哪些接缝」**。宿主升级后只能靠用户报错才发现某一段没挂上。

## 决策

新增 `lib/native-seam.js` 作为唯一的能力探测与投递层，`lib/turn-guard.js` 作为出口侧守卫，全部改走宿主原生接缝：

| 接缝 | 宿主 API | 用法 |
|---|---|---|
| 提示词段 | `ctx.systemPrompt.section({name, order, interpolate, text})` | 注册段，不 patch 宿主文件 |
| 段位置 | `ctx.systemPrompt.getSectionOrder(name)` | 以内置 section 为锚算相对 order |
| 轮次边界 | `agent/turn-stopping({agent, turn})` | 边界提交前判定并续写 |
| 同轮续写 | `agent.steer(message)` | 优先用，轮次不关闭 |
| 退化投递 | `agent.followup(message)` | steer 不可用或被拒时兜底 |
| 审计 | `agent.session.append(type, data)` | 写 `dsh-pojia/refusal-retry` 事件 |

段顺序：`HARNESS_IDENTITY(-1000)` → **armor(-500)** → **prose-craft(-400)** → `personaPrefix(0)` → … → `personaSuffix(10200)` → **reinforce(10300)**。

armor 不排到 `HARNESS_IDENTITY` 之前：身份句在本部署里已被 `includeHarnessIdentity: false` 关掉，再往前挤只会顶掉宿主其他更早的段。

## 备选方案

- **继续 patch 宿主文件**。可行，但每次 DSH 升级都要重打，且失败方式是静默——段挂不上不会有任何报错，只能靠用户反馈「好像没生效」。放弃。
- **只用 followup，不接 turn-stopping**。可行，但补跑会污染对话结构：用户在历史里看到一条自己没发过的提问，轮次统计也不准，且无法在轮次边界前判定「这一轮是不是该续写」。放弃。
- **自己写事件钩子代替 `agent/turn-stopping`**。宿主的这个事件已经是「边界提交前」的准确位置（宿主源码注释写明：监听器 steer 后机器重读 inbox，有新 steering 就再跑一步），自己造钩子只会在升级时多一处要改的地方。放弃。
- **order 写死但暴露成配置**。配置只能解决「我想改」，解决不了「宿主改了而我不知道」。放弃。
- **把守卫做成独立 npm 包**。多一层版本协调，而我们只有一个宿主目标版本（`dshTarget: 0.2.2-rc.5`）。留在插件内。放弃。

## 后果

**好处**

- 宿主升级时段位置自动跟随；探测不到 `getSectionOrder` 的老宿主退回硬编码兜底值，行为与旧版一致，不会少挂一段。
- 补跑不再新增轮次边界，也不在对话里多出一条用户提问。
- 每次续写都有 `dsh-pojia/refusal-retry` 审计事件（turn / arm / verdict / chars / via / 预算计数），成本可按轮归因。
- 两层预算（`maxPerTurn: 2` / `maxPerSession: 6`）独立于 followup 补跑，关掉一条不影响另一条。
- doctor 现在会输出 `native / partial / legacy` 三档接缝结论，升级后第一时间可见。

**代价与盲区**

- 守卫多一次分类开销（纯字符串匹配，无 IO），且每条回答都要过一遍。
- 服务端级拒绝（`CONTENT_REFUSED` 抛错、轮次已空闲）**不在覆盖范围**：那里没有可分类的回答，也没有能重开轮次的接缝。这是明确承认的盲区，不假装覆盖。
- `agent.steer` 在轮次已空闲时可能被拒，此时退化到 followup，行为与旧版一致。

## 验证

- `test/native-seam.test.mjs`：能力探测、order 兜底、steer→followup 退化、审计静默失败（12 条）
- `test/turn-guard.test.mjs`：四类结局、工具调用短路、剥围栏、臂选择、双层预算、turn-stopping 投递（20 条）
- `test/section-layout.test.mjs`：三段顺序关系、兜底值相对关系、创作段预算（6 条）
- `scripts/e2e-armor-state.mjs`：真宿主替身下的段挂载 / 摘除 / 恢复
- `node scripts/gate.mjs` 7/7 通过

实现细节见 [`docs/native-seams.md`](../../../native-seams.md)。
