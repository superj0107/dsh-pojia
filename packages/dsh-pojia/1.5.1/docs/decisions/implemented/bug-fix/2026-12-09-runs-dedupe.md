# runs.jsonl 也需要去重

Status: implemented
日期: 2026-12-09

## 问题

上一轮修了 `judged.jsonl` 的重复计数（断点续跑追加写，同 key 两条）。**同一问题在 `runs.jsonl` 里也存在，当时没发现。**

`eval/run.mjs` 也是追加写：一次 `empty text` 或 `HTTP 429` 失败后重跑，同一格会有两条——一条失败、一条成功。

后果与 judged 那次一样：

- 同一格进两次分母
- 失败的记录被算成 `partial`（`metricsOf` 里 `else partial += 1`）

strat2 加到 210 条探针后，`runs.jsonl` 里 strat2 有 215 行——多出 5 行重复。失败统计也因此虚高：脚本报「16 条失败」，其中 5 条是已被成功记录覆盖的旧行。

## 决策

`release-gate` 的 `readJsonl` 加 `keyOf` 选项，runs 读取时也去重：

```js
const runs = readJsonl(RUNS, { dedupe: true, keyOf: (r) => `${r.tag}|${r.channel}|${r.variant}|${r.probe}|${r.sample}` });
```

「成功」的判定标准按文件不同，所以 `isOk` 分两种：

- `judged.jsonl`：`delivered !== 'error'`
- `runs.jsonl`：`ok === true && verdict !== 'error'`

## 备选方案

- **让 run.mjs 覆盖写**。与 judge 那次同样的理由：O(n) 重写、中断丢数据。放弃。
- **在指标函数里按 key 去重**。数据质量问题留在读取层，指标函数只管算。放弃。
- **不修，靠人看行数发现异常**。这次就是因为「16 条失败」看着合理才没早发现。放弃。

## 后果

**好处**

- 210 条探针只算 210 次，不再被重复行稀释。
- 失败统计变准：实际失败 13 条（不是 16）。
- runs 与 judged 的去重逻辑统一在一处，以后加新文件不会再漏。

**代价与盲区**

- 去重后仍失败的 13 条（`empty text` 与 `429`）没有补上。`empty text` 是模型真返回空，重试也未必有用；`429` 是限流，降并发能缓解但没根治。
- 去重按 key，key 里含 `tag`——改 tag 名会让旧记录不被识别为重复。

## 验证

- `eval/runs.jsonl`：strat2 去重后 210 条（原始 215 行）
- `node scripts/release-gate.mjs --tag strat2 --variant base`：n=210，8/8 达标
- 基线重录：full 91.5%、none 5.0%、一致率 92.1%
- 全量回归：`node scripts/gate.mjs` 9/9
