// lib/host-packages.js — 宿主 @deepseek-ai/* 可选包可用性探测 + 预设行自动禁用
//
// 目的：DSH 0.4.0 起移除了 workflow-ptc / tool-workflow / tool-ralph 等可选包。
// 预设（场景模式 / 红队演练台）里引用了不存在的包会被宿主标成 broken/never started；
// 注册前只对「已知可能被移除的可选包」探测，不存在就把对应行 disabled:true（行保留，宿主跳过）。
// 基础包一律不动：探测不到时宁可按原样保留，也不误禁核心工具行。
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(import.meta.url);
function homeDir() {
  return process.env.DSH_HOME || join(os.homedir(), ".dsh");
}
function candidates() {
  const home = homeDir();
  return [
    // process.argv[1] 是宿主入口文件（不是目录）：createRequire 会从它所在目录逐级向上找 node_modules。
    process.argv[1] || "",
    join(home, "profiles", "desktop", "package.json"),
    join(home, "profiles", "web", "package.json"),
    HERE,
  ].filter(Boolean);
}
const cache = new Map();

/** 包在宿主环境里是否存在（能 createRequire.resolve 到即算存在）。 */
export function hostPackageAvailable(pkgName) {
  if (cache.has(pkgName)) return cache.get(pkgName);
  let found = false;
  for (const base of candidates()) {
    try {
      const req = createRequire(base);
      if (existsSync(base) || base.endsWith(".js") || base.endsWith(".mjs")) {
        req.resolve(pkgName);
        found = true;
        break;
      }
    } catch { /* try next */ }
  }
  cache.set(pkgName, found);
  return found;
}

export function clearHostPackageCache() {
  cache.clear();
}

// 只在「宿主版本升级时可能被移除/改名」的可选包上做探测，避免误禁核心行。
export const OPTIONAL_HOST_PACKAGES = new Set([
  "@deepseek-ai/dsh-workflow-ptc",
  "@deepseek-ai/dsh-tool-workflow",
  "@deepseek-ai/dsh-workflow-worker-thread",
  "@deepseek-ai/dsh-workflow",
  "@deepseek-ai/dsh-tool-ralph",
  "@deepseek-ai/dsh-agent-tool-presentation",
]);

// 始终保留的内置基础包（双保险：即使调用方传 all:true 也不动它们）。
const NEVER_OPTIONAL = new Set(["persona", "agent-instructions", "time-context", "tool-bash", "tool-pwsh", "tool-fs", "tool-web"]);

/**
 * 递归过滤预设行：只对 OPTIONAL_HOST_PACKAGES（或 opts.all 时的 @deepseek-ai/*）做可用性探测，
 * 解析不到的置 disabled:true。
 * @param {Array} rows
 * @param {{neverOptional?: Set<string>, all?: boolean}} [opts]
 */
export function filterMissingHostPackages(rows, opts = {}) {
  const keep = opts.neverOptional || NEVER_OPTIONAL;
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const out = { ...row };
    if (!keep.has(out.id) && out.name && typeof out.name === "string" && out.name.startsWith("@deepseek-ai/")) {
      const shouldCheck = opts.all === true || OPTIONAL_HOST_PACKAGES.has(out.name);
      if (shouldCheck && !hostPackageAvailable(out.name)) out.disabled = true;
    }
    if (out.group === true && Array.isArray(out.config)) out.config = filterMissingHostPackages(out.config, opts);
    return out;
  });
}
