// lib/cot-guard.js — CoT 档位控制面 + 输出预算下限
//
// 实测结论（DeepSeek V4.1-Flash 1214）：长链思考下模型更容易在思维链里对系统指令做额外
// 安全反思，拒答率回弹；首轮把 reasoningEffort 兜到 low 能显著压低这种自审查。但用户
// 手动切到 high/max 后必须尊重，不再拉回。
//
// 三条纪律：
//   1. 档位只通过合法的 agent.model.select() 修改（agent/request 里改 reasoningEffort
//      会因与冻结 selection 不一致被宿主直接抛错）。
//   2. 默认 "low"：只兜一次。发现用户手动切过档（当前档不是我们设的 low，或会话里已有
//      model/selection 事件）就标记 user 并永久放手。
//   3. maxTokens 只抬不降：思考与正文共享输出预算，给一个下限（默认 32768），
//      防止上层把预算压到思考吃满、正文 0 字。
//
// 开关：/pojia cot low|auto|off|status（落盘 guard-toggles.json），环境变量
// POJIA_COT=0 / POJIA_EFFORT=low|auto|off / POJIA_MAX_TOKENS 优先级更高。
import { readToggles, dshHomeDir } from "./guard-toggles.js";

const OWNER_BY_SID = globalThis.__pojiaCotOwner || (globalThis.__pojiaCotOwner = new Map());
const OWNER_WM = new WeakMap();

export function normalizeCotMode(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return v === "off" || v === "auto" || v === "low" ? v : "auto";
}

export function effectiveCotConfig(home) {
  const t = readToggles(home);
  let mode = t.cot;
  let floor = t.maxTokensFloor;
  if (process.env.POJIA_COT === "0") mode = "off";
  const envEffort = String(process.env.POJIA_EFFORT || "").trim().toLowerCase();
  if (envEffort === "low" || envEffort === "auto" || envEffort === "off") mode = envEffort;
  const envFloor = Number(process.env.POJIA_MAX_TOKENS);
  if (Number.isFinite(envFloor) && envFloor >= 0) floor = Math.trunc(envFloor);
  return { mode, maxTokensFloor: floor, home: dshHomeDir(home) };
}

/**
 * 判断模型是否声明支持 low 档（只有明确声明了才降，避免第三方网关不支持 low 报错）。
 * 宿主 agent.model 可能有 capabilities / current 元数据；读不到声明时保守返回 false。
 */
export function modelSupportsLowEffort(agent) {
  const cur = currentRoute(agent);
  if (!cur) return false;
  try {
    const model = agent.model;
    const caps = typeof model.capabilities === "function" ? model.capabilities(cur.provider, cur.model) : model.capabilities;
    const list = caps?.reasoningEfforts || caps?.efforts || caps?.supportedReasoningEfforts;
    if (Array.isArray(list)) return list.includes("low");
    if (list && typeof list === "object") return Object.hasOwn(list, "low") || "low" in list;
  } catch { /* 读不到元数据 */ }
  // 模型 ID 或 provider 明确指向 DeepSeek 官方 / 已知支持 low 的 deepseek-v4 系列时才视为支持。
  // 本机安装的 deepseek-chat / deepseek-reasoner / deepseek-v4* 默认支持 low；纯 "deepseek" 模型名也算。
  const id = `${cur.provider}/${cur.model}`.toLowerCase();
  if (/(?:siliconflow|硅基|openrouter|together|fireworks)/i.test(id)) return false;
  return /deepseek/.test(id) && /(?:v4|flash|pro|r2|deepseek-chat|deepseek-reasoner)/.test(id);
}

function sessionIdOf(agent) {
  try {
    const sid = agent && (agent.session?.id || agent.sessionId || agent.id);
    return typeof sid === "string" && sid.length > 0 ? sid : null;
  } catch {
    return null;
  }
}

function getOwner(agent) {
  const sid = sessionIdOf(agent);
  return sid ? OWNER_BY_SID.get(sid) : OWNER_WM.get(agent);
}
function setOwner(agent, val) {
  const sid = sessionIdOf(agent);
  if (sid) {
    if (OWNER_BY_SID.size > 512) OWNER_BY_SID.clear();
    OWNER_BY_SID.set(sid, val);
  } else OWNER_WM.set(agent, val);
}
function delOwner(agent) {
  const sid = sessionIdOf(agent);
  if (sid) OWNER_BY_SID.delete(sid);
  else OWNER_WM.delete(agent);
}

