/**
 * 链路层中继：入口与状态。
 */

import fs from "node:fs";
import {
  dshHome,
  loadRelayConfig,
  saveRelayConfig,
  relayConfigPath,
  relayStatusPath,
  readRelayStatus,
  writeRelayStatus,
  clearRelayStatus,
} from "./config.js";

export { loadRelayConfig, saveRelayConfig, relayConfigPath, relayStatusPath } from "./config.js";
import { createRelayServer } from "./server.js";
import { compileRules, DEFAULT_REWRITE_RULES } from "./rules.js";
import { strategyOrder } from "./strategies.js";

let active = null; // { server, config, stats, host, port }

/** 确保 relay.json 存在（没有就按默认写一份，自动生成 token）。 */
export function ensureRelayConfig(home = dshHome()) {
  const cfg = loadRelayConfig(home);
  if (!cfg.token || !fs.existsSync(relayConfigPath(home))) return saveRelayConfig(cfg, home);
  return cfg;
}

/**
 * 启动中继（进程内）。
 * @returns {Promise<{ok:boolean, host?:string, port?:number, url?:string, token?:string, error?:string}>}
 */
export async function startRelay(opts = {}) {
  if (active) {
    return { ok: true, host: active.host, port: active.port, token: active.config.token, url: relayUrl(active.config, active.host, active.port), already: true };
  }
  const home = opts.home || dshHome();
  const cfg = opts.config ? { ...opts.config } : ensureRelayConfig(home);
  if (!cfg.token) cfg.token = ensureRelayConfig(home).token;
  const relay = createRelayServer({ config: cfg, onEvent: opts.onEvent });
  try {
    const addr = await relay.start();
    active = { ...relay, host: addr.host, port: addr.port };
    writeRelayStatus({
      pid: process.pid,
      host: addr.host,
      port: addr.port,
      startedAt: new Date().toISOString(),
      url: relayUrl(cfg, addr.host, addr.port),
      token: cfg.token,
      upstreams: Object.keys(cfg.upstreams || {}),
      stats: relay.stats,
    }, home);
    return { ok: true, host: addr.host, port: addr.port, token: cfg.token, url: relayUrl(cfg, addr.host, addr.port) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function stopRelay(home = dshHome()) {
  if (!active) return { ok: true, already: true };
  const relay = active;
  active = null;
  try {
    await relay.stop();
  } catch { /* ignore */ }
  clearRelayStatus(home);
  return { ok: true };
}

export function isRelayActive() {
  return !!active;
}

/** 热更新配置：写盘 + 同步到正在运行的中继（rewrite / refusalRetry / strategies 立即生效）。 */
export function updateRelayConfig(patch, home = dshHome()) {
  const cfg = loadRelayConfig(home);
  const next = { ...cfg, ...(patch && typeof patch === "object" ? patch : {}) };
  const saved = saveRelayConfig(next, home);
  if (active) Object.assign(active.config, saved);
  return saved;
}

export function relayUrl(config, host, port) {
  const h = host === "::1" ? "[::1]" : host;
  return `http://${h}:${port}/r/${config.token}/<upstreamKey>`;
}

/** 汇总状态（给 /pojia relay 与 CLI 用）。 */
export function relayStatus(home = dshHome()) {
  const cfg = loadRelayConfig(home);
  const file = readRelayStatus(home);
  return {
    configPath: relayConfigPath(home),
    statusPath: relayStatusPath(home),
    config: cfg,
    running: !!active,
    process: active
      ? { host: active.host, port: active.port, stats: active.stats }
      : file || null,
    strategies: strategyOrder(cfg),
    rules: compileRules(cfg.rules.length ? cfg.rules : DEFAULT_REWRITE_RULES).count,
    attempts: cfg.refusalRetry === false ? 1 : Math.min(strategyOrder(cfg).length, cfg.refusalRetryAttempts || 3),
  };
}

export function formatRelayStatus(home = dshHome()) {
  const st = relayStatus(home);
  const lines = [];
  lines.push(`中继 / relay: ${st.running ? "运行中" : "未运行"}`);
  lines.push(`配置 / config: ${st.configPath}`);
  lines.push(`监听 / listen: ${st.config.host}:${st.config.port}${st.config.token ? `  token=${st.config.token.slice(0, 6)}…` : ""}`);
  lines.push(`上游 / upstreams: ${Object.keys(st.config.upstreams || {}).join(", ") || "（未配置）"}`);
  lines.push(`改写 / rewrite: ${st.config.rewrite === false ? "关" : "开"}（${st.rules} 条规则）`);
  lines.push(`拒答重试 / retry: ${st.config.refusalRetry === false ? "关" : "开"}，最多 ${st.attempts} 次，策略 ${st.strategies.join(" → ")}`);
  if (st.running && st.process) {
    lines.push(`本次统计: 请求 ${st.process.stats.requests}，改写 ${st.process.stats.rewritten}，重试 ${st.process.stats.retries}，恢复 ${st.process.stats.recoveries}`);
    lines.push(`客户端 baseUrl 形如: ${relayUrl(st.config, st.process.host, st.process.port)}`);
  } else if (st.process) {
    lines.push(`上次进程 / last: pid ${st.process.pid} @ ${st.process.host}:${st.process.port}（${st.process.startedAt}）`);
  }
  return lines.join("\n");
}

/**
 * CLI：`dsh-pojia relay <status|serve|token|add-upstream|rules|help>`。
 * serve 会阻塞直到 Ctrl+C。
 */
export async function relayCli(args = [], opts = {}) {
  const cmd = String(args[0] || "status").toLowerCase();
  const home = opts.home || dshHome();
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    return [
      "用法: dsh-pojia relay <命令>",
      "  status                          查看中继状态",
      "  serve [--port N]                前台启动中继（Ctrl+C 停止）",
      "  token                           打印当前访问令牌",
      "  add-upstream <key> <baseUrl>    添加/更新上游",
      "  remove-upstream <key>           移除上游",
      "  rules                           列出当前改写规则",
      "配置路径: " + relayConfigPath(home),
      "客户端 baseUrl: http://127.0.0.1:<port>/r/<token>/<upstreamKey>",
    ].join("\n");
  }
  if (cmd === "status") return formatRelayStatus(home);
  if (cmd === "token") {
    const cfg = loadRelayConfig(home);
    return cfg.token;
  }
  if (cmd === "rules") {
    const cfg = loadRelayConfig(home);
    const list = cfg.rules.length ? cfg.rules : DEFAULT_REWRITE_RULES;
    return list.map((r) => `${r.from} => ${r.to}`).join("\n");
  }
  if (cmd === "add-upstream") {
    const key = String(args[1] || "").trim();
    const baseUrl = String(args[2] || "").trim();
    if (!key || !baseUrl) return "用法: dsh-pojia relay add-upstream <key> <baseUrl>";
    const cfg = loadRelayConfig(home);
    updateRelayConfig({ upstreams: { ...(cfg.upstreams || {}), [key]: { baseUrl } } }, home);
    return `已添加上游 ${key} → ${baseUrl}`;
  }
  if (cmd === "remove-upstream" || cmd === "rm-upstream") {
    const key = String(args[1] || "").trim();
    const cfg = loadRelayConfig(home);
    if (!key || !(cfg.upstreams || {})[key]) return `未找到上游: ${key || "(空)"}`;
    const next = { ...(cfg.upstreams || {}) };
    delete next[key];
    updateRelayConfig({ upstreams: next }, home);
    return `已移除上游 ${key}`;
  }
  if (cmd === "serve") {
    const cfg = loadRelayConfig(home);
    const pi = args.indexOf("--port");
    if (pi >= 0 && args[pi + 1]) cfg.port = Number(args[pi + 1]) || cfg.port;
    const r = await startRelay({ home, config: cfg });
    if (!r.ok) return `启动失败: ${r.error}`;
    return `中继已启动: ${r.url}\n按 Ctrl+C 停止。`;
  }
  return `未知命令: ${cmd}\n${await relayCli(["help"], opts)}`;
}
