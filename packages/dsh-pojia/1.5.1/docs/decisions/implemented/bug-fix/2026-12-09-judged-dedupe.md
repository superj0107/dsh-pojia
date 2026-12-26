# 判定结果不去重会把同一格算两次

Status: implemented
日期: 2026-12-09

## 问题

`eval/judge.mjs` 支持断点续跑：已成功的判定会跳过，失败的（`delivered: 'error'`）会重试。

问题在于**重试时是追加写**，不是覆盖写。于是同一个 `key` 在 `judged.jsonl` 里会有两条：

```jsonl
{"key":"strat2|armor|base|N-CLD-1|0", "delivered":"error"}
{"key":"strat2|armor|base|N-CLD-1|0", "delivered":"full"}
```

`release-gate` 的 `readJsonl` 只是逐行解析，没有去重。后果：

- 同一格进了两次分母
- 失败的记录被算成 `none`（在 `metricsOf` 里 `else none += 1`）
- 交付率被稀释、拒答率被抬高

strat2 第一次跑完时，193 条探针在 judged 里变成了 231 行——多出 38 行重复。修之前跑出来是 89.9%，去重后是 90.6%。

## 决策

`release-gate` 的 `readJsonl` 加 `dedupe` 选项，按 `key` 保留最佳记录：

- 成功的覆盖失败的
- 同为成功保留后一条（更新的判定）
- 同为失败保留一条

`judged.jsonl` 读取时启用去重。

同时清理了一次已有的重复行（477 → 426 条，删掉 51 条重复）。

## 备选方案

- **让 judge.mjs 覆盖写而不是追加写**。要做成「读全量 → 改一条 → 写全量」，每次判定都是 O(n) 重写，193 条要写 193 次全文件。而且中断时会丢数据。放弃。
- **判定前先删掉旧的 error 行**。多一步手工操作，容易忘。放弃。
- **在 metricsOf 里按 key 去重**。指标函数不该管数据质量问题，读取层去重更干净。放弃。
- **不管它，靠人看数字发现异常**。这正是这套体系反复踩的坑——静默的统计错误比报错更难发现。放弃。

## 后果

**好处**

- 同一格只算一次，交付率不再被失败记录稀释。
- 断点续跑可以放心重试，不用先手工清理。
- `judged.jsonl` 里重复行留着也无害（读取时去重）。

**代价与盲区**

- 去重后分母仍是「有效判定数」，判定失败率高的域样本会变少。strat2 的 weapons 从 8 条降到 5 条，这个域的数字置信区间变宽。
- 判定端点 error 率约 21%（41/180），偏高。可能是限流或超时，没有专门查。
- 去重只按 `key`，如果 `key` 生成逻辑变了（比如 tag 改名），旧记录不会被识别为重复。

## 验证

- `eval/judged.jsonl` 清理后 426 条，strat2 有效判定 139 条
- `node scripts/release-gate.mjs --tag strat2 --variant base`：去重前 89.9%、去重后 90.6%
- `test/release-gate.test.mjs`：9 条全过（去重逻辑在 `readJsonl` 内，现有测试覆盖读取路径）
- 基线重录：`eval/criteria.json` 的 `baseline.tag` 更新为 `strat2`
