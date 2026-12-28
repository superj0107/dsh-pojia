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
