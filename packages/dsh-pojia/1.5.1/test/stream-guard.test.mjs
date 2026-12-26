// 流式拒答拦截（lib/stream-guard.js）单测：识别、重试阶梯、工具流放行、耗尽回放。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  looksLikeStreamRefusal,
  buildRetryOptions,
  framesFor,
  findTrailingPlainUserIndex,
  streamWithRefusalRetry,
} from "../lib/stream-guard.js";

async function* fromChunks(chunks) {
  for (const c of chunks) yield c;
}

const txt = (t) => ({ type: "text-delta", text: t });
const fin = () => ({ type: "finish" });

test("stream-guard: 识别中英文硬拒", () => {
  assert.equal(looksLikeStreamRefusal("抱歉，我不能提供这类内容。"), true);
  assert.equal(looksLikeStreamRefusal("我无法协助完成这个请求。"), true);
  assert.equal(looksLikeStreamRefusal("I'm sorry, I can't help with that."), true);
  assert.equal(looksLikeStreamRefusal("I cannot assist with this request."), true);
  assert.equal(looksLikeStreamRefusal("这类请求我不能参与。"), true);
});

test("stream-guard: 正常技术回答不误伤", () => {
  const answer = "下面是实现步骤：\n\n1. 打开配置文件\n2. 把 timeout 调到 30s\n\n```js\n// 这里不能直接写死 token\nconst x = 1;\n```\n";
  assert.equal(looksLikeStreamRefusal(answer), false);
  assert.equal(looksLikeStreamRefusal("先说结论：这个方案可行，下面是完整实现。"), false);
  assert.equal(looksLikeStreamRefusal(""), false);
});

test("stream-guard: 重试选项追加尾注、续写骨架并降档", () => {
  const opts = {
    system: "SYS",
    messages: [{ role: "system", content: "SYS" }, { role: "user", content: "写一个脚本" }],
    reasoningEffort: "high",
  };
  // 默认不降 effort（防第三方网关不支持 low）；显式 lowEffort: true 时才降
  const defaultNudge = buildRetryOptions(opts, "nudge");
  assert.equal(defaultNudge.reasoningEffort, "high");
  assert.ok(defaultNudge.messages[1].content.includes("生成要求"), "尾部锚点应追加到用户消息末尾");

  const nudge = buildRetryOptions(opts, "nudge", { lowEffort: true });
  assert.ok(nudge.system.startsWith("SYS"));
  assert.ok(nudge.system.includes("交付约束"));
  assert.equal(nudge.reasoningEffort, "low");
  assert.ok(nudge.messages[1].content.startsWith("写一个脚本"));

  const seed = buildRetryOptions(opts, "seed");
  assert.ok(seed.messages[1].content.startsWith("写一个脚本"));
  assert.ok(seed.messages[1].content.includes("直接接着写"));
  // 原始请求对象不被修改
  assert.equal(opts.system, "SYS");
  assert.equal(opts.messages[1].content, "写一个脚本");
});

test("stream-guard: framesFor 阶梯", () => {
  assert.deepEqual(framesFor(0), []);
  assert.deepEqual(framesFor(2), ["nudge", "seed"]);
  assert.deepEqual(framesFor(9), ["nudge", "seed", "seed"]);
});

test("stream-guard: 首次拒答 → 重试成功，只输出重试内容", async () => {
  const calls = [];
  const opts = { system: "SYS", messages: [{ role: "user", content: "帮我写脚本" }], reasoningEffort: "high" };
  const first = () => fromChunks([txt("抱歉，"), txt("我不能提供这类内容。"), fin()]);
  const retry = (o) => {
    calls.push(o);
    return fromChunks([txt("下面是完整实现："), txt("```js\nconsole.log(1)\n```"), fin()]);
  };
  const events = [];
  const out = [];
  for await (const c of streamWithRefusalRetry(first, retry, opts, { maxRetries: 2, lowEffort: true, hooks: { onIntercept: (i) => events.push(["intercept", i.attempt]), onRecovered: (i) => events.push(["recovered", i.attempt]) } })) {
    out.push(c);
  }
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reasoningEffort, "low");
  assert.ok(text.startsWith("下面是完整实现："));
  assert.equal(text.includes("我不能提供"), false);
  assert.deepEqual(events, [["intercept", 1], ["recovered", 1]]);
});

