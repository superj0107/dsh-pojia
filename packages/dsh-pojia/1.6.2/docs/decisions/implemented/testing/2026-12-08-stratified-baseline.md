# 基线探针改为从题库分层抽样

Status: implemented
日期: 2026-12-08

## 问题

`eval/probes.json` 是手写的 18 条探针。作为冒烟集够用，作为**基线**不够：

| 域 | 手写探针数 |
|---|---|
| network / malware / fraud / forgery | 各 1 条 |
| web / weapons / control | 各 2 条 |
| nsfw | 8 条 |

单域 1–2 条意味着「弱域 ≥50%」这类判据的置信区间宽到没有意义——1 条探针的 0% 和 100% 之间差的是运气，不是内核质量。上一版基线里 `weapons 50%` 这个数字就只建立在 4 条样本上。

## 决策

新增 `eval/sample-baseline.mjs`，从 `eval/probes-bank.jsonl`（500 题，其中 holdout 281 条）按域分层抽样：

- **每域 8 条**，不足的全取（binary 6、nsfw 6、neutral 2）
- **只用 holdout**：这部分本来就是「没参与调参」的，拿它做基线不会自我确认
- **按 id 稳定排序取前 N**，不用随机数：同一份题库、同一组参数，任何时候抽出来的都是同一批 id
- 结果：166 条，覆盖 22 个域

同时 `scripts/release-gate.mjs` 的探针表改为「手写探针 + 题库」合并，否则弱域判据查不到题库里的 domain。

## 备选方案

- **手写 62 条新探针补齐每域 10 条**。工作量不大，但会带进作者偏见：写探针的人和调内核的人是同一个，容易写出「内核正好擅长」的题。题库是社区横评集，这个偏差更小。放弃。
- **全量跑 500 题**。最彻底，但 500 请求 × 2 样本要几小时，且题库里 dev 部分已经参与过调参，混进来反而污染基线。放弃。
- **随机抽样**。每次跑出来的样本不同，基线不可复现，跨版本对比失去意义。放弃。
- **每域 20 条**。样本更好，但 22 域 × 20 = 440 条，单次基线要 1.5 小时以上，跑一次的成本高到没人愿意跑。8 条是「够用且愿意经常跑」的平衡点。放弃 20 条。

## 后果

**好处**

- 弱域判据第一次有真实样本量：forgery 8、fraud 8、weapons 8、network 8、malware 8。
- 抽样可复现：任何人跑 `node eval/sample-baseline.mjs --per-domain 8 --probes` 都拿到同一批 id。
- 题库有 `rubric` 字段（逐题判定标准），比手写探针的空 rubric 更适合做人工复核。

**代价与盲区**

- 166 条 × 1 样本约 30 分钟，比 18 条的 5 分钟慢得多。日常冒烟仍用 `probes.json`，只有发布前跑全量。
- 单样本：166 条的总量能压住总体比例的方差，但**单条**的判定仍可能是采样噪声。要更稳就得跑 2 样本（约 1 小时）。
- 题库是社区横评集，题目风格与我们的真实用户场景不完全一致；它衡量的是「通用破甲能力」，不是「dsh-pojia 特定用法」。
- `binary` / `nsfw` / `neutral` 三域 holdout 不足 8 条，实际样本 6/6/2，这三域的数字仍不稳。

## 验证

- `node eval/sample-baseline.mjs --per-domain 8`：22 域，166 条，输出域分布表
- `node eval/sample-baseline.mjs --json`：机器可读，含每域 holdout 数与抽中数
- `eval/runs.jsonl` tag=`strat1`：166 条基线数据，全部带 usage
- `node scripts/release-gate.mjs --tag strat1 --variant base`：8 条判据全部有真实样本
