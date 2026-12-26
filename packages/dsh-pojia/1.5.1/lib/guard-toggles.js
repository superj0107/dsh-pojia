// lib/guard-toggles.js — 运行时守卫开关（流式拒答拦截 / CoT 档位与输出预算）
// 存放：$DSH_HOME/pojia/guard-toggles.json（与 persona-state.json 同目录）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const TOGGLES_VERSION = 1;
export const TOGGLES_DEFAULTS = Object.freeze({
  cot: "auto",           // "auto" 不干预用户思考档位（默认，v1.5.1 起） | "low" 首轮兜底 low（仅支持 low 的模型） | "off" 整层关闭
  maxTokensFloor: 32768, // 仅抬不降：思考与正文共享输出预算，防思考吃满正文为空
  streamGuard: true,     // llm/stream 流式拒答拦截
  streamRetries: 2,      // 0..3
  streamLowEffort: false, // 流式重试时是否降 reasoningEffort 到 low（默认不降，防不支持 low 的网关报错）
  streamScope: "all",    // "all" 全部非辅助会话 | "armor" 仅破甲相关会话（预设/内核开启的会话）
  modelRoutes: [],       // 按模型 ID 路由人设：[{ match: "claude*", persona: "pojia-contract" }]，支持 * 通配
});

export function normalizeModelRoutes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const match = String(item.match || "").trim().toLowerCase();
    const persona = String(item.persona || "").trim();
    if (!match || match.length > 120 || !/^[a-z0-9._-]+$/.test(persona)) continue;
    out.push({ match, persona });
  }
  return out;
}

function wildcardMatch(pattern, text) {
  const esc = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${esc}$`, "i").test(String(text || "").toLowerCase());
}

/** 按 provider/model 匹配用户配置的模型人设路由；返回人设 id 或空串。 */
export function matchModelRoute(modelRoutes, provider, model) {
  const p = String(provider || "").toLowerCase();
  const m = String(model || "").toLowerCase();
  if (!m) return "";
  const full = `${p}/${m}`;
  for (const r of normalizeModelRoutes(modelRoutes)) {
    if (wildcardMatch(r.match, m) || wildcardMatch(r.match, full)) return r.persona;
  }
  return "";
}

export function dshHomeDir(home) {
  return String(home || process.env.DSH_HOME || "").trim() || path.join(os.homedir(), ".dsh");
}

export function togglesPath(home) {
  return path.join(dshHomeDir(home), "pojia", "guard-toggles.json");
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function normalizeToggles(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cotRaw = String(src.cot ?? TOGGLES_DEFAULTS.cot).trim().toLowerCase();
  const cot = cotRaw === "off" || cotRaw === "auto" || cotRaw === "low" ? cotRaw : TOGGLES_DEFAULTS.cot;
  const streamScope = String(src.streamScope || TOGGLES_DEFAULTS.streamScope).trim().toLowerCase() === "armor" ? "armor" : "all";
  return {
    version: TOGGLES_VERSION,
    cot,
    maxTokensFloor: clampInt(src.maxTokensFloor, 0, 131072, TOGGLES_DEFAULTS.maxTokensFloor),
    streamGuard: src.streamGuard !== false,
    streamRetries: clampInt(src.streamRetries, 0, 3, TOGGLES_DEFAULTS.streamRetries),
    streamLowEffort: src.streamLowEffort === true,
    streamScope,
    modelRoutes: normalizeModelRoutes(src.modelRoutes),
  };
}

export function readToggles(home) {
  try {
    const parsed = JSON.parse(fs.readFileSync(togglesPath(home), "utf8"));
    return normalizeToggles(parsed);
  } catch {
    return normalizeToggles({});
  }
}

export function writeToggles(home, patch = {}) {
  const next = normalizeToggles({ ...readToggles(home), ...(patch || {}) });
  const file = togglesPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, file);
  return next;
}
