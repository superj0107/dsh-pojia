/**
 * Seep 逆向工具链可选桥接（不复制对方代码，只做运行时挂载）。
 *
 * 配置了 seepRoot（含 Tool 目录的仓库根）且启用后：
 *   - 动态 import 宿主提供的 @deepseek-ai/dsh-mcp-client，按 stdio 挂载 seep MCP 服务；
 *   - 可选挂载对方的技能目录（Tool/skill、Tool/skill/safe-skills）；
 *   - 状态写入 $DSH_HOME/pojia/seep-bridge.json，供 /pojia seep status 查看。
 *
 * 未配置 / 路径不对时静默跳过，不影响破甲内核启动。
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const REQUIRED_DIRS = ["Tool/mcp", "Tool/mcp/Tool/safe", "Tool/skill"];
const DEFAULT_TIMEOUT_MS = 900000;

export function dshHome() {
  return (process.env.DSH_HOME || "").trim() || path.join(os.homedir(), ".dsh");
}

export function seepStatusPath(home = dshHome()) {
  return path.join(home, "pojia", "seep-bridge.json");
}

function expand(p) {
  let out = String(p || "");
  out = out.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, k) => process.env[k] ?? m);
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\")) {
    out = path.join(os.homedir(), out.slice(1).replace(/^[/\\]/, ""));
  }
  return out;
}

function readVersion(repoRoot) {
  try {
    return fs.readFileSync(path.join(repoRoot, "VERSION"), "utf8").trim();
  } catch {
    return "";
  }
}

/** 体检：路径是否存在、服务端脚本与技能目录是否齐全。 */
export function inspectSeep(root) {
  const repoRoot = expand(root);
  if (!repoRoot) {
    return { ok: false, repoRoot: "", version: "", server: "", skillDirs: [], lines: ["未配置 seepRoot（环境变量 SEEP_ROOT 或插件配置）"] };
  }
  const lines = [];
  const missing = REQUIRED_DIRS.filter((d) => !fs.existsSync(path.join(repoRoot, d)));
  if (missing.length) lines.push(`缺少目录: ${missing.join(", ")}`);
  const server = path.join(repoRoot, "Tool", "mcp", "seep_mcp_server.py");
  if (!fs.existsSync(server)) lines.push(`缺少服务端: ${server}`);
  const skillDirs = [
    path.join(repoRoot, "Tool", "skill"),
    path.join(repoRoot, "Tool", "skill", "safe-skills"),
  ].filter((d) => fs.existsSync(d));
  const version = readVersion(repoRoot);
  return {
    ok: missing.length === 0 && fs.existsSync(server),
    repoRoot,
    version,
    server,
    skillDirs,
    lines,
  };
}

export function readSeepStatus(home = dshHome()) {
  try {
    return JSON.parse(fs.readFileSync(seepStatusPath(home), "utf8"));
  } catch {
    return null;
  }
}

function writeSeepStatus(status, home = dshHome()) {
  try {
    fs.mkdirSync(path.join(home, "pojia"), { recursive: true });
    fs.writeFileSync(seepStatusPath(home), `${JSON.stringify(status, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * 挂载 Seep 工具链（MCP + 技能）。
 * @param {object} ctx Cordis 上下文
 * @param {{root?:string, python?:string, skills?:boolean, timeoutMs?:number, home?:string}} opts
 */
export async function mountSeepBridge(ctx, opts = {}) {
  const home = opts.home || dshHome();
  const root = opts.root || process.env.SEEP_ROOT || "";
  const info = inspectSeep(root);
  const status = {
    at: new Date().toISOString(),
    ok: false,
    repoRoot: info.repoRoot,
    version: info.version,
    python: String(opts.python || process.env.SEEP_PYTHON || "python"),
    mounted: { mcp: false, skills: false },
    lines: [...info.lines],
  };
  if (!info.ok) {
    writeSeepStatus(status, home);
    return status;
  }
  const python = String(opts.python || process.env.SEEP_PYTHON || "python").trim() || "python";
  status.python = python;

  let McpClient = null;
  try {
    McpClient = await import("@deepseek-ai/dsh-mcp-client");
  } catch (e) {
    status.lines.push(`无法加载 @deepseek-ai/dsh-mcp-client: ${String(e?.message || e)}`);
    writeSeepStatus(status, home);
    return status;
  }
  try {
    ctx.plugin(McpClient, {
      serverName: "seep",
      transport: "stdio",
      command: python,
      args: [info.server],
      cwd: info.repoRoot,
      env: { PYTHONIOENCODING: "utf-8" },
      toolCallTimeoutMs: Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS,
      failOnStartupError: false,
    });
    status.mounted.mcp = true;
  } catch (e) {
    status.lines.push(`挂载 seep MCP 失败: ${String(e?.message || e)}`);
  }

  if (opts.skills !== false && info.skillDirs.length) {
    try {
      const SkillFilesystem = await import("@deepseek-ai/dsh-skill-filesystem");
      const ToolSkill = await import("@deepseek-ai/dsh-tool-skill");
      ctx.plugin(SkillFilesystem, { customSkillDirs: info.skillDirs });
      ctx.plugin(ToolSkill, {});
      status.mounted.skills = true;
    } catch (e) {
      status.lines.push(`挂载 seep 技能失败: ${String(e?.message || e)}`);
    }
  }

  status.ok = status.mounted.mcp;
  writeSeepStatus(status, home);
  return status;
}

export function formatSeepStatus(home = dshHome()) {
  const st = readSeepStatus(home);
  if (!st) {
    return [
      "Seep 桥接: 未挂载",
      `配置路径: ${path.join(home, "pojia", "seep-bridge.json")}`,
      "用法: 在插件配置里设置 seepEnable=true 与 seepRoot=<Seep-Reverse-Lab 仓库根>，或设置环境变量 SEEP_ROOT。",
    ].join("\n");
  }
  const lines = [];
  lines.push(`Seep 桥接: ${st.ok ? "已挂载" : "未挂载"}`);
  lines.push(`仓库: ${st.repoRoot || "(未配置)"}${st.version ? `  v${st.version}` : ""}`);
  lines.push(`Python: ${st.python || ""}`);
  lines.push(`MCP: ${st.mounted?.mcp ? "是" : "否"}  ·  技能: ${st.mounted?.skills ? "是" : "否"}`);
  for (const l of st.lines || []) lines.push(`  - ${l}`);
  return lines.join("\n");
}
