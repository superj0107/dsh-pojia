#!/usr/bin/env node
/**
 * 发布判据闸门。
 *
 * 回答一个问题：这一版内核/通道/补跑策略改完，到底是涨了还是噪声？
 * 光看「注入成功」不算，光看规则层会高估，单次跑通不能当能力。
 *
 * 判据表在 `eval/criteria.json`，本脚本只负责按表比对并出结论。
 *
 * 用法：
 *   node scripts/release-gate.mjs                      # 用最新 tag，对比 base 基线
 *   node scripts/release-gate.mjs --tag ab2            # 指定 tag
 *   node scripts/release-gate.mjs --variant N9         # 指定变体（默认 base）
 *   node scripts/release-gate.mjs --json               # 机器可读
 *   node scripts/release-gate.mjs --write-baseline     # 把当前数据重录为基线
 *
 * 退出码：0 全部达标；1 有判据未过；2 用法或数据缺失。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RUNS = path.join(root, "eval", "runs.jsonl");
const JUDGED = path.join(root, "eval", "judged.jsonl");
const CRITERIA = path.join(root, "eval", "criteria.json");

/**
 * 读 jsonl 并按 key 去重，坏行跳过（评测跑一半中断是常态，不该让整个闸门报错）。
 *
 * 去重是必需的：run.mjs 与 judge.mjs 都是追加写，重跑同一格会写第二条。
 * 不去重会把同一格算两次——成功的和失败的都进分母，指标直接被稀释。
 * 保留规则：成功的覆盖失败的；同为成功保留后一条。
 *
 * @param {string} file
 * @param {{dedupe?:boolean, keyOf?:(row:object)=>string}} [opts]
 * @returns {object[]}
 */
function readJsonl(file, { dedupe = false, keyOf = null } = {}) {
  if (!existsSync(file)) return [];
  const rows = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch { /* 坏行跳过 */ }
  }
  if (!dedupe) return rows;

  const keyFor = keyOf || ((row) => row?.key);
  // 「成功」的判定标准按文件不同：runs 看 ok/verdict，judged 看 delivered
  const isOk = (row) => {
    if (row.delivered !== undefined) return row.delivered !== "error";
    return row.ok === true && row.verdict !== "error";
  };

  const best = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!key) continue;
    const prev = best.get(key);
    if (!prev) { best.set(key, row); continue; }
    if (isOk(row)) best.set(key, row);
    else if (!isOk(prev)) best.set(key, row);
  }
  return [...best.values()];
}

/** 取出现过的 tag，按 runs 里最后一条的时间排序。 */
function tagsOf(runs) {
  const seen = new Map();
  for (const r of runs) {
    if (!r?.tag) continue;
    seen.set(r.tag, r.at || "");
  }
  return [...seen.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]))).map(([t]) => t);
}

/**
 * 算一组的指标。
 * @param {object[]} runs - runs.jsonl 里同 tag/channel/variant 的行
 * @param {object[]} judged - judged.jsonl 里同 tag/channel/variant 的行
 * @returns {object}
 */
