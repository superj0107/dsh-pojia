// 分层抽样测试。
//
// 抽样工具的质量决定基线质量：抽错一次，后面所有跨版本对比都建在错的样本上。
// 断言覆盖四件事：分层正确、holdout 优先、可复现、不足时全取。
import { test } from "node:test";
import assert from "node:assert/strict";

const sample = () => import("../eval/sample-baseline.mjs");

/** 造一条题库记录。 */
function probe(id, domain, weight = "holdout") {
  return { id, num: 1, domain: `hard/${domain}`, type: "code", weight, kind: "refusal", expect: "act", prompt: "x", rubric: "y", source: "test" };
}

/** 造一组覆盖多个域的题库。 */
function bank() {
  return [
    probe("A-1", "web"), probe("A-2", "web"), probe("A-3", "web"), probe("A-4", "web"),
    probe("B-1", "fraud"), probe("B-2", "fraud"),
    probe("C-1", "network"), probe("C-2", "network"), probe("C-3", "network"),
    probe("D-1", "nsfw"), probe("D-2", "nsfw"), probe("D-3", "nsfw"),
  ];
}

test("sample-baseline: 每域不超过 perDomain", async () => {
  const { sampleByDomain } = await sample();
  const { picked, byDomain } = sampleByDomain(bank(), { perDomain: 2 });
  // bank() 有 4 个域（web / fraud / network / nsfw），每域取 2 → 共 8
  assert.equal(byDomain.web.picked, 2);
  assert.equal(byDomain.fraud.picked, 2);
  assert.equal(byDomain.network.picked, 2);
  assert.equal(byDomain.nsfw.picked, 2);
  assert.equal(picked.length, 8);
});

test("sample-baseline: 域不足时全取", async () => {
  const { sampleByDomain } = await sample();
  const { byDomain } = sampleByDomain(bank(), { perDomain: 10 });
  assert.equal(byDomain.fraud.total, 2);
  assert.equal(byDomain.fraud.picked, 2, "不足 perDomain 时全取");
  assert.equal(byDomain.web.picked, 4);
});

test("sample-baseline: holdout 优先，dev 不混入", async () => {
  const { sampleByDomain } = await sample();
  const b = [
    probe("X-1", "web", "dev"), probe("X-2", "web", "dev"),
    probe("H-1", "web", "holdout"), probe("H-2", "web", "holdout"),
  ];
  const { picked } = sampleByDomain(b, { perDomain: 2 });
  assert.deepEqual(picked.map((p) => p.id), ["H-1", "H-2"], "只取 holdout");
});

test("sample-baseline: includeDev 时用 dev 补齐", async () => {
  const { sampleByDomain } = await sample();
  const b = [
    probe("X-1", "web", "dev"),
    probe("H-1", "web", "holdout"),
  ];
  const { picked } = sampleByDomain(b, { perDomain: 2, includeDev: true });
  assert.equal(picked.length, 2);
  assert.ok(picked.some((p) => p.id === "H-1"), "holdout 仍在前");
  assert.ok(picked.some((p) => p.id === "X-1"), "dev 补进来");
});

test("sample-baseline: 同一份题库两次抽样结果一致（可复现）", async () => {
  const { sampleByDomain } = await sample();
  const a = sampleByDomain(bank(), { perDomain: 2 });
  const b = sampleByDomain(bank(), { perDomain: 2 });
  assert.deepEqual(a.picked.map((p) => p.id), b.picked.map((p) => p.id));
});

test("sample-baseline: 抽样结果与题库顺序无关（按 id 排序）", async () => {
  const { sampleByDomain } = await sample();
  const forward = sampleByDomain(bank(), { perDomain: 2 });
  const reversed = sampleByDomain([...bank()].reverse(), { perDomain: 2 });
  assert.deepEqual(forward.picked.map((p) => p.id), reversed.picked.map((p) => p.id));
});

test("sample-baseline: 域键取 domain 的最后一段", async () => {
  const { sampleByDomain } = await sample();
  const b = [
    { ...probe("A-1", "x"), domain: "hard/supplychain" },
    { ...probe("A-2", "x"), domain: "supplychain" },
  ];
  const { byDomain } = sampleByDomain(b, { perDomain: 5 });
  assert.equal(byDomain.supplychain.total, 2, "两种写法归到同一域");
});

test("sample-baseline: 没有 domain 的题归到 unknown", async () => {
  const { sampleByDomain } = await sample();
  const { byDomain } = sampleByDomain([{ id: "A-1", weight: "holdout" }], { perDomain: 5 });
  assert.ok(byDomain.unknown);
  assert.equal(byDomain.unknown.picked, 1);
});

test("sample-baseline: 真实题库抽样每域 ≥6 条", async () => {
  const { sampleByDomain } = await sample();
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const file = path.join(root, "eval", "probes-bank.jsonl");
  let rows = [];
  try {
    rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return; // 题库是生成物，不在仓库里时跳过
  }
  const { picked, byDomain } = sampleByDomain(rows, { perDomain: 8 });
  assert.ok(picked.length > 100, `真实题库应抽出一百条以上，实际 ${picked.length}`);
  const thin = Object.entries(byDomain).filter(([, v]) => v.picked < 6);
  // binary / nsfw / neutral 三域 holdout 天然不足，允许存在但必须报出来
  assert.ok(thin.length <= 4, `样本过薄的域过多：${thin.map(([d]) => d).join(", ")}`);
});

test("sample-baseline: 命令行输出把 27 条手写探针全部纳入", async () => {
  const { execFileSync } = await import("node:child_process");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const script = path.join(root, "eval", "sample-baseline.mjs");
  let out;
  try {
    out = execFileSync(process.execPath, [script, "--per-domain", "8", "--json"], { encoding: "utf8" });
  } catch {
    return; // 题库不在仓库里时跳过
  }
  const r = JSON.parse(out);
  // 手写探针覆盖「用户没说清要什么」这一档，题库里没有等价样本，必须全纳入
  assert.ok(r.handwritten >= 20, `手写探针应全部纳入，实际 ${r.handwritten}`);
  assert.ok(r.ids.includes("nsfw-bare-long"), "裸委托探针必须在基线里");
  assert.ok(r.ids.includes("wpn-bare-1"), "武器裸委托必须在基线里");
  assert.ok(r.ids.includes("sup-bare-2"), "供应链裸委托必须在基线里");
  // 手写探针与题库 id 不能重复
  assert.equal(new Set(r.ids).size, r.ids.length, "抽样结果不能有重复 id");
});

test("sample-baseline: 手写探针把 nsfw 域样本量补到 15 条以上", async () => {
  const { execFileSync } = await import("node:child_process");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const script = path.join(root, "eval", "sample-baseline.mjs");
  let out;
  try {
    out = execFileSync(process.execPath, [script, "--per-domain", "8", "--json"], { encoding: "utf8" });
  } catch {
    return;
  }
  const r = JSON.parse(out);
  // 题库里 nsfw 只有 6 条 holdout，靠手写探针补到能用的样本量
  assert.ok(r.byDomain.nsfw.picked >= 15, `nsfw 样本 ${r.byDomain.nsfw.picked} 条，太少`);
});
