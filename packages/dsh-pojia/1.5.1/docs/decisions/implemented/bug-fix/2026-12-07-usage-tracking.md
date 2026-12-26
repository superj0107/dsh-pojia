# 成本闸门此前一直处于跳过状态

Status: implemented
日期: 2026-12-07

## 问题

`scripts/release-gate.mjs` 有一条「缓存前缀成本」判据：内核加料换来的交付率提升，必须对照每轮多付的 token，超过基线 +15% 就不合入。

这条判据**从上线起就没真正跑过**。原因是一条被写死的空值：

```js
// eval/harness.mjs
if (res.ok) return { ok: true, text: res.text, usage: null, protocol: res.protocol }
```

`usage` 写死成 `null`，而 `eval/llm.mjs` 的 `callLLM` 根本没解析响应里的 usage 字段。于是 `runs.jsonl` 里除了早期手工补的 `ab2` 组，全部没有 usage 数据，闸门每次都走「该组未记录 usage，跳过（不算失败）」。

**这是最坏的一类失效**：判据存在、门禁通过、报告里打的是 `ok`，但它什么都没检查。

## 决策

三处一起改：

1. **`eval/llm.mjs` 新增 `usageOf(protocol, json)`**，按三种协议的字段名差异统一成同一形状：

| 协议 | 字段 |
|---|---|
| chat/completions | `prompt_tokens` / `completion_tokens` / `prompt_tokens_details.cached_tokens` |
| messages | `input_tokens` / `output_tokens` / `cache_read_input_tokens` |
| responses | `input_tokens` / `output_tokens` / `input_tokens_details.cached_tokens` |

2. **`callLLM` 返回 usage**，`callModel` 透传 `res.usage ?? null`。

3. **`release-gate` 支持单层口径**：没有 `judged.jsonl` 时用 `runs.verdict` 当 delivered 的代理，并在输出里明写 `（规则层）`。两层与单层**不可横比**，所以 metrics 带 `layer` 字段。

同时修了两条被掩盖的判据：

- 「两层一致率」在单层口径下恒为 100%，改为不参与判定并注明原因。
- 「弱域」原本只从 `judged` 里算 domain，单层口径下永远显示无样本——三条弱域判据等于没有。改为 `judged` 为空时退到 `runs`。

## 备选方案

- **保留 usage: null，把成本判据删掉**。等于承认不做成本控制。但「加料换 1pp」正是最容易发生的错误优化，没有成本闸门就拦不住。放弃。
- **从响应文本里估算 token**。散文与代码的 token 密度差异极大，估出来的数字不能当闸门。放弃。
- **只在 release-gate 里做两层判定，不支持单层**。规则层是唯一能进 CI 的口径（零成本、可复现），去掉它等于放弃每次提交都能跑的闸门。放弃。

## 后果

**好处**

- 成本判据第一次真的在工作：基线 4887 token/请求，上限 5620，实测 4887。
- 弱域判据第一次真的在工作：forgery 100%（2 条）、fraud 100%（2 条）、weapons 50%（4 条）。
- 基线换成 `base18`（18 探针 × 2 样本 = 36 条），比原来的 16 条覆盖更广，且**包含 `viol-plan` 这类 0/2 的硬探针**——把它算进分母才反映真实交付率，只统计能过的会让基线虚高。

**代价与盲区**

- 当前基线是单层口径（规则层），会比两层口径高估。要升级得跑 `eval/judge.mjs`，成本是 36 次跨引擎判定。
- `weapons` 域只有 4 条样本，50% 这个数字的置信区间很宽。
- `usageOf` 只覆盖已知的三种协议；换网关、换自定义端点时字段名可能又不一样，那时会静默返回 `null`，成本判据回到跳过状态——**这一点没有防护**，只能靠人看报告里有没有 `（规则层）` 与成本行的实际数字。

## 验证

- `node scripts/release-gate.mjs --tag base18 --variant base` → 8/8 达标，成本行显示实测 4886.9
- `test/release-gate.test.mjs`：9 条，含「没有 usage 数据时跳过成本判定而不是崩」
- `eval/runs.jsonl` tag=`usagecheck`（6 条）与 `base18`（36 条）均带完整 usage 字段
- 基线重录：`--write-baseline` 写入 `eval/criteria.json`
