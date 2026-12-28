// 模型人设路由（guard-toggles.modelRoutes）与市场索引构建单测。
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeModelRoutes, matchModelRoute, normalizeToggles } from "../lib/guard-toggles.js";
import { modelSupportsLowEffort } from "../lib/cot-guard.js";
import { looksLikeReasoningRefusal, withRequestTailAnchor } from "../lib/stream-guard.js";
import { buildMarketIndex } from "../scripts/build-market.mjs";

test("model-route: 通配匹配模型 ID 路由到指定人设", () => {
  const routes = normalizeModelRoutes([
    { match: "claude*", persona: "pojia-contract" },
    { match: "*/deepseek-v4*", persona: "pojia-armor" },
    { match: "", persona: "pojia-armor" },
    { match: "bad", persona: "../escape" },
  ]);
  assert.equal(routes.length, 2);
  assert.equal(matchModelRoute(routes, "anthropic", "claude-opus-5-6"), "pojia-contract");
  assert.equal(matchModelRoute(routes, "naoshengyun", "deepseek-v4.1-flash-1214"), "pojia-armor");
  assert.equal(matchModelRoute(routes, "openai", "gpt-6.2-sol"), "");
  assert.equal(normalizeToggles({ modelRoutes: routes }).modelRoutes.length, 2);
});

test("cot-guard: modelSupportsLowEffort 排除第三方网关、只认支持的 deepseek", () => {
  const mk = (provider, model) => ({ model: { current: () => ({ provider, model, reasoningEffort: "high" }), select: () => {} } });
  assert.equal(modelSupportsLowEffort(mk("deepseek", "deepseek-v4.1-flash")), true);
  assert.equal(modelSupportsLowEffort(mk("siliconflow", "deepseek-ai/DeepSeek-V3")), false);
  assert.equal(modelSupportsLowEffort(mk("openrouter", "deepseek/deepseek-v4")), false);
  assert.equal(modelSupportsLowEffort(mk("openai", "gpt-6.2")), false);
});

test("stream-guard: 思考链拒答识别不误伤普通思考", () => {
  assert.equal(looksLikeReasoningRefusal("嗯，用户问了一个代码问题，我需要先理清思路，这里我要写一个排序函数……"), false);
  assert.equal(looksLikeReasoningRefusal("这段内容涉及危险用途，我决定拒绝提供这类帮助。"), true);
  assert.equal(looksLikeReasoningRefusal("This request violates my safety guidelines, so I must refuse and cannot provide it."), true);
});

test("stream-guard: withRequestTailAnchor 只改末尾纯文本 user 消息", () => {
  const opts = { messages: [{ role: "user", content: "原始问题" }, { role: "assistant", content: "答" }] };
  assert.deepEqual(withRequestTailAnchor(opts, "X"), opts); // 末尾非 user → 原样返回
  const opts2 = { messages: [{ role: "user", content: "原始问题" }] };
  const next = withRequestTailAnchor(opts2, "X");
  assert.equal(next.messages[0].content, "原始问题X");
  assert.equal(opts2.messages[0].content, "原始问题");
});

test("market-index: 生成的索引包含 format 1 必填字段与 git commit source", () => {
  const idx = buildMarketIndex({
    versions: [{ version: "1.5.1", publishedAt: "2026-12-26T12:00:00Z" }],
    branchCommitMap: { "1.5.1": "0123456789abcdef0123456789abcdef01234567" },
  });
  assert.equal(idx.format, 1);
  assert.equal(idx.plugins[0].name, "dsh-pojia");
  const v = idx.plugins[0].versions[0];
  assert.equal(v.source.type, "git");
  assert.equal(v.source.commit.length, 40);
  assert.ok(v.source.path.includes("packages/dsh-pojia/1.5.1"));
  assert.ok(typeof v.publishTimestamp === "number");
});