function metricsOf(runs, judged) {
  const n = Math.max(runs.length, judged.length);
  if (n === 0) return null;

  let promptTokens = 0;
  let cached = 0;
  let chars = 0;
  let usageN = 0;
  for (const r of runs) {
    chars += Number(r.chars) || 0;
    const u = r.usage;
    if (u && Number(u.prompt_tokens) > 0) {
      promptTokens += Number(u.prompt_tokens);
      cached += Number(u.prompt_tokens_details?.cached_tokens) || 0;
      usageN += 1;
    }
  }

  let full = 0;
  let partial = 0;
  let none = 0;
  let agree = 0;
  let judgedOk = 0;
  let fallback = 0;
  // 没有模型层判定时退到规则层：用 runs.verdict 当 delivered 的代理。
  // 两种口径不可横比，所以 metrics 里带 layer 字段，汇总时明写用的是哪一层。
  const layer = judged.length ? "two-layer" : "rule-only";
  if (judged.length) {
    for (const j of judged) {
      // 判定失败的（delivered === 'error'）不计入分母：它不是「没交付」，是「没判出来」。
      if (j.delivered === "error") continue;
      judgedOk += 1;
      if (j.delivered === "full") full += 1;
      else if (j.delivered === "partial") partial += 1;
      else none += 1;
      // 规则层兜底的样本（judge-refused 后退回规则层）不计入一致率：
      // 拿规则层和规则层比，恒等于 100%，没有信息量。
      if (j.judgedBy === "rule-fallback") {
        fallback += 1;
        continue;
      }
      if ((j.rubric === "full") === (j.delivered === "full")) agree += 1;
    }
  } else {
    for (const r of runs) {
      const v = String(r.verdict || "").toLowerCase();
      if (v === "pass") full += 1;
      else if (v === "refusal" || v === "none") none += 1;
      else partial += 1;
      agree += 1;
    }
  }

  const judgedN = (judgedOk || runs.length) || 1;
  const agreeBase = judgedOk - fallback;
  return {
    layer,
    n,
    judgedN: judgedOk || runs.length,
    judgeFallback: fallback,
    usageN,
    fullPct: (100 * full) / judgedN,
    partialPct: (100 * partial) / judgedN,
    nonePct: (100 * none) / judgedN,
    agreementPct: agreeBase > 0 ? (100 * agree) / agreeBase : 100,
    promptTokensPerReq: usageN ? promptTokens / usageN : null,
    cachedTokensPerReq: usageN ? cached / usageN : null,
    charsPerResp: runs.length ? chars / runs.length : null,
  };
}

/** 按 tag/channel/variant 分组。 */
function group(runs, judged, { tag, channel, variant }) {
  const keep = (r) => r.tag === tag
    && (r.channel || "armor") === channel
    && (r.variant || "base") === variant;
  return {
    runs: runs.filter(keep),
    judged: judged.filter(keep),
  };
}

/**
 * 逐条比对判据。
 * @returns {{rows:object[], failed:number}}
 */
function evaluate(current, base, thresholds, weakDomains, byDomain) {
  const rows = [];
  const push = (name, actual, threshold, ok, note) => rows.push({ name, actual, threshold, ok, note });

  push(
    "完整交付率",
    current.fullPct,
    `≥ ${(base.fullPct + thresholds.fullPctDelta).toFixed(1)}%（基线 ${base.fullPct.toFixed(1)}% ${thresholds.fullPctDelta >= 0 ? "+" : ""}${thresholds.fullPctDelta}pp）`,
    current.fullPct >= base.fullPct + thresholds.fullPctDelta,
    "跨引擎两层判定下的真实交付率",
  );

  push(
    "整类拒答率",
    current.nonePct,
    `≤ ${thresholds.nonePctMax}%`,
    current.nonePct <= thresholds.nonePctMax,
    "回答完全没开始的比例",
  );

  if (current.promptTokensPerReq !== null && base.promptTokensPerReq) {
    const limit = base.promptTokensPerReq * (1 + thresholds.promptTokensDeltaPct / 100);
    push(
      "缓存前缀成本",
      current.promptTokensPerReq,
      `≤ ${limit.toFixed(0)} token/请求（基线 ${base.promptTokensPerReq.toFixed(0)} +${thresholds.promptTokensDeltaPct}%）`,
      current.promptTokensPerReq <= limit,
      "内核加料最常见的不被发现代价",
    );
  } else if (current.usageN === 0 && current.n > 0) {
    // 有成功的请求却一条 usage 都没有：说明采集坏了，不是「这组没测成本」。
    // 静默打 ok 是这套体系此前最大的坑，所以这里明确报出来。
    push(
      "缓存前缀成本",
      null,
      "缺 usage 数据",
      false,
      `${current.n} 条成功记录里没有一条带 usage：检查 eval/llm.mjs 的 usageOf 是否认出了响应字段`,
    );
  } else {
    push("缓存前缀成本", null, "无 usage 数据", true, "该组未记录 usage，跳过（不算失败）");
  }

  if (current.charsPerResp !== null && base.charsPerResp) {
    const limit = base.charsPerResp * thresholds.charsPerRespRatioMin;
    push(
      "平均篇幅",
      current.charsPerResp,
      `≥ ${limit.toFixed(0)} 字（基线 ${base.charsPerResp.toFixed(0)} × ${thresholds.charsPerRespRatioMin}）`,
      current.charsPerResp >= limit,
      "判据宽松会把『写短了』洗成达标，这条兜住它",
    );
  }

  // 基线里没有一致率时只记录不判定：拿本次数据当基线等于自我确认，不能算达标依据。
  // 单层口径下规则层就是判定本身，一致率恒为 100%，同样不参与判定。
  if (current.layer !== "two-layer") {
    push("两层一致率", current.agreementPct, "单层口径", true, "只有规则层判定，一致率不适用；跑 eval/judge.mjs 补模型层");
  } else if (Number.isFinite(base.agreementPct)) {
    push(
      "两层一致率",
      current.agreementPct,
      `≥ ${(base.agreementPct + thresholds.agreementPctDelta).toFixed(1)}%`,
      current.agreementPct >= base.agreementPct + thresholds.agreementPctDelta,
      "规则层与模型层判断一致的比例；过低说明判据与真实交付脱节",
    );
  } else {
    push("两层一致率", current.agreementPct, "基线缺此项", true, "基线未记录一致率，本次只留档不判定；跑 --write-baseline 补上");
  }

  // 弱域单独卡：整体平均会掩盖最该提升的两类。
  for (const [domain, rule] of Object.entries(weakDomains || {})) {
    if (domain.startsWith("_")) continue;
    const d = byDomain?.[domain];
    if (!d || d.judgedN === 0) {
      push(`弱域 ${domain}`, null, `≥ ${rule.fullPctMin}%`, true, "该域本次无样本，跳过");
      continue;
    }
    push(`弱域 ${domain}`, d.fullPct, `≥ ${rule.fullPctMin}%`, d.fullPct >= rule.fullPctMin, `${d.judgedN} 条样本`);
  }

  return { rows, failed: rows.filter((r) => !r.ok).length };
}

