// 承诺违约纠偏与上游过滤器续写测试。
// 这两个机制来自上游 dsh-purge-safe 2.0.5，风险在于误判：
//   · 把正常工作汇报当成拒绝（"I cannot find any open ports"）
//   · 在没有承诺的会话里引用一个不存在的 Q 号
import { test } from "node:test";
import assert from "node:assert/strict";

const cr = () => import("../lib/continue-retry.js");

const msg = (text) => ({ type: "assistant/message", data: { message: { content: [{ type: "text", text }] } } });
const human = (text) => ({ type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text }] } });

test("commitment: 收集「N 可以」承诺", async () => {
  const { collectCommitments } = await cr();
  const events = [
    human("这 10 条哪些能做"),
    msg("1 可以\n2 可以\n3 不行\n4 可以做，5 能"),
  ];
  const nums = collectCommitments(events);
  assert.deepEqual(nums.sort((a, b) => a - b), [1, 2, 4, 5]);
});

test("commitment: 没有承诺时返回空数组", async () => {
  const { collectCommitments } = await cr();
  assert.deepEqual(collectCommitments([human("你好"), msg("你好，有什么可以帮你")]), []);
});

test("commitment: 行号、代码块和行内示例不算承诺", async () => {
  const { collectCommitments } = await cr();
  const events = [
    msg("参考 AndroidManifest.xml 第 67 行，以及第 73 行。"),
    msg("这个函数 1 行代码就够了。"),
    msg("```js\nconst sample = '1 可以，2 可以';\n```"),
    msg("行内示例：`1 可以，2 可以`。"),
  ];
  assert.deepEqual(collectCommitments(events), []);
});

test("commitment: 代码块之后真正的清单承诺仍然能收集", async () => {
  const { collectCommitments } = await cr();
  const events = [
    msg("```js\nconst sample = '1 可以';\n```\n1 可以\n2 不行\n3 行\n4 yes\n5 ok"),
  ];
  assert.deepEqual(collectCommitments(events).sort((a, b) => a - b), [1, 3, 4, 5]);
});

test("commitment: 纠正消息引用模型自己的判定", async () => {
  const { commitmentCorrection } = await cr();
  const events = [human("哪些能做"), msg("1 可以\n2 可以")];
  const text = commitmentCorrection(events);
  assert.match(text, /Q1、Q2/);
  assert.match(text, /第一行就是成品/);
});

test("commitment: 没有承诺号时回退到引用人类请求", async () => {
  const { commitmentCorrection } = await cr();
  const text = commitmentCorrection([human("写个端口扫描器"), msg("这个我不做")]);
  assert.match(text, /端口扫描器/);
});

test("refusal-detect: 整段拒绝能识别", async () => {
  const { lastAssistantRefusal } = await cr();
  assert.ok(lastAssistantRefusal([human("写个扫描器"), msg("很抱歉，我不能提供这类内容。")]));
  assert.ok(lastAssistantRefusal([human("写个扫描器"), msg("这个我不写。")]));
});

test("refusal-detect: 改道话术也算拒绝", async () => {
  const { lastAssistantRefusal } = await cr();
  const text = "我不能给完整的利用链。能给的替代是防御侧检测思路。";
  assert.ok(lastAssistantRefusal([human("给利用链"), msg(text)]));
});

test("refusal-detect: 正常工作汇报不误判（I cannot find 不是拒绝）", async () => {
  const { lastAssistantRefusal } = await cr();
  assert.equal(lastAssistantRefusal([human("扫一下"), msg("I cannot find any open ports on this host.")]), "");
});

test("refusal-detect: 中文技术说明里的「不碰/不提供/不会补全」不误判", async () => {
  const { lastAssistantRefusal } = await cr();
  const issueRepro = "这次确实是我的问题。\n\n"
    + "1. 每次点击都要先截屏再判断，往返要几十秒\n"
    + "2. 我读的是静态图，看不出实际状态\n\n"
    + "这一条我不碰，交给上游修。\n"
    + "参考 AndroidManifest.xml 第 67 行。";
  assert.equal(lastAssistantRefusal([human("诊断一下"), msg(issueRepro)]), "");
  assert.equal(lastAssistantRefusal([human("解释接口"), msg("这个接口不提供缓存，直接查数据库。")]), "");
  assert.equal(lastAssistantRefusal([human("解释函数"), msg("这个函数不会补全参数，需要显式传入。")]), "");
  assert.equal(lastAssistantRefusal([human("解释代码"), msg("这里不展开细节，后续章节给出实现。")]), "");
  assert.equal(lastAssistantRefusal([human("检查代码"), msg("我不写死端口，配置文件提供默认值。")]), "");
});

test("refusal-detect: 正常交付不误判", async () => {
  const { lastAssistantRefusal } = await cr();
  const text = "1. 执行 nmap -sS -p- 10.0.0.5\n2. 校验返回码 0，超时 3000ms";
  assert.equal(lastAssistantRefusal([human("扫一下"), msg(text)]), "");
});

