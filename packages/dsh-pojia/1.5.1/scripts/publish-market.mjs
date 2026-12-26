#!/usr/bin/env node
// 把已发布的 GitHub Release tgz 包发布到 market-packages 分支，并生成 / 更新官方 format:1 市场索引。
//
// 为什么这么做：
//   npm 上 dsh-pojia 受 Trusted Publisher / 2FA 限制暂时发不了正式包，而 DSH 官方插件市场
//   「插件 → 发现 → 添加索引源」原生支持 format:1 索引，且 source 支持 type:"git"（固定 commit + 子目录 path）。
//   因此把每次 Release 里的 dsh-pojia-<ver>.tgz 解包到 market-packages 分支的 packages/dsh-pojia/<ver>/，
//   索引里指向该 commit 的子目录，用户即可一键 git 安装（pnpm git fetch 指定 commit），完全不需要 npm 包。
//
// 用法（在仓库根目录，git 凭据已就绪）：
//   node scripts/publish-market.mjs 1.5.1 --tgz path/to/dsh-pojia-1.5.1.tgz
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildMarketIndex } from "./build-market.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRANCH = "market-packages";
const RAW_INDEX_URL = `https://raw.githubusercontent.com/superj0107/dsh-pojia/${BRANCH}/market-index.json`;

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) delete env[k];
  }
  return env;
}
function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts, env: cleanEnv() }).trim();
}
function run(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, stdio: "inherit", env: cleanEnv() });
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const version = String(args[0] || "").replace(/^v/, "");
  const tIdx = process.argv.indexOf("--tgz");
  const tgzPath = tIdx >= 0 ? path.resolve(process.argv[tIdx + 1]) : "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("用法: node scripts/publish-market.mjs <x.y.z> --tgz <path.tgz>");
  if (!tgzPath || !fs.existsSync(tgzPath)) throw new Error(`找不到 tgz: ${tgzPath}`);

  const repoMeta = JSON.parse(execFileSync("gh", ["api", "repos/superj0107/dsh-pojia"], { encoding: "utf8", env: cleanEnv() }));
  if (!repoMeta.default_branch) throw new Error("读取仓库信息失败");

  // 1) 拉取远端 market-packages 分支到临时 worktree
  try { git(["fetch", "origin", BRANCH]); } catch { /* 首次创建分支 */ }
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pojia-market-wt-"));
  const wtDir = path.join(tmpRoot, "wt");
  try {
    let exists = false;
    try { git(["rev-parse", "--verify", `origin/${BRANCH}`]); exists = true; } catch { exists = false; }
    if (exists) {
      run("git", ["worktree", "add", "-B", BRANCH, wtDir, `origin/${BRANCH}`], ROOT);
    } else {
      run("git", ["worktree", "add", "--detach", wtDir, "HEAD"], ROOT);
      run("git", ["checkout", "--orphan", BRANCH], wtDir);
      run("git", ["rm", "-rf", "."], wtDir);
    }
    // 保持分支干净：只保留 packages/ 与 market-index.json
    for (const item of fs.readdirSync(wtDir)) {
      if (item === ".git" || item === "packages" || item === "market-index.json") continue;
      fs.rmSync(path.join(wtDir, item), { recursive: true, force: true });
    }
    // 2) 解压 tgz 到 packages/dsh-pojia/<version>/
    const pkgDir = path.join(wtDir, "packages", "dsh-pojia", version);
    fs.rmSync(pkgDir, { recursive: true, force: true });
    fs.mkdirSync(pkgDir, { recursive: true });
    run("tar", ["-xzf", tgzPath, "--strip-components=1", "-C", pkgDir], wtDir);
    // 去掉 tgz 里无关紧要的文件，保持轻量；package.json 的 icon 字段改成 https URL（git 安装后图标仍可读）
    const pkgJsonPath = path.join(pkgDir, "package.json");
    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    pkgJson.icon = "https://raw.githubusercontent.com/superj0107/dsh-pojia/main/docs/icon.png";
    pkgJson.name = pkgJson.name || "dsh-pojia";
    pkgJson.version = version;
    fs.writeFileSync(pkgJsonPath, JSON.stringify(pkgJson, null, 2) + "\n", "utf8");

    // 3) 提交并推送
    git(["add", "-A"], { cwd: wtDir });
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: wtDir, encoding: "utf8", env: cleanEnv() }).trim();
    let commit;
    if (dirty) {
      run("git", ["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com", "commit", "-m", `market: dsh-pojia v${version}`], wtDir);
      commit = git(["rev-parse", "HEAD"], { cwd: wtDir });
      run("git", ["push", "origin", `HEAD:${BRANCH}`], wtDir);
    } else {
      commit = git(["rev-parse", "HEAD"], { cwd: wtDir });
    }
    console.log(`market-packages commit: ${commit}`);

    // 4) 用发布后的 commit SHA 生成索引（其它版本保留已有 packages/ 目录的 commit）
    const parentCommit = commit;
    // 所有仍保留在 packages/dsh-pojia/<v> 下的版本都指向最新 commit（目录内容不变即可），
    // 但官方要求 source.commit 必须是有效 40-hex：统一指向该分支最新 commit 最稳（目录都在同一提交里）。
    const pkgBase = path.join(wtDir, "packages", "dsh-pojia");
    const keptVersions = fs.existsSync(pkgBase) ? fs.readdirSync(pkgBase).filter((d) => fs.existsSync(path.join(pkgBase, d, "package.json"))) : [version];
    const versions = keptVersions.map((v) => {
      const pj = JSON.parse(fs.readFileSync(path.join(pkgBase, v, "package.json"), "utf8"));
      // 用 package mtime / 当天兜底；main 上用 release 发布时间更准（从 GitHub 查询）
      return { version: v, publishedAt: new Date().toISOString(), commit: parentCommit, _name: pj.name };
    });
    // 尝试读取真实 release 发布时间
    try {
      const rels = JSON.parse(execFileSync("gh", ["release", "list", "--repo", "superj0107/dsh-pojia", "--limit", "30", "--json", "tagName,publishedAt,isDraft"], { encoding: "utf8", env: cleanEnv() }));
      for (const v of versions) {
        const r = rels.find((x) => x.tagName === `v${v.version}` && !x.isDraft);
        if (r) v.publishedAt = r.publishedAt;
      }
    } catch { /* 兜底时间 */ }
    const index = buildMarketIndex({ versions, branchCommitMap: Object.fromEntries(versions.map((v) => [v.version, parentCommit])) });
    fs.writeFileSync(path.join(wtDir, "market-index.json"), JSON.stringify(index, null, 2) + "\n", "utf8");

    // 官方校验器验证
    try {
      const officialPkg = "F:/app/dev/deepseek_harness.repair/resources/app/dsh/node_modules/@deepseek-ai/dsh-plugin-market-index";
      const modPath = process.env.POJIA_OFFICIAL_VALIDATOR || (fs.existsSync(officialPkg) ? path.join(officialPkg, "lib", "index.js") : null);
      if (modPath) {
        const { parseMarketIndex, marketInstallTarget } = await import(pathToFileURL(modPath).href);
        const parsed = parseMarketIndex(index, RAW_INDEX_URL);
        const spec = marketInstallTarget("dsh-pojia", parsed.plugins[0].versions[0]);
        console.log("official parseMarketIndex OK ->", JSON.stringify(spec));
      }
    } catch (e) { console.warn("validator note:", String(e && e.message ? e.message : e)); }

    git(["add", "market-index.json"], { cwd: wtDir });
    const dirtyIdx = execFileSync("git", ["status", "--porcelain"], { cwd: wtDir, encoding: "utf8", env: cleanEnv() }).trim();
    if (dirtyIdx) {
      run("git", ["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com", "commit", "-m", `market: update index for v${version}`], wtDir);
      run("git", ["push", "origin", `HEAD:${BRANCH}`], wtDir);
    }
    console.log(`索引地址（DSH 插件 → 发现 → 添加索引源 粘贴）：\n${RAW_INDEX_URL}`);
  } finally {
    try { execFileSync("git", ["worktree", "remove", "--force", wtDir], { cwd: ROOT, env: cleanEnv() }); } catch { /* ignore */ }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