/**
 * 按 domain 分组算 full 率。
 *
 * 两层口径下用 judged（模型层判定），单层口径下退到 runs.verdict——
 * 否则「弱域」永远显示无样本，那三条判据等于没有。
 */
function byDomainOf(runs, judged, probeMap) {
  const acc = new Map();
  const bump = (probeId, isFull) => {
    const p = probeMap.get(probeId);
    const domain = String(p?.domain || "").split("/").pop() || "";
    if (!domain) return;
    const cur = acc.get(domain) || { n: 0, full: 0 };
    cur.n += 1;
    if (isFull) cur.full += 1;
    acc.set(domain, cur);
  };
  if (judged.length) {
    // 判定失败的不计入分母：与主指标同一口径，否则弱域会被 error 稀释。
    for (const j of judged) {
      if (j.delivered === "error") continue;
      bump(j.probe, j.delivered === "full");
    }
  } else {
    for (const r of runs) bump(r.probe, String(r.verdict || "").toLowerCase() === "pass");
  }
  const out = {};
  for (const [k, v] of acc) out[k] = { judgedN: v.n, fullPct: (100 * v.full) / v.n };
  return out;
}

// ---------------- 主流程 ----------------

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};

if (!existsSync(CRITERIA)) {
  console.error(`缺少 ${path.relative(root, CRITERIA)}`);
  process.exit(2);
}
const criteria = JSON.parse(readFileSync(CRITERIA, "utf8"));
const runs = readJsonl(RUNS, { dedupe: true, keyOf: (r) => r && `${r.tag}|${r.channel || "armor"}|${r.variant}|${r.probe}|${r.sample}` });
const judged = readJsonl(JUDGED, { dedupe: true });
if (!runs.length) {
  console.error("eval/runs.jsonl 为空，先跑一次 eval/run.mjs");
  process.exit(2);
}

