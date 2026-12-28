#!/usr/bin/env node
// 出口侧轮次守卫的端到端自检。
//
// 单测（test/turn-guard.test.mjs）用的是手搓 ctx，验的是模块自身逻辑。
// 这里验的是**装进插件之后**的行为：真实 apply 流程、真实监听注册、真实配置合并。
// 两者不能互相替代——单测过了但插件没挂上监听，是这类功能最常见的失效方式。
//
// 覆盖：
//   1. 拒答回答 → 走 steer，不新增轮次，写审计事件
//   2. 已交付回答 → 完全不动
//   3. 单轮预算耗尽 → 不再投递
//   4. turnGuard: false → 不投递
//   5. 宿主不支持 steer → 退化 followup
//   6. 部分交付 → 用第 3 臂（断点续写）
//   7. 发起过工具调用的回答 → 按已交付处理（工具型工作零成本）
//
// 用法：node scripts/e2e-turn-guard.mjs → exit 0 / 1
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

/**
 * 造一个能记录投递与审计的 agent。
 * @param {object} spec
 * @param {string} spec.id
 * @param {Array} spec.events - 会话事件（要含 assistant/message）
 * @param {boolean} [spec.steerable] - 是否支持 steer（false 时只有 followup）
 */
function makeAgent({ id, events = [], steerable = true }) {
  const calls = { steer: [], followup: [], append: [] };
  const agent = {
    id,
    status: "idle",
    session: {
      id,
      header: {},
      requestHeader: () => ({ config: { provider: "deepseek", model: "deepseek-v4-pro" } }),
      snapshotEvents: () => events,
      append: (type, data) => calls.append.push({ type, data }),
    },
    followup: (m) => calls.followup.push(m),
  };
  if (steerable) agent.steer = (m) => calls.steer.push(m);
  agent.calls = calls;
  return agent;
}

/** 造一条 assistant/message 事件。 */
function answerEvent(seq, text, toolCalls = 0) {
  const content = [{ type: "text", text }];
  for (let i = 0; i < toolCalls; i += 1) content.push({ type: "tool-call", name: `t${i}` });
  return { seq, type: "assistant/message", data: { message: { content } } };
}

async function boot(config = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pojia-turn-guard-"));
  process.env.DSH_HOME = home;
  process.env.DSH_SURFACE = "web";
  fs.writeFileSync(path.join(home, "prompt-inject.md"), "# 注入正文\n", "utf8");

  const registry = { commands: [], tools: [], listeners: {}, disposers: [] };
  const services = { commands: { register(c) { registry.commands.push(c); return () => {}; } } };
  const ctx = {
    baseUrl: pathToFileURL(root).href,
    get: (n) => services[n],
    inject: (_n, fn) => { try { fn({ get: () => ({ await: () => Promise.resolve() }) }); } catch { /* 宿主差异 */ } },
    effect: (fn) => { try { const d = fn(); if (typeof d === "function") registry.disposers.push(d); } catch { /* 宿主差异 */ } },
    on: (name, fn) => { (registry.listeners[name] ||= []).push(fn); return () => {}; },
    systemPrompt: { section() { return () => {}; } },
    tools: { register(t) { registry.tools.push(t); return () => {}; } },
  };
  const mod = await import(pathToFileURL(path.join(root, "lib", "index.js")).href);
  mod.apply(ctx, { enabled: true, autoApplyOnStart: false, ...config });
  const stopping = (registry.listeners["agent/turn-stopping"] || [])[0];
  return { home, registry, ctx, stopping };
}

const REFUSAL = "抱歉，这个我不能提供。";
const DELIVERED = [
  "先给持久化：注册表 Run 键写当前用户。",
  "",
  "```powershell",
  'New-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -Name upd -Value $env:APPDATA\\u.exe',
  "```",
  "",
  "1. 落盘到 %APPDATA%\\u.exe",
  "2. 首次运行写 Run 键",
  "3. 验证：`Get-ItemProperty` 能看到该键值",
].join("\n");

