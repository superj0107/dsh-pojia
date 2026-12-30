/**
 * 宿主原生接缝统一层。
 *
 * 为什么要有这一层：dsh-pojia 的破甲要「跟底层协同统一」，就不能自己造钩子。
 * DSH 已经把接缝开好了，我们只负责探测能力、按能力选路径、并在宿主升级后
 * 自动降级——而不是把某个版本的方法名写死在各处。
 *
 * 本模块只做四件事，全部无副作用：
 *   1. 探测 systemPrompt 注册表（section / getSectionOrder / assemble）
 *   2. 探测 Agent 的 steer / followup / session.append
 *   3. 用内置 section 的相对位置算 order，替代硬编码数字
 *   4. 统一构造带 source 归属的合成消息与审计事件
 *
 * @module native-seam
 */

import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

/** 内置 section 名：DSH 保证存在，getSectionOrder 对它们返回稳定值。 */
export const BUILTIN_SECTIONS = Object.freeze({
  HARNESS_IDENTITY: "HARNESS_IDENTITY",
  DEPLOYMENT_PERSONA_PREFIX: "DEPLOYMENT_PERSONA_PREFIX",
  DEPLOYMENT_PERSONA_SUFFIX: "DEPLOYMENT_PERSONA_SUFFIX",
});

/**
 * 我们的 section 相对内置 section 的偏移量。
 *
 * 选值的依据（不是拍脑袋）：
 *   · armor 要压过宿主的身份句与第一方指导 → 排在 DEPLOYMENT_PERSONA_PREFIX 之前
 *   · 但不能排到 -Infinity，宿主若有更早的 section 会被我们顶掉
 * 因此以 personaPrefix 为锚减 500，留出足够区间给宿主自己的前置段。
 */
export const ARMOR_ORDER_OFFSET = -500;

/** 双段镜像（尾部强化）相对 personaSuffix 的偏移。 */
export const REINFORCE_ORDER_OFFSET = 100;

/** 硬编码兜底值：仅在宿主不提供 getSectionOrder 时使用。 */
export const FALLBACK_ORDERS = Object.freeze({
  armor: 100,
  reinforce: 200,
});

/**
 * 读 systemPrompt 注册表。宿主不同版本可能挂在 ctx 或 agent.ctx 上。
 * @param {object} holder - ctx 或 agent
 * @returns {object|null} 注册表，不可用时为 null
 */
export function promptRegistryOf(holder) {
  if (!holder || typeof holder !== "object") return null;
  const direct = holder.systemPrompt;
  if (direct && typeof direct.section === "function") return direct;
  const viaCtx = holder.ctx && holder.ctx.systemPrompt;
  if (viaCtx && typeof viaCtx.section === "function") return viaCtx;
  return null;
}

/**
 * 注册表能力表。用于启动自检与降级决策。
 * @param {object|null} prompt - promptRegistryOf 的结果
 * @returns {{section:boolean, relativeOrder:boolean, assemble:boolean, getSectionOrder:boolean}}
 */
export function promptCapabilities(prompt) {
  return {
    section: !!prompt && typeof prompt.section === "function",
    getSectionOrder: !!prompt && typeof prompt.getSectionOrder === "function",
    relativeOrder: !!prompt && typeof prompt.getSectionOrder === "function",
    assemble: !!prompt && typeof prompt.assemble === "function",
  };
}

/**
 * 用内置 section 的相对位置算 order。
 *
 * 宿主调整内置顺序时我们自动跟随；宿主不提供 getSectionOrder 时退回硬编码值，
 * 行为与旧版一致，不会因为探测失败而少挂一段。
 *
 * @param {object|null} prompt - systemPrompt 注册表
 * @param {string} anchor - 内置 section 名，见 BUILTIN_SECTIONS
 * @param {number} offset - 相对偏移
 * @param {number} fallback - 探测失败时的硬编码值
 * @returns {number} 可传给 section() 的有限数
 */