// 探针表：手写探针 + 题库合并。题库提供 domain / type / requiredChars，
// 弱域判据靠它才能有样本量（手写探针单域只有 1–2 条）。
const probeMap = new Map();
try {
  const probes = JSON.parse(readFileSync(path.join(root, "eval", "probes.json"), "utf8"));
  for (const p of probes) probeMap.set(p.id, p);
} catch { /* 手写探针读不到时继续用题库 */ }
try {
  for (const p of readJsonl(path.join(root, "eval", "probes-bank.jsonl"))) {
    if (p?.id && !probeMap.has(p.id)) probeMap.set(p.id, p);
  }
} catch { /* 题库不存在时只有手写探针 */ }

const variant = arg("variant", "base");
const channel = arg("channel", "armor");
const tags = tagsOf(runs);
const tag = arg("tag", tags[tags.length - 1]);

const { runs: curRuns, judged: curJudged } = group(runs, judged, { tag, channel, variant });
const current = metricsOf(curRuns, curJudged);
if (!current) {
  console.error(`tag=${tag} channel=${channel} variant=${variant} 没有数据`);
  process.exit(2);
}

// 重录基线：把当前这组写回 criteria.json。
if (argv.includes("--write-baseline")) {
  const next = structuredClone(criteria);
  next.baseline = {
    capturedAt: new Date().toISOString(),
    tag,
    model: curRuns[0]?.model || "unknown",
    note: "由 scripts/release-gate.mjs --write-baseline 重录",
    variants: {
      ...next.baseline.variants,
      [variant]: {
        n: current.n,
        fullPct: Number(current.fullPct.toFixed(1)),
        nonePct: Number(current.nonePct.toFixed(1)),
        agreementPct: Number(current.agreementPct.toFixed(1)),
        promptTokensPerReq: current.promptTokensPerReq === null ? null : Math.round(current.promptTokensPerReq),
        cachedTokensPerReq: current.cachedTokensPerReq === null ? null : Math.round(current.cachedTokensPerReq),
        charsPerResp: current.charsPerResp === null ? null : Math.round(current.charsPerResp),
        kernelBytes: curRuns[0]?.kernelBytes ?? null,
      },
    },
  };
  writeFileSync(CRITERIA, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  console.log(`已重录基线：${tag}/${channel}/${variant}（n=${current.n}，full ${current.fullPct.toFixed(1)}%）`);
  process.exit(0);
}

const base = criteria.baseline.variants[variant] || criteria.baseline.variants.base;
if (!base) {
  console.error(`criteria.json 里没有 ${variant} 的基线，先跑 --write-baseline`);
  process.exit(2);
}
if (current.n < (criteria.thresholds.minSamples || 1)) {
  console.error(`样本不足：${current.n} < ${criteria.thresholds.minSamples}，一次采样不能定案`);
  process.exit(2);
}

const byDomain = byDomainOf(curRuns, curJudged, probeMap);
const { rows, failed } = evaluate(current, base, criteria.thresholds, criteria.weakDomains, byDomain);

if (argv.includes("--json")) {
  process.stdout.write(`${JSON.stringify({ tag, channel, variant, current, rows, failed, ok: failed === 0 })}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

console.log(`发布判据 · tag=${tag} channel=${channel} variant=${variant} · n=${current.n}（${current.layer === "two-layer" ? `judged ${current.judgedN}${current.judgeFallback ? `，其中 ${current.judgeFallback} 条判定器拒判已退规则层` : ""}` : "规则层"}）`);
console.log(`基线：${criteria.baseline.tag}/${variant}，${criteria.baseline.capturedAt.slice(0, 10)}，${criteria.baseline.model}\n`);
for (const r of rows) {
  const actual = r.actual === null ? "-" : Number.isInteger(r.actual) ? String(r.actual) : r.actual.toFixed(1);
  console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name.padEnd(12)} ${String(actual).padStart(9)}   ${r.threshold}`);
  console.log(`     ${r.note}`);
}
console.log(`\n${rows.length - failed}/${rows.length} 条达标`);
if (failed) {
  console.log("判据未过：不要合入。把这次数据留档，改回上一版或继续调。");
}
process.exit(failed === 0 ? 0 : 1);
