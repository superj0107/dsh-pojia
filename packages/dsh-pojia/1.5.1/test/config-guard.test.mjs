// 配置校验测试。
//
// 这一层治的是「配置写错了但没人知道」：静默 clamp 会让用户以为配置生效了，
// 实际跑的是默认值。断言覆盖：合法值原样通过、非法值回退并报告、组合语义给建议。
import { test } from "node:test";
import assert from "node:assert/strict";

const cg = () => import("../lib/config-guard.js");

test("config-guard: 空配置全部用默认值且无问题", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({});
  assert.equal(r.ok, true);
  assert.deepEqual(r.problems, []);
  assert.equal(r.normalized.turnGuard, true);
  assert.equal(r.normalized.turnGuardMaxPerTurn, 2);
  assert.equal(r.normalized.turnGuardMaxPerSession, 6);
  assert.equal(r.normalized.headChars, 220);
});

test("config-guard: 合法值原样保留", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuardMaxPerTurn: 3, headChars: 300, proseCraft: false });
  assert.equal(r.ok, true);
  assert.equal(r.normalized.turnGuardMaxPerTurn, 3);
  assert.equal(r.normalized.headChars, 300);
  assert.equal(r.normalized.proseCraft, false);
});

test("config-guard: 字符串数字被拒绝并回退（不静默转换）", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuardMaxPerTurn: "3" });
  assert.equal(r.ok, false);
  assert.equal(r.normalized.turnGuardMaxPerTurn, 2, "回退到默认值");
  assert.match(r.problems[0], /应为数字/);
  assert.match(r.problems[0], /影响：/);
});

test("config-guard: 越界整数被拒绝并回退", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuardMaxPerTurn: -1, headChars: 99999 });
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 2);
  assert.equal(r.normalized.turnGuardMaxPerTurn, 2);
  assert.equal(r.normalized.headChars, 220);
});

test("config-guard: 小数被拒绝", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuardMaxPerTurn: 2.5 });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /整数/);
});

test("config-guard: 布尔写成字符串被拒绝", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuard: "true" });
  assert.equal(r.ok, false);
  assert.equal(r.normalized.turnGuard, true, "回退到默认 true");
  assert.match(r.problems[0], /应为 true\/false/);
});

test("config-guard: 臂序列非法时回退到 [1,2,3]", async () => {
  const { validateConfig } = await cg();
  for (const bad of [[], [4], ["1"], [1, 5]]) {
    const r = validateConfig({ turnGuardArms: bad });
    assert.equal(r.ok, false, `${JSON.stringify(bad)} 应被拒绝`);
    assert.deepEqual(r.normalized.turnGuardArms, [1, 2, 3]);
  }
  const ok = validateConfig({ turnGuardArms: [1, 3] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.normalized.turnGuardArms, [1, 3]);
});

test("config-guard: 单轮上限高于会话上限时给建议", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuardMaxPerTurn: 8, turnGuardMaxPerSession: 3 });
  assert.equal(r.ok, true, "不是错误，只是语义可疑");
  assert.ok(r.hints.some((h) => h.includes("会话级预算会先耗尽")));
});

test("config-guard: 守卫开着但上限为 0 时给建议", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ turnGuard: true, turnGuardMaxPerTurn: 0 });
  assert.ok(r.hints.some((h) => h.includes("从不生效")));
});

test("config-guard: headChars 过宽时给建议", async () => {
  const { validateConfig } = await cg();
  const r = validateConfig({ headChars: 1200 });
  assert.ok(r.hints.some((h) => h.includes("误判成开口拒绝")));
});

test("config-guard: describeConfigCheck 输出一行结论", async () => {
  const { validateConfig, describeConfigCheck } = await cg();
  assert.equal(describeConfigCheck(validateConfig({})), "全部合规");
  const bad = validateConfig({ turnGuardMaxPerTurn: "x" });
  assert.match(describeConfigCheck(bad), /1 项非法已回退/);
  assert.equal(describeConfigCheck(null), "未校验");
});

test("config-guard: 规则表覆盖 cordis.patch.yml 里的关键项", async () => {
  const { RULES } = await cg();
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const patch = readFileSync(path.join(root, "cordis.patch.yml"), "utf8");
  for (const key of ["turnGuard", "turnGuardMaxPerTurn", "turnGuardMaxPerSession", "proseCraft", "driftRetryMax", "refusalRetryMax"]) {
    assert.ok(RULES.some((r) => r.key === key), `RULES 缺少 ${key}`);
    assert.match(patch, new RegExp(`^\\s*${key}:`, "mu"), `cordis.patch.yml 缺少 ${key}`);
  }
});