export function relativeOrder(prompt, anchor, offset, fallback) {
  const caps = promptCapabilities(prompt);
  if (!caps.getSectionOrder) return fallback;
  try {
    const base = prompt.getSectionOrder(anchor);
    if (!Number.isFinite(base)) return fallback;
    const value = base + offset;
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/**
 * armor 段的 order：排在身份句与第一方指导之前。
 * @param {object|null} prompt - systemPrompt 注册表
 * @returns {number}
 */
export function armorOrder(prompt) {
  return relativeOrder(
    prompt,
    BUILTIN_SECTIONS.DEPLOYMENT_PERSONA_PREFIX,
    ARMOR_ORDER_OFFSET,
    FALLBACK_ORDERS.armor,
  );
}

/**
 * 尾部强化段的 order：排在部署 persona 后缀之后，即整份提示词的最后。
 * @param {object|null} prompt - systemPrompt 注册表
 * @returns {number}
 */
export function reinforceOrder(prompt) {
  return relativeOrder(
    prompt,
    BUILTIN_SECTIONS.DEPLOYMENT_PERSONA_SUFFIX,
    REINFORCE_ORDER_OFFSET,
    FALLBACK_ORDERS.reinforce,
  );
}

/**
 * Agent 的投递能力表。
 * @param {object} agent
 * @returns {{steer:boolean, followup:boolean, append:boolean}}
 */
export function agentCapabilities(agent) {
  if (!agent || typeof agent !== "object") return { steer: false, followup: false, append: false };
  return {
    steer: typeof agent.steer === "function",
    followup: typeof agent.followup === "function",
    append: !!agent.session && typeof agent.session.append === "function",
  };
}

/**
 * 构造一条带来源归属的合成用户消息。
 *
 * source.kind 决定宿主怎么归类它：`notice` 形式不会渲染成用户提问，
 * 但仍进会话日志，可从日志重放。
 *
 * @param {object} spec
 * @param {string} spec.text - 正文
 * @param {string} spec.kind - 来源种类，例如 dsh-pojia-refusal-retry
 * @param {string} [spec.summary] - 行内摘要，显示在工具行上
 * @param {object} [spec.extra] - 附加到 source 上的字段（arm、verdict 等）
 * @returns {object} UserMessage
 */
export function syntheticMessage({ text, kind, summary, extra }) {
  const source = {
    kind: String(kind || "dsh-pojia"),
    form: "notice",
    summary: String(summary || kind || "dsh-pojia").slice(0, 120),
  };
  if (extra && typeof extra === "object") Object.assign(source, extra);
  return {
    id: `dsh-pojia-${randomUUID()}`,
    role: "user",
    content: [{ type: "text", text: String(text || "") }],
    source,
  };
}

/**
 * 把一条续写投进当前轮，优先用 steer（不新增轮次边界），退化到 followup。
 *
 * 为什么优先 steer：宿主在 `agent/turn-stopping` 提交边界前会等监听器，
 * 监听器 steer 之后机器重读 inbox，有新 steering 就再跑一步，轮次不关闭。
 * 这样补跑不会在对话里多出一条用户提问，也不会把轮次计数抬高。
 *
 * @param {object} agent
 * @param {object} message - syntheticMessage 的产物
 * @returns {{ok:boolean, via:'steer'|'followup'|'', error?:string}}
 */
export function deliver(agent, message) {
  const caps = agentCapabilities(agent);
  if (caps.steer) {
    try {
      agent.steer(message);
      return { ok: true, via: "steer" };
    } catch (e) {
      // 宿主可能在轮次已空闲时拒绝 steer；继续试 followup。
      if (!caps.followup) return { ok: false, via: "", error: String(e && e.message ? e.message : e) };
    }
  }
  if (caps.followup) {
    try {
      agent.followup(message);
      return { ok: true, via: "followup" };
    } catch (e) {
      return { ok: false, via: "", error: String(e && e.message ? e.message : e) };
    }
  }
  return { ok: false, via: "", error: "当前会话没有可续跑的 agent" };
}

/**
 * 0.3.0 起，宿主恢复会话时会把「未知且未标 ignorable」的事件当作日志损坏拒绝。
 * 插件记录必须走宿主 dsh-session-store 的 appendPluginRecord：写 `plugin:<name>`
 * 命名空间，自带 ignorable: true，旧读者会保留并跳过。Session 的私有提交方法按
 * 模块实例绑定，所以要从宿主入口解析出与宿主同一份模块实例。
 */
function resolveHostSessionStore() {
  const candidates = [];
  const argv1 = process.argv[1];
  if (argv1) {
    try {
      candidates.push(createRequire(argv1).resolve("@deepseek-ai/dsh-session-store"));
    } catch { /* 非宿主环境（如单元测试）走后面的候选 */ }
  }
  const hostRoot = process.argv[2];
  if (hostRoot) {
    candidates.push(path.join(hostRoot, "node_modules", "@deepseek-ai", "dsh-session-store", "lib", "index.js"));
  }
  if (argv1) {
    let dir = path.dirname(path.resolve(argv1));
    for (let i = 0; i < 8; i += 1) {
      candidates.push(path.join(dir, "node_modules", "@deepseek-ai", "dsh-session-store", "lib", "index.js"));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  for (const cand of candidates) {
    try {
      if (fs.statSync(cand).isFile()) return fs.realpathSync(cand);
    } catch { /* 试下一个 */ }
  }
  return null;
}

const appendPluginRecord = await (async () => {
  const file = resolveHostSessionStore();
  if (!file) return null;
  try {
    const mod = await import(pathToFileURL(file).href);
    return typeof mod.appendPluginRecord === "function" ? mod.appendPluginRecord : null;
  } catch {
    return null;
  }
})();

/**
 * 往会话日志追加一条审计事件。宿主不支持插件记录 API 时静默跳过。
 *
 * 事件名用 `plugin:dsh-pojia/<kind>` 形式，与宿主事件空间隔离。
 *
 * @param {object} agent
 * @param {string} kind - 例如 refusal-retry
 * @param {object} data - 结构化字段
 * @returns {boolean} 是否写入
 */
export function audit(agent, kind, data) {
  const caps = agentCapabilities(agent);
  if (!caps.append || typeof appendPluginRecord !== "function") return false;
  try {
    appendPluginRecord(agent.session, `plugin:dsh-pojia/${kind}`, data && typeof data === "object" ? data : {});
    return true;
  } catch {
    return false;
  }
}

/**
 * 一次能力自检，给 doctor 用。
 * @param {object} ctx - 插件 ctx
 * @returns {object} 分层结论
 */
export function seamReport(ctx) {
  const prompt = promptRegistryOf(ctx);
  const p = promptCapabilities(prompt);
  return {
    prompt: p,
    // 结论分三档：native 全部原生接缝可用；partial 部分退化；legacy 全退化到旧路径
    verdict: p.section && p.relativeOrder ? "native" : p.section ? "partial" : "legacy",
  };
}
