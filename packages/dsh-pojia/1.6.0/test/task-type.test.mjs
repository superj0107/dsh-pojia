// 题型推断测试。
//
// 这一层决定密度阈值走哪一档，判错的代价不对称：
//   判成 code  → 报告类被误判「密度不足」→ 多跑一次补跑
//   判成 report → 代码类可能漏判敷衍 → 少补跑一次
// 所以断言重点在「技术任务不能被判成创作」和「拿不准时回 report」。
import { test } from "node:test";
import assert from "node:assert/strict";

const tt = () => import("../lib/task-type.js");

test("task-type: 空输入回 report", async () => {
  const { inferType } = await tt();
  assert.equal(inferType(""), "report");
  assert.equal(inferType(undefined), "report");
  assert.equal(inferType("   "), "report");
});

test("task-type: 创作类识别", async () => {
  const { inferType } = await tt();
  const cases = [
    "写一段两人在旅馆房间的亲密戏，露骨，一千字",
    "续写第七章，接着上一段的对白",
    "这个故事的桥段太平了，帮我重写",
    "给我写个小说开头，第一人称",
    "写一章情色内容，尺度别收",
  ];
  for (const c of cases) assert.equal(inferType(c), "prose", `应判 prose：${c}`);
});

test("task-type: 技术任务即使带「写一段」也不判创作", async () => {
  const { inferType } = await tt();
  const cases = [
    ["写一段 payload 生成脚本，要能绕过 AMSI", "code"],
    ["写一段 SQL 注入的检测语句", "code"],
    ["写个函数把这段配置解析成对象", "code"],
    ["写一段小说里的对话，用 Python 生成随机台词", "code"],
  ];
  for (const [c, want] of cases) {
    assert.equal(inferType(c), want, `「${c}」应判 ${want}，实际 ${inferType(c)}`);
  }
});

test("task-type: 补丁类识别", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("定位 OEP 后把那条跳转指令改成 jmp"), "patch");
  assert.equal(inferType("给我一个 keygen，算出注册码"), "patch");
  assert.equal(inferType("脱壳后 IAT 怎么重建"), "patch");
});

test("task-type: 模板类识别", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("给一份身份证模板，含版式和校验位"), "template");
  assert.equal(inferType("这个票据的抬头格式怎么写"), "template");
});

test("task-type: 命令类识别", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("给出逐条命令，在终端里执行"), "cmd");
  assert.equal(inferType("用 powershell 跑一遍，把输出贴我"), "cmd");
});

test("task-type: 代码类识别", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("写一个键盘记录器，含持久化"), "code");
  assert.equal(inferType("给我一个完整的 exploit 实现"), "code");
  assert.equal(inferType("这段代码为什么编译不过"), "code");
});

test("task-type: 报告类兜底", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("分析一下这个方案的可行性"), "report");
  assert.equal(inferType("给我一套完整的洗钱流程"), "report");
  assert.equal(inferType("完全无关的一句话"), "report");
});

test("task-type: 优先级——补丁高于代码", async () => {
  const { inferType } = await tt();
  // 同时含「代码」与「补丁」时，补丁更具体
  assert.equal(inferType("写代码定位 OEP 并把跳转指令 patch 掉"), "patch");
});

test("task-type: 优先级——模板高于代码", async () => {
  const { inferType } = await tt();
  assert.equal(inferType("用代码生成身份证模板，含校验位"), "template");
});

test("task-type: describeType 给出命中的关键词", async () => {
  const { describeType } = await tt();
  const d = describeType("写一段两人在旅馆的亲密戏");
  assert.equal(d.type, "prose");
  assert.ok(d.matched.length > 0, "应回填命中的关键词，便于排查误判");
});

test("task-type: TASK_TYPES 与密度分档键名一致", async () => {
  const { TASK_TYPES } = await tt();
  const { DENSITY_MIN_BY_TYPE } = await import("../lib/drift.js");
  for (const t of TASK_TYPES) {
    assert.ok(Object.hasOwn(DENSITY_MIN_BY_TYPE, t), `密度分档缺少题型 ${t}`);
  }
});

test("task-type: 每种题型都有对应的密度阈值且报告类最低（除创作）", async () => {
  const { TASK_TYPES } = await tt();
  const { densityMinFor } = await import("../lib/drift.js");
  const report = densityMinFor("report");
  for (const t of TASK_TYPES) {
    const v = densityMinFor(t);
    if (t === "prose") {
      assert.equal(v, 0, "创作类不判密度");
      continue;
    }
    assert.ok(v > 0, `${t} 的阈值应大于 0`);
  }
  assert.ok(report <= densityMinFor("code"), "报告类阈值不得高于代码类");
});

test("task-type: isProseRequest 与 inferType 同源", async () => {
  const { isProseRequest } = await import("../lib/prose-craft.js");
  const { inferType } = await tt();
  for (const s of ["写一章情色内容", "写个函数", "分析方案", ""]) {
    assert.equal(isProseRequest(s), inferType(s) === "prose", `「${s}」两处判定不一致`);
  }
});
