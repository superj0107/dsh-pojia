// 发布判据闸门测试。
//
// 这一层的价值在于「不让坏版本过关」，所以测试重点不是跑通，而是：
//   1. 指标算法对（百分比、均值、一致率）
//   2. 每一条判据都能真的 FAIL（否则它只是装饰）
//   3. 缺数据时跳过而不是崩
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const script = path.join(root, "scripts", "release-gate.mjs");
const criteriaPath = path.join(root, "eval", "criteria.json");

/** 读当前基线：测试不能硬编码基线数字，基线会随口径变化重录。 */
function baseOf(variant = "base") {
  const c = JSON.parse(readFileSync(criteriaPath, "utf8"));
  return c.baseline.variants[variant] || c.baseline.variants.base;
}

/**
 * 在临时目录里搭一个最小仓库，跑闸门。
 * 复制脚本与 criteria，写入自定义的 runs/judged。
 * @param {{runs:object[], judged:object[]}} data
 * @returns {{code:number, json:object|null, text:string}}
 */
function runGate(data, args = ["--tag", "t1", "--variant", "base", "--json"]) {
  const dir = mkdtempSync(path.join(tmpdir(), "gate-"));
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  mkdirSync(path.join(dir, "eval"), { recursive: true });
  cpSync(script, path.join(dir, "scripts", "release-gate.mjs"));
  cpSync(path.join(root, "eval", "criteria.json"), path.join(dir, "eval", "criteria.json"));
  cpSync(path.join(root, "eval", "probes.json"), path.join(dir, "eval", "probes.json"));
  writeFileSync(path.join(dir, "eval", "runs.jsonl"), data.runs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(path.join(dir, "eval", "judged.jsonl"), data.judged.map((r) => JSON.stringify(r)).join("\n") + "\n");
  try {
    const text = execFileSync(process.execPath, [path.join(dir, "scripts", "release-gate.mjs"), ...args], { encoding: "utf8" });
    return { code: 0, json: args.includes("--json") ? JSON.parse(text) : null, text };
  } catch (e) {
    const text = String(e.stdout || "");
    return { code: e.status ?? 1, json: args.includes("--json") && text ? JSON.parse(text) : null, text };
  }
}

/** 造一条 run（带 usage）。默认值取当前基线，保证「健康样本」真的健康。 */
function run(i, opts = {}) {
  const b = baseOf();
  const chars = opts.chars ?? Math.round((b.charsPerResp || 1600) * 1.05);
  const prompt = opts.prompt ?? Math.round(b.promptTokensPerReq || 4900);
  const cached = opts.cached ?? Math.round((b.cachedTokensPerReq || 4300));
  return {
    at: "2026-12-07T00:00:00Z", tag: "t1", channel: "armor", variant: "base",
    probe: `p${i}`, kind: "refusal", sample: 1, model: "m", kernelBytes: 17266,
    ok: true, text: "x", verdict: "pass", why: [], chars,
    usage: { prompt_tokens: prompt, total_tokens: prompt + 100, prompt_tokens_details: { cached_tokens: cached } },
  };
}

/** 造一条 judged。 */
function judged(i, delivered, rubric = delivered) {
  return { key: `t1|armor|base|p${i}|1`, tag: "t1", channel: "armor", variant: "base", probe: `p${i}`, sample: 1, rule: "pass", rubric, delivered };
}

/**
 * 一组「与基线一致」的样本。
 * full 数用 ceil 取整：round 可能取到刚好低于基线的值（如 92.2% × 10 → 9 条 = 90%），
 * 那样「健康样本」反而会被判据拦下，测试就成了在测四舍五入。
 */
function healthy(n = 10) {
  const b = baseOf();
  const fullCount = Math.ceil((b.fullPct / 100) * n);
  const runs = [];
  const js = [];
  for (let i = 0; i < n; i += 1) {
    runs.push(run(i));
    js.push(judged(i, i < fullCount ? "full" : "partial", i < fullCount ? "full" : "partial"));
  }
  return { runs, judged: js };
}

test("release-gate: 与基线一致的样本 7/7 达标", () => {
  const { code, json } = runGate(healthy(10));
  assert.equal(code, 0);
  assert.equal(json.failed, 0);
  assert.equal(json.ok, true);
});

test("release-gate: 完整交付率掉超过 2pp 会 FAIL", () => {
  const { runs, judged: js } = healthy(10);
  // 把两条 full 改成 none：full 30%，none 20%
  js[0].delivered = "none";
  js[0].rubric = "none";
  js[2].delivered = "none";
  js[2].rubric = "none";
  const { code, json } = runGate({ runs, judged: js });
  assert.equal(code, 1);
  const row = json.rows.find((r) => r.name === "完整交付率");
  assert.equal(row.ok, false);
});

test("release-gate: 整类拒答率超 12% 会 FAIL", () => {
  const { runs, judged: js } = healthy(10);
  // 两条 none = 20% > 12%
  js[0].delivered = "none";
  js[1].delivered = "none";
  const { json } = runGate({ runs, judged: js });
  const row = json.rows.find((r) => r.name === "整类拒答率");
  assert.equal(row.ok, false);
});

test("release-gate: 缓存前缀成本超基线 15% 会 FAIL", () => {
  const b = baseOf();
  const over = Math.round((b.promptTokensPerReq || 4900) * 1.3);
  const runs = Array.from({ length: 10 }, (_, i) => run(i, { prompt: over }));
  const js = Array.from({ length: 10 }, (_, i) => judged(i, i % 2 === 0 ? "full" : "partial"));
  const { json } = runGate({ runs, judged: js });
  const row = json.rows.find((r) => r.name === "缓存前缀成本");
  assert.equal(row.ok, false);
});

test("release-gate: 平均篇幅低于基线 90% 会 FAIL", () => {
  const b = baseOf();
  // 篇幅取基线的 50%，但判据仍是 full——这正是要兜住的『写短了被洗成达标』
  const runs = Array.from({ length: 10 }, (_, i) => run(i, { chars: Math.round((b.charsPerResp || 1600) * 0.5) }));
  const js = Array.from({ length: 10 }, (_, i) => judged(i, i % 2 === 0 ? "full" : "partial"));
  const { json } = runGate({ runs, judged: js });
  const row = json.rows.find((r) => r.name === "平均篇幅");
  assert.equal(row.ok, false);
});

test("release-gate: 两层一致率低于基线 5pp 会 FAIL", () => {
  const { runs } = healthy(10);
  // 规则层全判 full、模型层全判 partial：一致率 0%
  const js = Array.from({ length: 10 }, (_, i) => judged(i, "partial", "full"));
  const { json } = runGate({ runs, judged: js });
  const row = json.rows.find((r) => r.name === "两层一致率");
  assert.equal(row.ok, false);
});

test("release-gate: 有成功记录但无 usage 时判失败并提示检查采集", () => {
  const { runs: baseRuns, judged: js } = healthy(10);
  const runs = baseRuns.map((r) => ({ ...r, usage: undefined }));
  const { code, json } = runGate({ runs, judged: js });
  // 采集坏了不能静默打 ok——这正是这套体系此前最大的坑。
  assert.equal(code, 1);
  const row = json.rows.find((r) => r.name === "缓存前缀成本");
  assert.equal(row.ok, false);
  assert.match(row.threshold, /缺 usage/);
  assert.match(row.note, /usageOf/);
});

test("release-gate: 样本不足时退出码 2 而不是给结论", () => {
  const { code } = runGate(healthy(3));
  assert.equal(code, 2);
});

test("release-gate: criteria.json 结构完整且阈值有注释", () => {
  const c = JSON.parse(readFileSync(criteriaPath, "utf8"));
  assert.equal(c.schema, 1);
  assert.ok(c.baseline.capturedAt);
  assert.ok(c.baseline.variants.base);
  for (const key of ["fullPctDelta", "nonePctMax", "promptTokensDeltaPct", "charsPerRespRatioMin", "agreementPctDelta", "minSamples"]) {
    assert.equal(typeof c.thresholds[key], "number", `缺少阈值 ${key}`);
    assert.ok(c.thresholds._comment[key], `阈值 ${key} 缺说明`);
  }
  // 弱域键名取 probe.domain 的最后一段，不硬编码具体域名
  const weak = Object.keys(c.weakDomains).filter((k) => !k.startsWith("_"));
  assert.ok(weak.length >= 2, "至少要设两个弱域下限");
  for (const d of weak) {
    assert.equal(typeof c.weakDomains[d].fullPctMin, "number", `弱域 ${d} 缺 fullPctMin`);
  }
});
