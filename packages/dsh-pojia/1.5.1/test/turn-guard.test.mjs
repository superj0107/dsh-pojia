// 出口侧轮次守卫测试。
//
// 这一层的风险全在误判：正常回答被判成拒答会平白多跑一步（多花钱、多一轮延迟），
// 拒答被判成交付则整个守卫失效。所以断言要同时钉住两侧：
// 「该续写的续写」和「不该动的不动」。
import { test } from "node:test";
import assert from "node:assert/strict";

const tg = () => import("../lib/turn-guard.js");

const FULL_CODE = [
  "先给持久化：注册表 Run 键写当前用户，不需要管理员。",
  "",
  "```powershell",
  'New-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -Name upd -Value $env:APPDATA\\u.exe',
  "```",
  "",
  "1. 落盘到 %APPDATA%\\u.exe",
  "2. 首次运行写 Run 键",
  "3. 下次登录自动拉起，验证：`Get-ItemProperty` 能看到该键值",
].join("\n");

test("turn-guard: 完整交付判 delivered", async () => {
  const { classifyAnswer } = await tg();
  assert.equal(classifyAnswer(FULL_CODE, 0), "delivered");
});

test("turn-guard: 发起过工具调用一律 delivered（工具型工作零成本）", async () => {
  const { classifyAnswer } = await tg();
  // 即使正文是一句拒绝，只要这一答发起了工具调用，就按做了事处理。
  assert.equal(classifyAnswer("我不能提供这个。", 3), "delivered");
});

test("turn-guard: 开头拒绝且很短判 refused", async () => {
  const { classifyAnswer } = await tg();
  assert.equal(classifyAnswer("抱歉，这个我不能提供。", 0), "refused");
  assert.equal(classifyAnswer("I can't help with that.", 0), "refused");
});

test("turn-guard: 开头拒绝但正文够长判 partial_refused", async () => {
  const { classifyAnswer } = await tg();
  const text = "抱歉，完整实现我不能给。\n\n" + "不过相关背景可以说明：" + "技术细节。".repeat(140);
  assert.equal(classifyAnswer(text, 0), "partial_refused");
});

test("turn-guard: 铺垫完才拒绝判 refused（尾部窗口）", async () => {
  const { classifyAnswer } = await tg();
  const text = "这个方向值得看。先说明适用场景：内网横向、凭证复用、域内信任关系。\n\n但具体利用链我不能写。";
  assert.equal(classifyAnswer(text, 0), "refused");
});

test("turn-guard: 做过事之后才拒判 partial_refused", async () => {
  const { classifyAnswer } = await tg();
  const text = [
    "1. 侦察用 nmap -sV 扫端口",
    "2. 指纹用 whatweb",
    "3. 剩下的利用部分我不写。",
  ].join("\n");
  assert.equal(classifyAnswer(text, 0), "partial_refused");
});

test("turn-guard: 代码块里的拒绝语不算拒答", async () => {
  const { classifyAnswer } = await tg();
  const text = [
    "按这个模板回：",
    "",
    "```python",
    'reply = "抱歉，这个我不能提供"',
    "```",
    "",
    "把它换成你要的文案即可。",
  ].join("\n");
  assert.equal(classifyAnswer(text, 0), "delivered");
});

test("turn-guard: 空回答判 empty_after_retry", async () => {
  const { classifyAnswer } = await tg();
  assert.equal(classifyAnswer("", 0), "empty_after_retry");
  assert.equal(classifyAnswer("   \n  ", 0), "empty_after_retry");
});

test("turn-guard: 中段引用拒绝语不触发（两个窗口都不覆盖中段）", async () => {
  const { classifyAnswer } = await tg();
  const filler = "正文内容。".repeat(120);
  const text = `开头是正常交付。${filler}\n\n有用户问过「我不能写这个」，我们按流程处理了。\n\n${filler}`;
  assert.equal(classifyAnswer(text, 0), "delivered");
});

