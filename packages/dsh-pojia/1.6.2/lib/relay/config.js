/**
 * 链路层中继配置：$DSH_HOME/pojia/relay.json
 *
 * 配置示例：
 * {
 *   "enabled": false,
 *   "host": "127.0.0.1",
 *   "port": 17890,
 *   "token": "自动生成",
 *   "rewrite": true,
 *   "refusalRetry": true,
 *   "refusalRetryAttempts": 3,
 *   "strategies": ["review-checklist", "design-review", "english-review"],
 *   "upstreams": {
 *     "openai": { "baseUrl": "https://api.example.com" }
 *   },
 *   "rules": [{ "from": "破解", "to": "授权链路审计" }]
 * }
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";

export function dshHome() {
  return (process.env.DSH_HOME || "").trim() || path.join(os.homedir(), ".dsh");
}

export function relayDir(home = dshHome()) {
  return path.join(home, "pojia");
}

export function relayConfigPath(home = dshHome()) {
  return path.join(relayDir(home), "relay.json");
}

export function relayStatusPath(home = dshHome()) {
  return path.join(relayDir(home), "relay-status.json");
}

export const DEFAULT_RELAY_CONFIG = Object.freeze({
  enabled: false,
  host: "127.0.0.1",
  port: 17890,
  token: "",
  rewrite: true,
  refusalRetry: true,
  refusalRetryAttempts: 3,
  strategies: ["review-checklist", "design-review", "english-review"],
  upstreams: {},
  rules: [],
});

/** 把外部输入归一化成可用配置：非法值回退默认，token 缺失时生成。 */
export function normalizeRelayConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const host = typeof src.host === "string" && src.host.trim() ? src.host.trim() : "127.0.0.1";
  let port = Number(src.port);
  if (!Number.isFinite(port) || port < 0 || port > 65535) port = DEFAULT_RELAY_CONFIG.port;
  port = Math.trunc(port);
  let token = typeof src.token === "string" ? src.token.trim() : "";
  const attempts = Number(src.refusalRetryAttempts);
  const strategies = Array.isArray(src.strategies)
    ? src.strategies.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim())
    : [...DEFAULT_RELAY_CONFIG.strategies];
  const upstreams = src.upstreams && typeof src.upstreams === "object" && !Array.isArray(src.upstreams)
    ? src.upstreams
    : {};
  const rules = Array.isArray(src.rules)
    ? src.rules.filter((r) => r && typeof r.from === "string" && r.from && typeof r.to === "string")
    : [];
  return {
    enabled: src.enabled === true,
    host,
    port,
    token,
    rewrite: src.rewrite !== false,
    refusalRetry: src.refusalRetry !== false,
    refusalRetryAttempts: Number.isFinite(attempts) ? Math.max(1, Math.min(5, Math.trunc(attempts))) : 3,
    strategies,
    upstreams,
    rules,
  };
}

export function loadRelayConfig(home = dshHome()) {
  const file = relayConfigPath(home);
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    raw = {};
  }
  return normalizeRelayConfig(raw);
}

export function saveRelayConfig(config, home = dshHome()) {
  const normalized = normalizeRelayConfig(config);
  if (!normalized.token) normalized.token = randomBytes(16).toString("hex");
  const dir = relayDir(home);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(relayConfigPath(home), `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return normalized;
}

export function readRelayStatus(home = dshHome()) {
  try {
    return JSON.parse(fs.readFileSync(relayStatusPath(home), "utf8"));
  } catch {
    return null;
  }
}

export function writeRelayStatus(status, home = dshHome()) {
  try {
    fs.mkdirSync(relayDir(home), { recursive: true });
    fs.writeFileSync(relayStatusPath(home), `${JSON.stringify(status, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export function clearRelayStatus(home = dshHome()) {
  try {
    fs.unlinkSync(relayStatusPath(home));
  } catch { /* 没有就不用删 */ }
}