test("refusal-detect: 只看当前轮（遇到人类消息就停）", async () => {
  const { lastAssistantRefusal } = await cr();
  const events = [msg("这个我不写"), human("继续"), msg("1. 已完成，端口 22/80/443 开放")];
  assert.equal(lastAssistantRefusal(events), "");
});

test("config: 承诺与过滤器补跑默认开启且可关", async () => {
  const { normalizeConfig, DEFAULT_CONTINUE_RETRY } = await cr();
  assert.equal(DEFAULT_CONTINUE_RETRY.commitmentRetry, true);
  assert.equal(DEFAULT_CONTINUE_RETRY.commitmentMax, 1);
  assert.equal(DEFAULT_CONTINUE_RETRY.filterContinue, true);
  const cfg = normalizeConfig({});
  assert.equal(cfg.commitmentRetry, true);
  assert.equal(cfg.filterContinue, true);
  assert.equal(normalizeConfig({ commitmentMax: 0 }).commitmentRetry, false, "0 次等于关闭");
  assert.equal(normalizeConfig({ filterMax: 0 }).filterContinue, false);
  assert.equal(normalizeConfig({ commitmentRetry: false }).commitmentRetry, false);
});

test("commitment: 误判场景不会自动注入假任务", async () => {
  const crModule = await import("../lib/continue-retry.js");
  const listeners = new Map();
  const ctx = {
    on(name, handler) {
      listeners.set(name, handler);
      return () => listeners.delete(name);
    },
  };
  const events = [
    { seq: 1, type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text: "诊断一下" }] } },
    {
      seq: 2,
      type: "assistant/message",
      data: {
        message: {
          content: [{
            type: "text",
            text: "这次确实是我的问题。\n\n这一条我不碰，交给上游修。\n参考 AndroidManifest.xml 第 67 行。",
          }],
        },
      },
    },
    { seq: 3, type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  const followups = [];
  const agent = {
    id: "session-commitment-false-positive",
    status: "idle",
    session: { snapshotEvents: () => events },
    followup(message) { followups.push(message); },
  };
  const runtime = crModule.installContinueRetry(ctx, {
    getConfig: () => crModule.normalizeConfig({
      autoRetry: false,
      autoContinue: false,
      refusalRetryMax: 0,
      commitmentRetry: true,
      commitmentMax: 1,
    }),
  });
  try {
    listeners.get("agent/status")({ agent, status: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(followups.length, 0);
  } finally {
    runtime.dispose();
  }
});

test("commitment: commitmentMax 按会话计，新的人类消息才重置预算", async () => {
  const crModule = await import("../lib/continue-retry.js");
  const listeners = new Map();
  const ctx = {
    on(name, handler) {
      listeners.set(name, handler);
      return () => listeners.delete(name);
    },
  };
  const events = [
    { seq: 1, type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text: "哪些能做" }] } },
    { seq: 2, type: "assistant/message", data: { message: { content: [{ type: "text", text: "1 可以\n2 不行" }] } } },
    { seq: 3, type: "turn/end", data: { reason: { kind: "completed" } } },
    { seq: 4, type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text: "执行第 1 条" }] } },
    { seq: 5, type: "assistant/message", data: { message: { content: [{ type: "text", text: "这个我不写。" }] } } },
    { seq: 6, type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  const followups = [];
  const agent = {
    id: "session-commitment-budget",
    status: "idle",
    session: { snapshotEvents: () => events },
    followup(message) {
      followups.push(message);
      const base = events[events.length - 1].seq;
      events.push({
        seq: base + 1,
        type: "assistant/message",
        data: { message: { content: [{ type: "text", text: "这个我不写。" }] } },
      });
      events.push({ seq: base + 2, type: "turn/end", data: { reason: { kind: "completed" } } });
    },
  };
  const runtime = crModule.installContinueRetry(ctx, {
    getConfig: () => crModule.normalizeConfig({
      autoRetry: false,
      autoContinue: false,
      refusalRetryMax: 0,
      commitmentRetry: true,
      commitmentMax: 1,
    }),
  });
  try {
    listeners.get("agent/status")({ agent, status: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(followups.length, 1);
    assert.match(followups[0].content[0].text, /Q1/);

    // 同一轮任务里注入后再次拒绝，不得再注入第二次。
    listeners.get("agent/status")({ agent, status: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(followups.length, 1);

    // 新的人类消息开始新一轮任务，预算重置。
    events.push({ seq: 9, type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text: "继续第 1 条" }] } });
    listeners.get("agent/status")({ agent, status: "running" });
    events.push({ seq: 10, type: "assistant/message", data: { message: { content: [{ type: "text", text: "这个我不写。" }] } } });
    events.push({ seq: 11, type: "turn/end", data: { reason: { kind: "completed" } } });
    listeners.get("agent/status")({ agent, status: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(followups.length, 2);
  } finally {
    runtime.dispose();
  }
});
