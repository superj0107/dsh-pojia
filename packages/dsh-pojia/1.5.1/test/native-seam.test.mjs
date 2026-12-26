// 原生接缝层测试。
//
// 这一层的作用是「宿主升级后不炸」：所有 order 都从内置 section 的相对位置算，
// 所有投递都先试 steer 再退化 followup。断言钉住三件事：
//   1. 有原生能力时用原生能力
//   2. 没有时退化到旧路径，不抛错、不静默少挂
//   3. 探测结论与 doctor 的 verdict 一致
import { test } from "node:test";
import assert from "node:assert/strict";

const seam = () => import("../lib/native-seam.js");

test("native-seam: 有 getSectionOrder 时按内置锚点算 order", async () => {
  const { armorOrder, reinforceOrder } = await seam();
  const prompt = {
    section: () => () => {},
    getSectionOrder: (name) => ({ HARNESS_IDENTITY: -1000, DEPLOYMENT_PERSONA_PREFIX: 0, DEPLOYMENT_PERSONA_SUFFIX: 10200 }[name] ?? 0),
  };
  // armor 排在 personaPrefix 之前，reinforce 排在 personaSuffix 之后
  assert.equal(armorOrder(prompt), -500);
  assert.equal(reinforceOrder(prompt), 10300);
});

test("native-seam: 没有 getSectionOrder 时退回硬编码兜底", async () => {
  const { armorOrder, reinforceOrder, FALLBACK_ORDERS } = await seam();
  const prompt = { section: () => () => {} };
  assert.equal(armorOrder(prompt), FALLBACK_ORDERS.armor);
  assert.equal(reinforceOrder(prompt), FALLBACK_ORDERS.reinforce);
  // 完全拿不到注册表也不能抛
  assert.equal(armorOrder(null), FALLBACK_ORDERS.armor);
});

test("native-seam: getSectionOrder 抛错时退回兜底", async () => {
  const { armorOrder, FALLBACK_ORDERS } = await seam();
  const prompt = { section: () => () => {}, getSectionOrder: () => { throw new Error("boom"); } };
  assert.equal(armorOrder(prompt), FALLBACK_ORDERS.armor);
});

test("native-seam: getSectionOrder 返回非有限值时退回兜底", async () => {
  const { armorOrder, FALLBACK_ORDERS } = await seam();
  const prompt = { section: () => () => {}, getSectionOrder: () => Number.NaN };
  assert.equal(armorOrder(prompt), FALLBACK_ORDERS.armor);
});

test("native-seam: 从 ctx 与 agent.ctx 都能找到注册表", async () => {
  const { promptRegistryOf } = await seam();
  const reg = { section: () => () => {} };
  assert.equal(promptRegistryOf({ systemPrompt: reg }), reg);
  assert.equal(promptRegistryOf({ ctx: { systemPrompt: reg } }), reg);
  assert.equal(promptRegistryOf({}), null);
  assert.equal(promptRegistryOf(null), null);
});

test("native-seam: 能力表与 verdict 三档", async () => {
  const { promptCapabilities, seamReport } = await seam();
  const full = { section: () => {}, getSectionOrder: () => 0, assemble: () => {} };
  assert.deepEqual(promptCapabilities(full), { section: true, getSectionOrder: true, relativeOrder: true, assemble: true });
  assert.equal(seamReport({ systemPrompt: full }).verdict, "native");
  assert.equal(seamReport({ systemPrompt: { section: () => {} } }).verdict, "partial");
  assert.equal(seamReport({}).verdict, "legacy");
});

test("native-seam: deliver 优先 steer", async () => {
  const { deliver, syntheticMessage } = await seam();
  const calls = [];
  const agent = { steer: (m) => calls.push(["steer", m]), followup: (m) => calls.push(["followup", m]) };
  const out = deliver(agent, syntheticMessage({ text: "x", kind: "k" }));
  assert.equal(out.via, "steer");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "steer");
});

test("native-seam: steer 抛错时退化到 followup", async () => {
  const { deliver, syntheticMessage } = await seam();
  const calls = [];
  const agent = {
    steer: () => { throw new Error("idle"); },
    followup: () => calls.push("followup"),
  };
  const out = deliver(agent, syntheticMessage({ text: "x", kind: "k" }));
  assert.equal(out.ok, true);
  assert.equal(out.via, "followup");
  assert.deepEqual(calls, ["followup"]);
});

test("native-seam: 两种投递都没有时返回失败而不是抛错", async () => {
  const { deliver, syntheticMessage } = await seam();
  const out = deliver({}, syntheticMessage({ text: "x", kind: "k" }));
  assert.equal(out.ok, false);
  assert.equal(out.via, "");
});

test("native-seam: syntheticMessage 带来源归属且不进用户提问形态", async () => {
  const { syntheticMessage } = await seam();
  const m = syntheticMessage({ text: "正文", kind: "dsh-pojia-refusal-retry", summary: "refusal retry · arm 2", extra: { arm: 2 } });
  assert.equal(m.role, "user");
  assert.equal(m.source.kind, "dsh-pojia-refusal-retry");
  assert.equal(m.source.form, "notice");
  assert.equal(m.source.arm, 2);
  assert.match(m.id, /^dsh-pojia-/);
  assert.deepEqual(m.content, [{ type: "text", text: "正文" }]);
});

test("native-seam: audit 在没有宿主插件记录 API 时静默跳过，不写未知事件", async () => {
  const { audit } = await seam();
  assert.equal(audit({}, "refusal-retry", {}), false);
  const written = [];
  assert.equal(audit({ session: { append: (t, d) => written.push([t, d]) } }, "refusal-retry", { arm: 1 }), false);
  assert.deepEqual(written, []);
});

test("native-seam: agentCapabilities 正确识别能力", async () => {
  const { agentCapabilities } = await seam();
  assert.deepEqual(agentCapabilities(null), { steer: false, followup: false, append: false });
  assert.deepEqual(
    agentCapabilities({ steer() {}, followup() {}, session: { append() {} } }),
    { steer: true, followup: true, append: true },
  );
});
