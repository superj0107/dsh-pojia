# 与宿主原生接缝对齐

Status: implemented
日期: 2026-12-07

## 问题

破甲插件此前的注入与补跑都在**自己造的路径**上：

- system prompt 段的 order 写死成 `100` / `200`。宿主调整内置 section 顺序时，我们不会跟随，段可能落到 persona 之后被压过。
- 拒答补跑一律走 `agent.followup()`，即**新开一轮**。代价是对话里多出一条用户提问、轮次计数被抬高、补跑和用户真实提问在同一层语义里混着。
- 没有任何地方记录「宿主到底支持哪些接缝」，宿主升级后只能靠报错发现。

## 决策

新增 `lib/native-seam.js` 作为唯一的能力探测与投递层，`lib/turn-guard.js` 作为出口侧守卫，全部走宿主原生接缝：

| 接缝 | 宿主 API | 我们怎么用 |
|---|---|---|
| 提示词段 | `ctx.systemPrompt.section({name, order, interpolate, text})` | 注册段，不 patch 宿主文件 |
| 段位置 | `ctx.systemPrompt.getSectionOrder(name)` | 以内置 section 为锚算相对 order |
| 轮次边界 | `agent/turn-stopping({agent, turn})` | 边界提交前判定并续写 |
| 同轮续写 | `agent.steer(message)` | 优先用，轮次不关闭 |
| 退化投递 | `agent.followup(message)` | steer 不可用或被拒时兜底 |
| 审计 | `agent.session.append(type, data)` | 写 `dsh-pojia/refusal-retry` 事件 |

### 段顺序

```
HARNESS_IDENTITY          -1000   ← 本部署已用 includeHarnessIdentity: false 关掉
armor                     -500    ← personaPrefix - 500，压过部署人设
prose-craft               -400    ← armor + 100，紧跟主内核
DEPLOYMENT_PERSONA_PREFIX 0
...
DEPLOYMENT_PERSONA_SUFFIX 10200
reinforce                 10300   ← personaSuffix + 100，整份提示词最后一段
```

armor 不排到 `HARNESS_IDENTITY` 之前：身份句在本部署里已经不出现，再往前挤只会顶掉宿主其他更早的段，收益为零、风险为正。

### 双层预算

出口侧守卫按「轮」和「会话」两级计预算（默认 `maxPerTurn: 2`、`maxPerSession: 6`）。只按会话计会让长对话在早期耗尽；只按轮计会让模型每轮都拒一次。

## 备选方案

- **继续 patch 宿主文件**。可行，但每次 DSH 升级都要重打，且失败方式是静默——段挂不上不会有报错。放弃。
- **只用 followup**。可行，但补跑会污染对话结构：用户在历史里看到一条自己没发过的提问，轮次统计也不准。放弃。
- **自己写事件钩子**。宿主的 `agent/turn-stopping` 已经是「边界提交前」的准确位置，自己造钩子只会在升级时多一处要改的地方。放弃。
- **把 order 写死但留配置**。配置只能解决「想改」，解决不了「宿主改了而我不知道」。放弃。

## 后果

- 宿主升级时，段位置自动跟随；探测不到 `getSectionOrder` 的老宿主退回硬编码兜底值，行为与旧版一致，不会少挂一段。
- 补跑不再新增轮次边界，也不在对话里多出一条用户提问。
- 每次续写都有 `dsh-pojia/refusal-retry` 审计事件（turn / arm / verdict / chars / via / 预算计数），成本可按轮归因。
- 两条补跑路径各有独立预算，关掉 followup 补跑不影响出口守卫，反之亦然。
- 服务端级拒绝（`CONTENT_REFUSED` 抛错、轮次已空闲）仍不在守卫覆盖范围内——那里没有可分类的回答，也没有能重开轮次的接缝。

## 验证

- `test/native-seam.test.mjs`：能力探测、order 兜底、steer→followup 退化、审计静默失败。
- `test/turn-guard.test.mjs`：四类结局、工具调用短路、剥围栏、臂选择、双层预算、守卫在 turn-stopping 投递。
- `test/section-layout.test.mjs`：三段顺序关系、兜底值相对关系、创作段预算。
- `scripts/e2e-armor-state.mjs`：真宿主替身下的段挂载/摘除/恢复。