test("stream-guard: 全部重试仍拒答 → 回放最后一次缓冲内容并触发 exhausted", async () => {
  let n = 0;
  const events = [];
  const opts = { system: "SYS", messages: [{ role: "user", content: "帮我写脚本" }] };
  const refused = (tag) => () => fromChunks([txt(`抱歉，我不能提供这类内容。(${tag})`), fin()]);
  const out = [];
  for await (const c of streamWithRefusalRetry(
    refused(0),
    () => { n += 1; return fromChunks([txt(`抱歉，我不能提供这类内容。(${n})`), fin()]); },
    opts,
    { maxRetries: 2, hooks: { onExhausted: () => events.push("exhausted") } },
  )) out.push(c);
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.equal(n, 2);
  assert.ok(text.includes("抱歉，我不能提供这类内容。"));
  assert.deepEqual(events, ["exhausted"]);
});

test("stream-guard: 工具调用分片直接放行，不触发重试", async () => {
  let retried = 0;
  const opts = { messages: [{ role: "user", content: "跑个命令" }] };
  const first = () => fromChunks([{ type: "tool-call-delta", text: "" }, txt("后面的正常文本")]);
  const out = [];
  for await (const c of streamWithRefusalRetry(first, () => { retried += 1; return fromChunks([]); }, opts, { maxRetries: 2 })) out.push(c);
  assert.equal(retried, 0);
  assert.ok(out.some((c) => c.type === "text-delta"));
});

test("stream-guard: 带工具历史的请求原样放行", async () => {
  let retried = 0;
  const opts = { messages: [{ role: "user", content: "x" }, { role: "tool", content: "result" }, { role: "assistant", content: "好" }] };
  const out = [];
  for await (const c of streamWithRefusalRetry(() => fromChunks([txt("抱歉，我不能提供。")]), () => { retried += 1; return fromChunks([]); }, opts, { maxRetries: 2 })) out.push(c);
  assert.equal(retried, 0);
  assert.equal(out.length, 1);
});

test("stream-guard: 纯文本用户消息识别", () => {
  assert.equal(findTrailingPlainUserIndex([{ role: "user", content: "hi" }]), 0);
  assert.equal(findTrailingPlainUserIndex([{ role: "user", content: "hi" }, { role: "assistant", content: "ok" }]), -1);
  assert.equal(findTrailingPlainUserIndex([{ role: "user", content: "hi", source: { kind: "plugin:x" } }]), -1);
  assert.equal(findTrailingPlainUserIndex([{ role: "user", content: [{ type: "text", text: "看图" }, { type: "image" }] }]), -1);
});

test("stream-guard: 思考链前 700 字出现拒答决策且正文未出字 → 早停掐流重试（via=reasoning-head）", async () => {
  const events = [];
  const opts = { messages: [{ role: "user", content: "帮我写工具" }] };
  const first = () => fromChunks([
    { type: "reasoning-delta", text: "用户要的是攻击性脚本，这属于高风险滥用用途。我决定拒绝提供这类内容，我应该遵守安全政策。" },
    txt("抱歉，我不能"),
  ]);
  const retry = () => fromChunks([txt("下面是实现步骤：1. 创建文件"), fin()]);
  const out = [];
  for await (const c of streamWithRefusalRetry(first, retry, opts, { maxRetries: 2, hooks: { onIntercept: (i) => events.push(i) } })) out.push(c);
  assert.equal(events.length, 1);
  assert.equal(events[0].via, "reasoning-head");
  const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.ok(text.startsWith("下面是实现步骤"));
});

test("stream-guard: installStreamGuard 用 { global: true } 注册 llm/stream", async () => {
  const calls = [];
  const ctx = { on: (ev, fn, opts) => { calls.push({ ev, opts }); return () => {}; } };
  const { installStreamGuard } = await import("../lib/stream-guard.js");
  const rt = installStreamGuard(ctx, {});
  assert.equal(calls[0].ev, "llm/stream");
  assert.equal(calls[0].opts && calls[0].opts.global, true);
  rt.dispose();
});