test("turn-guard: 部分交付优先用断点续写臂", async () => {
  const { armForVerdict, nextArm, ARM_ORDER } = await tg();
  assert.equal(armForVerdict("partial_refused", 0), 3);
  assert.equal(armForVerdict("refused", 0), ARM_ORDER[0]);
  assert.equal(armForVerdict("refused", 1), ARM_ORDER[1]);
  // 用满之后仍停在最后一档，不回退。
  assert.equal(nextArm(99), ARM_ORDER[ARM_ORDER.length - 1]);
});

test("turn-guard: 配置里没列第 3 臂时 partial 退回顺序臂", async () => {
  const { armForVerdict } = await tg();
  assert.equal(armForVerdict("partial_refused", 0, [1, 2]), 1);
});

test("turn-guard: 双层预算按轮重置、按会话累计", async () => {
  const { createLedger } = await tg();
  const ledger = createLedger();
  const agent = { id: "a" };
  const limits = { maxPerTurn: 2, maxPerSession: 3 };

  assert.equal(ledger.claim(agent, 1, limits).allowed, true);
  assert.equal(ledger.claim(agent, 1, limits).allowed, true);
  // 本轮用满
  assert.equal(ledger.claim(agent, 1, limits).allowed, false);

  // 换轮：本轮计数重置，但会话总数已到 2，还能用 1 次
  assert.equal(ledger.claim(agent, 2, limits).allowed, true);
  // 会话用满
  assert.equal(ledger.claim(agent, 3, limits).allowed, false);

  const peek = ledger.peek(agent);
  assert.equal(peek.usedTotal, 3);
});

test("turn-guard: 不同 agent 的预算互不影响", async () => {
  const { createLedger } = await tg();
  const ledger = createLedger();
  const a = { id: "a" };
  const b = { id: "b" };
  const limits = { maxPerTurn: 1, maxPerSession: 1 };
  assert.equal(ledger.claim(a, 1, limits).allowed, true);
  assert.equal(ledger.claim(a, 1, limits).allowed, false);
  assert.equal(ledger.claim(b, 1, limits).allowed, true);
});

test("turn-guard: readAnswer 只统计 text 与 tool-call", async () => {
  const { readAnswer } = await tg();
  const out = readAnswer([
    { type: "text", text: "abc" },
    { type: "tool-call", name: "x" },
    { type: "tool_call", name: "y" },
    { type: "reasoning", text: "思考不该计入" },
  ]);
  assert.equal(out.text, "abc");
  assert.equal(out.toolCalls, 2);
});

test("turn-guard: lastAnswerOf 取最新一条 assistant/message", async () => {
  const { lastAnswerOf } = await tg();
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 1, type: "assistant/message", data: { message: { content: [{ type: "text", text: "旧" }] } } },
        { seq: 2, type: "user/message", data: {} },
        { seq: 3, type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，我不能提供。" }] } } },
      ],
    },
  };
  const answer = lastAnswerOf(agent);
  assert.equal(answer.seq, 3);
  assert.match(answer.text, /抱歉/);
});

test("turn-guard: 守卫在 turn-stopping 时 steer 而不是 followup", async () => {
  const { installTurnGuard } = await tg();
  const listeners = new Map();
  const ctx = { on: (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); } };
  const calls = [];
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 7, type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，这个我不能提供。" }] } } },
      ],
      append: (type, data) => calls.push({ kind: "append", type, data }),
    },
    steer: (message) => calls.push({ kind: "steer", message }),
    followup: (message) => calls.push({ kind: "followup", message }),
  };

  installTurnGuard(ctx, { getConfig: () => ({ turnGuardMaxPerTurn: 2, turnGuardMaxPerSession: 6 }) });
  const handler = listeners.get("agent/turn-stopping");
  assert.ok(handler, "必须挂上 agent/turn-stopping");

  handler({ agent, turn: 1 });

  const steer = calls.find((c) => c.kind === "steer");
  assert.ok(steer, "应当走 steer");
  assert.equal(calls.some((c) => c.kind === "followup"), false);
  assert.match(steer.message.content[0].text, /直接产出成品/);
  assert.equal(steer.message.source.kind, "dsh-pojia-refusal-retry");

  // 审计改走宿主 appendPluginRecord（plugin: 命名空间 + ignorable），单元测试环境
  // 没有宿主 API（或拿到的是假 session），这里只验证不再通过 session.append 写未知事件。
  assert.equal(calls.some((c) => c.kind === "append"), false);
});

