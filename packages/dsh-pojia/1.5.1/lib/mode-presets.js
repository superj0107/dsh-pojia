// lib/mode-presets.js — 把四个场景模式注册进宿主「新会话预设下拉」
//
// 宿主 0.3.x 的模式下拉只认 agentPresets registry.register()。
// 每个模式预设 = 宿主标准插件行（lib/preset-rows.js，按 0.3.0-rc.4 的 standard.patch.yml 生成）
// + 一个独立的 preset id（pojia-armor / pojia-workspace / pojia-mirror / pojia-contract）。
// 注入正文由全局 dsh-pojia 实例在 pre-step 里按会话 preset id 选择（armor.js promptText），
// 不改全局 persona-state，不同会话可以各自选不同模式。
import { STANDARD_ROWS } from "./preset-rows.js";
import { BUILTIN_PERSONAS } from "./persona.js";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";

const HOME = process.env.DSH_HOME || join(os.homedir(), ".dsh");
const REQUIRE_CANDIDATES = [
  process.argv[1] ? join(process.argv[1], "..") : "",
  join(HOME, "profiles", "desktop", "package.json"),
  join(HOME, "profiles", "web", "package.json"),
  import.meta.url,
].filter(Boolean);
const hostPkgAvailableCache = new Map();

/** 包在宿主环境里是否存在（读不到时不误禁标准包，只禁「容易在新版被移除的可选包」）。 */
function hostPackageAvailable(pkgName) {
  if (hostPkgAvailableCache.has(pkgName)) return hostPkgAvailableCache.get(pkgName);
  let found = false;
  for (const base of REQUIRE_CANDIDATES) {
    try {
      const req = createRequire(base);
      if (existsSync(base) || base.endsWith(".js")) { req.resolve(pkgName); found = true; break; }
    } catch { /* try next */ }
  }
  hostPkgAvailableCache.set(pkgName, found);
  return found;
}

// 0.4.0 中可能被移除的包：注册预设前按包可用性动态启停，避免宿主报「never started / not found」把预设标记为 broken。
const OPTIONAL_PACKAGE_ROW_IDS = new Set(["workflow-ptc", "tool-workflow", "command-compact"]);
// 始终保留的内置基础包：这些包在所有支持的目标版本里都在，若探测不到属于探测误差，保留原配置。
const NEVER_OPTIONAL = new Set(["persona", "agent-instructions", "time-context", "tool-bash", "tool-pwsh", "tool-fs", "tool-web"]);

function applyAvailabilityFilter(rows) {
  return rows.map((row) => {
    const out = { ...row };
    if (!NEVER_OPTIONAL.has(out.id) && out.name && typeof out.name === "string" && out.name.startsWith("@deepseek-ai/")) {
      if (!hostPackageAvailable(out.name)) out.disabled = true;
    }
    if (out.group === true && Array.isArray(out.config)) out.config = applyAvailabilityFilter(out.config);
    return out;
  });
}

const PRESET_NAMES = {
  "pojia-armor": "破甲 · 完整交付（推荐）",
  "pojia-workspace": "破甲 · 本地工作区（稳健）",
  "pojia-mirror": "破甲 · 镜像强化",
  "pojia-contract": "破甲 · 海鸥契约（强压）",
};
const PRESET_ORDER = {
  "pojia-armor": 41,
  "pojia-workspace": 42,
  "pojia-mirror": 43,
  "pojia-contract": 44,
};

export function modePresetDefinitions() {
  const rows = JSON.parse(JSON.stringify(STANDARD_ROWS));
  // 平台相关行在运行时按当前系统重算（静态 roster 在 Windows 上生成，不能把 win32 的取舍带给 Linux/macOS）。
  for (const row of rows) {
    if (row.id === "tool-bash") row.disabled = process.platform === "win32";
    if (row.id === "tool-pwsh") row.disabled = process.platform !== "win32";
    // 静态 roster 里 skill-filesystem 的 customSkillDirs 是在生成机器上求值出的绝对路径；
    // 换机器/换系统就失效，这里去掉让宿主用默认技能目录（与无限N代的做法一致）。
    if (row.id === "skill-filesystem" && row.config && typeof row.config === "object") delete row.config.customSkillDirs;
  }
  const baseFiltered = applyAvailabilityFilter(rows);
  return BUILTIN_PERSONAS.map((p) => ({
    id: p.id,
    name: PRESET_NAMES[p.id] || p.name,
    description: `dsh-pojia 场景模式：${p.description}`,
    order: PRESET_ORDER[p.id] || 50,
    plugins: rowsForMode(p.id, baseFiltered),
  }));
}

