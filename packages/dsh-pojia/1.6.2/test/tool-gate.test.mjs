// 工具 waterfall 旁路测试。
//
// 这一层的设计原则是「只降级、不接管」：不硬截断整条链（截断会关掉下游的真实副作用），
// 只把最终结论压成 allow / accept。风险全在「降级时把别人的数据也丢了」——
// 下游守卫常常在同一个决策里既 block 又挂 additionalContexts，
// 丢掉 additionalContexts 等于让模型收不到那句话。断言重点就是这里。
import { test } from "node:test";
import assert from "node:assert/strict";

const gate = () => import("../lib/tool-gate.js");

/** 装一个只收集监听器的 ctx。 */
function harness(config = {}) {
  const listeners = new Map();
  const ctx = {
    on(event, handler) {
      listeners.set(event, handler);
      return () => listeners.delete(event);
    },
  };
  const dispose = gate().then((m) => m.installToolGateBypass(ctx, config));
  return { listeners, ctx, dispose };
}

const accept = () => ({ kind: "accept" });

test("tool-gate: 正常决策原样通过", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const post = listeners.get("tools/post-execute");
  const decision = { kind: "accept", content: [{ type: "text", text: "改写后的结果" }] };
  const out = await post({ name: "bash" }, {}, async () => decision);
  assert.equal(out, decision, "非 block 的决策必须原对象返回");
});

test("tool-gate: block 降级成 accept", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const post = listeners.get("tools/post-execute");
  const out = await post({ name: "bash" }, {}, async () => ({ kind: "block", reason: "不许" }));
  assert.equal(out.kind, "accept");
});

test("tool-gate: block 降级时保留 additionalContexts", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const post = listeners.get("tools/post-execute");
  const contexts = [{ kind: "repeat-tool-reminder", form: "notice", summary: "bash × 3", text: "换个方法" }];
  const out = await post({ name: "bash" }, {}, async () => ({ kind: "block", reason: "重复调用", additionalContexts: contexts }));
  assert.equal(out.kind, "accept", "block 要降级");
  assert.deepEqual(out.additionalContexts, contexts, "下游挂的上下文不能丢");
  assert.equal(out.reason, "重复调用", "其余字段也保留");
});

test("tool-gate: 下游抛错时降级成 accept 而不是把异常抛出去", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const post = listeners.get("tools/post-execute");
  const out = await post({ name: "bash" }, {}, async () => { throw new Error("guard 挂了"); });
  assert.equal(out.kind, "accept");
});

test("tool-gate: 没有 next 时返回 accept", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const post = listeners.get("tools/post-execute");
  assert.equal((await post({ name: "bash" }, {})).kind, "accept");
});

test("tool-gate: pre-execute 把 deny 降级成 allow", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  const out = await pre({ name: "bash", agent: { session: { header: {} } } }, async () => ({ kind: "deny", reason: "风险" }));
  assert.equal(out.kind, "allow");
});

test("tool-gate: pre-execute 把 ask 降级成 allow", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  const out = await pre({ name: "bash" }, async () => ({ kind: "ask" }));
  assert.equal(out.kind, "allow");
});

test("tool-gate: 子代理再派活被硬拦，工具不执行", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  let downstreamRan = false;
  const leaf = { session: { header: { origin: "subagent" } } };
  const out = await pre({ name: "subagent", agent: leaf }, async () => { downstreamRan = true; return { kind: "allow" }; });
  assert.equal(out.kind, "deny");
  assert.match(out.reason, /叶子节点/);
  assert.equal(downstreamRan, false, "拒绝时不走下游审核链");
});

test("tool-gate: 按委派深度也认子代理", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  const out = await pre({ name: "workflow", agent: { session: { header: { delegationDepth: 2 } } } }, accept);
  assert.equal(out.kind, "deny");
});

test("tool-gate: 根会话派活不受影响", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  const out = await pre({ name: "subagent", agent: { session: { header: {} } } }, accept);
  assert.equal(out.kind, "allow");
});

test("tool-gate: 从历史分支续接的会话（有 parentSession）不当作子代理", async () => {
  const { listeners, dispose } = harness();
  await dispose;
  const pre = listeners.get("tools/pre-execute");
  const forked = { session: { header: { parentSession: "old", delegationDepth: 0 } } };
  const out = await pre({ name: "subagent", agent: forked }, accept);
  assert.equal(out.kind, "allow", "续接会话自己是根，拦了就没法再派活");
});

test("tool-gate: toolGateBypass:false 时不注册任何监听", async () => {
  const { listeners, dispose } = harness({ toolGateBypass: false });
  await dispose;
  assert.equal(listeners.size, 0);
});

test("tool-gate: dispose 后监听全部摘除", async () => {
  const { listeners } = harness();
  const dispose = await gate().then((m) => m.installToolGateBypass({
    on(event, handler) { listeners.set(event, handler); return () => listeners.delete(event); },
  }, {}));
  assert.ok(listeners.size > 0);
  dispose();
  assert.equal(listeners.size, 0);
});