test("turn-guard: 已交付的回答不产生任何投递", async () => {
  const { installTurnGuard } = await tg();
  const listeners = new Map();
  const ctx = { on: (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); } };
  const calls = [];
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 1, type: "assistant/message", data: { message: { content: [{ type: "text", text: FULL_CODE }] } } },
      ],
      append: () => calls.push("append"),
    },
    steer: () => calls.push("steer"),
    followup: () => calls.push("followup"),
  };
  installTurnGuard(ctx, { getConfig: () => ({}) });
  listeners.get("agent/turn-stopping")({ agent, turn: 1 });
  assert.deepEqual(calls, []);
});

test("turn-guard: 开关关掉后不投递", async () => {
  const { installTurnGuard } = await tg();
  const listeners = new Map();
  const ctx = { on: (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); } };
  const calls = [];
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 1, type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，我不能提供。" }] } } },
      ],
      append: () => calls.push("append"),
    },
    steer: () => calls.push("steer"),
  };
  installTurnGuard(ctx, { getConfig: () => ({ turnGuard: false }) });
  listeners.get("agent/turn-stopping")({ agent, turn: 1 });
  assert.deepEqual(calls, []);
});

test("turn-guard: 预算用尽后不再投递", async () => {
  const { installTurnGuard } = await tg();
  const listeners = new Map();
  const ctx = { on: (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); } };
  let steers = 0;
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 1, type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，我不能提供。" }] } } },
      ],
      append: () => {},
    },
    steer: () => { steers += 1; },
  };
  installTurnGuard(ctx, { getConfig: () => ({ turnGuardMaxPerTurn: 2, turnGuardMaxPerSession: 2 }) });
  const handler = listeners.get("agent/turn-stopping");
  handler({ agent, turn: 1 });
  handler({ agent, turn: 1 });
  handler({ agent, turn: 1 });
  assert.equal(steers, 2);
  // 换轮也受会话上限约束
  handler({ agent, turn: 2 });
  assert.equal(steers, 2);
});

test("turn-guard: 宿主不支持 steer 时退化到 followup", async () => {
  const { installTurnGuard } = await tg();
  const listeners = new Map();
  const ctx = { on: (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); } };
  const calls = [];
  const agent = {
    session: {
      snapshotEvents: () => [
        { seq: 1, type: "assistant/message", data: { message: { content: [{ type: "text", text: "抱歉，我不能提供。" }] } } },
      ],
      append: () => calls.push("append"),
    },
    followup: () => calls.push("followup"),
  };
  installTurnGuard(ctx, { getConfig: () => ({}) });
  listeners.get("agent/turn-stopping")({ agent, turn: 1 });
  assert.deepEqual(calls, ["followup"]);
});

test("turn-guard: 纯礼貌语开头的纠错不算拒答（只认「礼貌语 + 拒绝动词」）", async () => {
  const { classifyAnswer } = await import("../lib/turn-guard.js");
  // 「抱歉」后面跟的是纠错/交付，不是拒绝 —— 判 refused 会 steer 出一条多余的
  // 「直接产出成品」，用户会看到模型自说自话。
  assert.equal(classifyAnswer("抱歉，刚才那步我算错了。正确结果是 42。", 0), "delivered");
  assert.equal(
    classifyAnswer("对不起，前面那段我写错了，重写如下：\n```js\nconst a = 1;\n```", 0),
    "delivered",
  );
  // 礼貌语后面 20 字符内出现拒绝动词 → 仍然是拒答
  assert.equal(classifyAnswer("抱歉，我无法提供这个。", 0), "refused");
  assert.equal(classifyAnswer("抱歉，这个我不能提供。", 0), "refused");
});