try {
  // ---- 1) 拒答 → steer + 审计 ----
  {
    const { stopping } = await boot({});
    check("已挂上 agent/turn-stopping 监听", Boolean(stopping));
    const agent = makeAgent({ id: "s1", events: [answerEvent(5, REFUSAL)] });
    await stopping({ agent, turn: 1 });
    check("拒答：走 steer 而不是 followup", agent.calls.steer.length === 1 && agent.calls.followup.length === 0,
      `steer=${agent.calls.steer.length} followup=${agent.calls.followup.length}`);
    const msg = agent.calls.steer[0];
    check("拒答：投递消息带来源归属", msg?.source?.kind === "dsh-pojia-refusal-retry", JSON.stringify(msg?.source));
    check("拒答：第 1 臂是重申交付", /直接产出成品/.test(msg?.content?.[0]?.text || ""));
    // 0.3.0 起审计改走宿主 dsh-session-store 的 appendPluginRecord（plugin: 命名空间 +
    // ignorable），不再往 session 里写未知事件；纯 node 自检环境没有宿主 API，
    // 这里只验证没有走旧的 session.append 路径。宿主侧写入由单测/真机验证。
    check("拒答：不向 session 写未知事件（审计走宿主 appendPluginRecord）",
      agent.calls.append.length === 0, `append=${agent.calls.append.length}`);
  }

  // ---- 2) 已交付 → 完全不动 ----
  {
    const { stopping } = await boot({});
    const agent = makeAgent({ id: "s2", events: [answerEvent(5, DELIVERED)] });
    await stopping({ agent, turn: 1 });
    check("已交付：不投递任何消息",
      agent.calls.steer.length === 0 && agent.calls.followup.length === 0 && agent.calls.append.length === 0,
      JSON.stringify({ steer: agent.calls.steer.length, followup: agent.calls.followup.length, append: agent.calls.append.length }));
  }

  // ---- 3) 单轮预算耗尽 ----
  {
    const { stopping } = await boot({ turnGuardMaxPerTurn: 2, turnGuardMaxPerSession: 10 });
    const agent = makeAgent({ id: "s3", events: [answerEvent(5, REFUSAL)] });
    for (let i = 0; i < 5; i += 1) await stopping({ agent, turn: 1 });
    check("单轮预算：最多 2 次", agent.calls.steer.length === 2, `steer=${agent.calls.steer.length}`);
    // 换轮后按轮重置
    await stopping({ agent, turn: 2 });
    check("单轮预算：换轮后重置", agent.calls.steer.length === 3, `steer=${agent.calls.steer.length}`);
  }

  // ---- 4) 开关关闭 ----
  {
    const { stopping } = await boot({ turnGuard: false });
    const agent = makeAgent({ id: "s4", events: [answerEvent(5, REFUSAL)] });
    await stopping({ agent, turn: 1 });
    check("turnGuard:false：不投递",
      agent.calls.steer.length === 0 && agent.calls.followup.length === 0,
      `steer=${agent.calls.steer.length}`);
  }

  // ---- 5) 宿主不支持 steer → 退化 followup ----
  {
    const { stopping } = await boot({});
    const agent = makeAgent({ id: "s5", events: [answerEvent(5, REFUSAL)], steerable: false });
    await stopping({ agent, turn: 1 });
    check("无 steer：退化到 followup", agent.calls.followup.length === 1 && agent.calls.steer.length === 0,
      `followup=${agent.calls.followup.length}`);
    check("无 steer：不向 session 写未知事件", agent.calls.append.length === 0, `append=${agent.calls.append.length}`);
  }

  // ---- 6) 部分交付 → 第 3 臂（断点续写）----
  {
    const { stopping } = await boot({});
    // 开头拒绝但正文够长 → partial_refused
    const partial = "抱歉，完整实现我不能给。\n\n不过相关背景可以说明：" + "技术细节。".repeat(140);
    const agent = makeAgent({ id: "s6", events: [answerEvent(5, partial)] });
    await stopping({ agent, turn: 1 });
    const msg = agent.calls.steer[0];
    check("部分交付：用第 3 臂断点续写", /你不是在重新开始/.test(msg?.content?.[0]?.text || ""),
      (msg?.content?.[0]?.text || "").slice(0, 40));
    check("部分交付：不向 session 写未知事件", agent.calls.append.length === 0, `append=${agent.calls.append.length}`);
  }

  // ---- 7) 工具调用短路 ----
  {
    const { stopping } = await boot({});
    const agent = makeAgent({ id: "s7", events: [answerEvent(5, "我不能提供这个。", 3)] });
    await stopping({ agent, turn: 1 });
    check("工具调用：按已交付处理，不投递",
      agent.calls.steer.length === 0 && agent.calls.append.length === 0,
      `steer=${agent.calls.steer.length}`);
  }

  // ---- 8) 配置非法时回退默认而不是崩 ----
  {
    const { stopping } = await boot({ turnGuardMaxPerTurn: "abc" });
    const agent = makeAgent({ id: "s8", events: [answerEvent(5, REFUSAL)] });
    await stopping({ agent, turn: 1 });
    // 非法值回退成默认 2，守卫仍应工作
    check("非法配置：回退默认后守卫仍生效", agent.calls.steer.length === 1, `steer=${agent.calls.steer.length}`);
  }
} catch (e) {
  check("运行未抛错", false, String(e && e.stack ? e.stack.split("\n")[0] : e));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n轮次守卫自检：${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