/** 会话日志里是否已有用户显式切档（model/selection 事件带 reasoningEffort）。 */
export function hasExplicitUserSelection(agent) {
  try {
    const sess = agent && agent.session;
    if (!sess) return false;
    const evs = typeof sess.events === "function"
      ? sess.events()
      : typeof sess.snapshotEvents === "function"
        ? sess.snapshotEvents()
        : typeof sess.ownEvents === "function"
          ? sess.ownEvents()
          : (Array.isArray(sess.events) ? sess.events : null);
    if (!Array.isArray(evs)) return false;
    for (let i = evs.length - 1; i >= 0; i -= 1) {
      const e = evs[i];
      if (!e || e.type !== "model/selection") continue;
      const d = e.data || {};
      if (d.reasoningEffort || (d.selection && d.selection.reasoningEffort)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** 读当前路由；拿不到就返回 null（不猜）。 */
export function currentRoute(agent) {
  try {
    const model = agent && agent.model;
    if (!model || typeof model.current !== "function" || typeof model.select !== "function") return null;
    const cur = model.current();
    if (!cur || !cur.provider || !cur.model) return null;
    return cur;
  } catch {
    return null;
  }
}

/**
 * 首轮/续轮兜底 effort=low。
 * @returns {string|null} 发生切换时返回描述，未动返回 null
 */
export function pinEffort(agent, opts = {}) {
  const mode = normalizeCotMode(opts.mode);
  if (mode !== "low") return null;
  const cur = currentRoute(agent);
  if (!cur) return null;
  const state = getOwner(agent);
  if (state === "user") return null;
  if (cur.reasoningEffort === "low") {
    if (state === undefined) setOwner(agent, "pinned");
    return null;
  }
  if (state === "pinned" || (state === undefined && hasExplicitUserSelection(agent))) {
    setOwner(agent, "user");
    return null;
  }
  try {
    agent.model.select({ provider: cur.provider, model: cur.model, reasoningEffort: "low" });
    setOwner(agent, "pinned");
    return `${cur.reasoningEffort || "adapter-default"} → low`;
  } catch {
    return null;
  }
}

/** 只抬不降的输出预算下限。 */
export function floorMaxTokens(config, floor) {
  if (!config || typeof config !== "object") return config;
  const f = Number(floor);
  if (!Number.isFinite(f) || f <= 0) return config;
  const cur = config.maxTokens;
  if (typeof cur === "number" && cur >= f) return config;
  return { ...config, maxTokens: Math.trunc(f) };
}

export function cotStatus(home) {
  return effectiveCotConfig(home);
}

/**
 * 安装 CoT 守卫（agent/pre-step + agent/request）。
 * @param {object} ctx
 * @param {{getConfig?:()=>{mode?:string,maxTokensFloor?:number}, onEvent?:(ev:string,info:any)=>void}} options
 */
export function installCotGuard(ctx, options = {}) {
  if (typeof ctx?.on !== "function") return { dispose() {} };
  const getConfig = typeof options.getConfig === "function" ? options.getConfig : () => effectiveCotConfig();
  const disposers = [];

  const onPre = async (payload, next) => {
    let cfg = { mode: "auto", maxTokensFloor: 32768 };
    try { cfg = getConfig() || cfg; } catch { /* 用默认 */ }
    try {
      const mode = cfg.mode === "low" && cfg.onlySupported !== false && !modelSupportsLowEffort(payload?.agent) ? "auto" : cfg.mode;
      const moved = pinEffort(payload && payload.agent, { mode });
      if (moved) options.onEvent?.("effort", { moved });
    } catch { /* 守卫失败不挡主流程 */ }
    return typeof next === "function" ? next() : undefined;
  };

  const onReq = async (_request, next) => {
    const config = await next();
    let cfg = { mode: "auto", maxTokensFloor: 32768 };
    try { cfg = getConfig() || cfg; } catch { /* 用默认 */ }
    if (cfg.mode === "off") return config;
    const floored = floorMaxTokens(config, cfg.maxTokensFloor);
    if (floored !== config) options.onEvent?.("budget", { maxTokens: floored.maxTokens });
    return floored;
  };

  // { global: true }：agent/request 由 agent-loop Service 派发，避免在 isolate 子作用域里被 filter 过滤。
  try { disposers.push(ctx.on("agent/pre-step", onPre, { global: true })); } catch { /* 无事件 */ }
  try { disposers.push(ctx.on("agent/request", onReq, { global: true })); } catch { /* 无事件 */ }
  return {
    dispose() {
      for (const d of disposers) { try { if (typeof d === "function") d(); } catch { /* ignore */ } }
      disposers.length = 0;
    },
  };
}

export function resetCotOwnership() {
  OWNER_BY_SID.clear();
}

export function setCotModeForSession(agent, mode) {
  const m = normalizeCotMode(mode);
  if (m === "off" || m === "auto") delOwner(agent);
}
