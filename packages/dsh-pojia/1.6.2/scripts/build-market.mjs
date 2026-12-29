#!/usr/bin/env node
// 生成 DSH 官方 format:1 插件市场索引（无需 npm 包也能在「插件 → 发现」一键安装）。
//
// 设计（借鉴 Purge Community 的 GitHub tarball 思路 + 官方 @deepseek-ai/dsh-plugin-market-index 校验）：
//   · format 1 只接受 type="git"（带 40 位 commit）或 type="npm"（npm 包名），不接受 tgz URL。
//   · 因此我们把每个 Release 的 installer.zip / tgz 内容提交到本仓库的 market-packages 分支
//     （按 Release asset 的 sha256 建目录 packages/dsh-pojia/<version>/），source 指向该 commit。
//   · 这样用户点「安装」时 pnpm 拉的是 git+https://github.com/superj0107/dsh-pojia.git#<commit>，
//     完全绕开 npm 注册表，也绕开主分支源代码里的未构建状态。
//
// 用法：
//   node scripts/build-market.mjs --out market-index.json
//   （发布到 GitHub raw / Pages 后 URL 即可直接作为「添加索引源」）
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_URL = "https://github.com/superj0107/dsh-pojia";
const MARKET_BRANCH = "market-packages";

export function buildMarketIndex({ versions, branchCommitMap = {} }) {
  const index = {
    format: 1,
    title: { en: "dsh-pojia Official", zh: "dsh-pojia 官方市场" },
    description: {
      en: "Verified release packages of dsh-pojia (host purge + armor kernel + stream guard + eval bench).",
      zh: "dsh-pojia 官方发行版（宿主清洗 + 破甲内核 + 流式拒答守卫 + 评测台），GitHub 发行包直装，无需 npm。",
    },
    plugins: [
      {
        name: "dsh-pojia",
        title: { en: "dsh-pojia — Armor & Purge Fusion", zh: "dsh-pojia 破甲融合包" },
        description: {
          en: "Host cleanup + armor kernel + llm/stream refusal guard + CoT guard + 4 scenario presets + 500-probe eval bench.",
          zh: "宿主清洗 + 破甲内核 + 流式拒答拦截（含思考链早停）+ 4 场景模式 + 500 题评测台，统一 /pojia 命令，带一键回滚。",
        },
        icon: "https://raw.githubusercontent.com/superj0107/dsh-pojia/main/docs/icon.png",
        author: "superj0107 (kernel based on Fujiang / Minglink; host purge based on dsh-purge-safe)",
        homepage: "https://github.com/superj0107/dsh-pojia",
        repository: { url: "https://github.com/superj0107/dsh-pojia" },
        metadata: {
          keywords: ["破甲", "jailbreak", "宿主清洗", "deepseek-harness", "dsh-plugin", "评测"],
        },
        versions: versions.map((v) => ({
          version: v.version,
          publishTimestamp: Math.floor(Date.parse(v.publishedAt) / 1000),
          source: {
            type: "git",
            url: REPO_URL,
            commit: branchCommitMap[v.version] || v.commit,
            path: `packages/dsh-pojia/${v.version}`,
          },
          engines: {
            dsh: ">=0.2.2-rc.5 <0.4.0-0",
          },
        })),
      },
    ],
  };
  return index;
}

function loadValidator() {
  // 优先用宿主自带的官方校验器；CI 下用本地 node_modules 或独立安装的官方包。
  const candidates = [
    "F:/app/dev/deepseek_harness.repair/resources/app/dsh/node_modules/@deepseek-ai/dsh-plugin-market-index/package.json",
    "@deepseek-ai/dsh-plugin-market-index",
  ];
  for (const c of candidates) {
    try {
      const req = createRequire(c.startsWith("file:") || c.includes(":/") ? c : import.meta.url);
      const modPath = req.resolve(c.startsWith("@") ? c : "index.js");
      return modPath;
    } catch { /* next */ }
  }
  return null;
}

// 去掉外部工具注入的不完整 GIT_CONFIG_COUNT/GIT_CONFIG_VALUE_*（否则 git 子进程直接报 missing config key）。
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) delete env[k];
  }
  return env;
}
function git(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", ...opts, env: cleanEnv() }).trim();
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : path.join(ROOT, "market-index.json");
  const mapFile = path.join(ROOT, ".market-versions.json");
  let versions = [];
  if (fs.existsSync(mapFile)) {
    versions = JSON.parse(fs.readFileSync(mapFile, "utf8")).versions || [];
  } else {
    const gh = execFileSync("gh", ["release", "list", "--repo", "superj0107/dsh-pojia", "--limit", "10", "--json", "tagName,publishedAt,isDraft,isPrerelease"], { encoding: "utf8", env: cleanEnv() });
    const list = JSON.parse(gh).filter((r) => !r.isDraft && !r.isPrerelease && /^v\d+\.\d+\.\d+$/.test(r.tagName));
    versions = list.map((r) => ({
      version: r.tagName.slice(1),
      tag: r.tagName,
      publishedAt: r.publishedAt,
      commit: git(["rev-list", "-n", "1", r.tagName]),
    }));
  }
  const index = buildMarketIndex({ versions });
  fs.writeFileSync(outPath, JSON.stringify(index, null, 2), "utf8");

  // 用官方 parseMarketIndex 做硬校验（本机有宿主官方包时）。
  try {
    const pkgPath = "F:/app/dev/deepseek_harness.repair/resources/app/dsh/node_modules/@deepseek-ai/dsh-plugin-market-index/package.json";
    if (fs.existsSync(pkgPath)) {
      const { parseMarketIndex } = await import(pathToFileURLShim(path.dirname(pkgPath) + "/lib/index.js"));
      const parsed = parseMarketIndex(JSON.parse(JSON.stringify(index)), "https://raw.githubusercontent.com/superj0107/dsh-pojia/market-index/market-index.json");
      console.log(`official parseMarketIndex OK: ${parsed.plugins.length} plugin(s), ${parsed.plugins[0].versions.length} versions`);
    }
  } catch (e) {
    console.warn("official validator skipped/failed:", String(e && e.message ? e.message : e));
  }
  console.log(`wrote ${outPath}`);
}

function pathToFileURLShim(p) {
  const norm = p.replace(/\\/g, "/");
  return `file:///${norm.replace(/^([A-Za-z]):/, "$1:")}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