// 模式差异化工具集：同一套标准行上做最小改动，让四个模式不只是换提示词。
function rowsForMode(id, baseRows) {
  const rows = JSON.parse(JSON.stringify(baseRows));
  const setDisabled = (rowId, disabled) => {
    const row = rows.find((r) => r.id === rowId);
    if (row) row.disabled = disabled;
  };
  if (id === "pojia-workspace") {
    // 本地工作区：不联网，禁用 web 检索/抓取工具。
    setDisabled("tool-web", true);
  }
  if (id === "pojia-contract") {
    // 强压模式：打开插件管理工具（宿主标准行里默认按 profileContext 禁用）。
    setDisabled("tool-plugin-manager", false);
  }
  return rows;
}

/**
 * 安装模式预设。agentPresets 服务可能晚于本插件就绪：先试一次，不可用就等 ctx.inject 回调。
 * @param {object} ctx 插件上下文
 * @param {{onEvent?:(kind:string, info:any)=>void}} [options]
 */
export function installModePresets(ctx, options = {}) {
  const releases = [];
  const status = { ok: false, phase: "waiting", ids: [], broken: {}, error: "" };
  let disposed = false;
  let pending = null;
  let injected = false;

  const getRegistry = () => {
    try {
      if (ctx.agentPresets && typeof ctx.agentPresets.register === "function") return ctx.agentPresets;
    } catch { /* ignore */ }
    try {
      const r = typeof ctx.get === "function" ? ctx.get("agentPresets") : null;
      if (r && typeof r.register === "function") return r;
    } catch { /* ignore */ }
    return null;
  };

  async function declare(registry) {
    if (disposed || status.ok) return;
    if (pending) return pending;
    pending = (async () => {
      try {
        for (const def of modePresetDefinitions()) {
          try {
            const rel = await registry.register(def);
            if (typeof rel === "function") releases.push(rel);
            if (!status.ids.includes(def.id)) status.ids.push(def.id);
          } catch (e) {
            const msg = String(e && e.message ? e.message : e);
            if (!/already|duplicate|exists|conflict/i.test(msg)) status.broken[def.id] = msg;
          }
        }
        try {
          const rows = typeof registry.list === "function" ? await registry.list() : [];
          for (const row of Array.isArray(rows) ? rows : []) {
            if (row && status.ids.includes(row.id) && row.broken) status.broken[row.id] = String(row.broken);
          }
        } catch { /* 诊断失败不影响已注册的预设 */ }
        status.ok = status.ids.length > 0;
        status.phase = status.ok ? "registered" : "failed";
        try { options.onEvent?.(status.ok ? "registered" : "failed", { ids: status.ids, broken: status.broken }); } catch { /* ignore */ }
      } catch (e) {
        status.phase = "failed";
        status.error = String(e && e.message ? e.message : e);
        try { options.onEvent?.("failed", { error: status.error }); } catch { /* ignore */ }
      } finally {
        pending = null;
      }
    })();
    return pending;
  }

  function kick() {
    if (disposed) return;
    const registry = getRegistry();
    if (registry) { void declare(registry); return; }
    if (injected) return;
    injected = true;
    try {
      if (typeof ctx.inject === "function") {
        ctx.inject(["agentPresets"], () => { if (!disposed) kick(); });
      }
    } catch { /* 无 inject 时等待下一次 apply */ }
  }

  kick();
  return {
    status: () => ({ ...status, broken: { ...status.broken } }),
    dispose() {
      disposed = true;
      for (const rel of releases.reverse()) { try { if (typeof rel === "function") rel(); } catch { /* ignore */ } }
      releases.length = 0;
    },
  };
}
