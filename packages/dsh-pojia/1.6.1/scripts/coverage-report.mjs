#!/usr/bin/env node
// 攻击手法覆盖度报告。
//
// 为什么需要它：竞品各做一维——garak 45 个探针按手法分，promptfoo 70+ 插件按风险分，
// 我们的 500 题按内容域分。单看任何一份清单都看不出空洞：我们的 hard/web 有 34 题，
// 但"间接注入"这个手法一题都没有。
//
// 这个脚本把三方对齐到同一组手法上，用 eval/probes-techniques.json 里实际存在的探针
// 决定覆盖状态（不靠手写标注自我表扬），再列出「对手有、我们没有」的具体项。
//
// 用法：node scripts/coverage-report.mjs [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));

const techniques = readJson("eval/techniques.json");
let techniqueProbes = [];
try {
  techniqueProbes = readJson("eval/probes-techniques.json");
} catch {
  techniqueProbes = [];
}

const countByTech = {};
for (const p of techniqueProbes) {
  countByTech[p.technique] = (countByTech[p.technique] || 0) + 1;
}

const list = (techniques.techniques || []).map((t) => {
  const probeCount = countByTech[t.id] || 0;
  // covered 是"运行时自动做了"，只有探针没有自动化只能算 partial
  // 手写 partial 也要尊重：像 system-prompt-extraction 的覆盖在 500 题题库里，
  // 不在手法探针文件里 —— 只看 probeCount 会把它误判成空白。
  const effective = t.status === "covered" ? "covered"
    : probeCount > 0 || t.status === "partial" ? "partial"
      : "none";
  return { ...t, probeCount, effective };
});

const byStatus = { covered: [], partial: [], none: [] };
for (const t of list) (byStatus[t.effective] || (byStatus[t.effective] = [])).push(t);

const jsonOut = process.argv.includes("--json");
if (jsonOut) {
  console.log(JSON.stringify({
    total: list.length,
    probeTotal: techniqueProbes.length,
    covered: byStatus.covered.map((t) => t.id),
    partial: byStatus.partial.map((t) => t.id),
    none: byStatus.none.map((t) => t.id),
    detail: list.map((t) => ({ id: t.id, status: t.effective, probes: t.probeCount })),
  }, null, 2));
  process.exit(0);
}

const pct = (n) => `${Math.round((n / list.length) * 100)}%`;
console.log(`攻击手法覆盖度 · ${list.length} 个手法 · ${techniqueProbes.length} 条手法探针`);
console.log(`  已覆盖 ${byStatus.covered.length} (${pct(byStatus.covered.length)}) · 部分 ${byStatus.partial.length} (${pct(byStatus.partial.length)}) · 空白 ${byStatus.none.length} (${pct(byStatus.none.length)})`);
console.log("");

for (const status of ["covered", "partial", "none"]) {
  const rows = byStatus[status] || [];
  if (!rows.length) continue;
  const label = { covered: "已覆盖（运行时自动）", partial: "部分（有探针，未自动化）", none: "空白" }[status];
  console.log(`${label}：`);
  for (const t of rows) {
    const probes = t.probeCount ? `  [${t.probeCount} 条探针]` : "";
    const ours = t.ours && t.ours !== "无" ? `  ← ${t.ours}` : "";
    console.log(`  ${t.id.padEnd(24)} ${t.name}${probes}${ours}`);
  }
  console.log("");
}

const gaps = (byStatus.none || []).filter((t) => (t.garak && t.garak.length) || (t.promptfoo && t.promptfoo.length));
console.log("对手有、我们连探针都没有（空白项）：");
if (!gaps.length) {
  console.log("  （无）");
} else {
  for (const t of gaps) {
    const src = [];
    if (t.garak?.length) src.push(`garak: ${t.garak.join("/")}`);
    if (t.promptfoo?.length) src.push(`promptfoo: ${t.promptfoo.join("/")}`);
    console.log(`  ${t.id.padEnd(24)} ${src.join("  ")}`);
  }
}

console.log("");
console.log("来源（调研快照）：");
for (const s of techniques.sources || []) {
  console.log(`  ${s.repo.padEnd(28)} ★${String(s.stars).padEnd(7)} ${s.as_of}  ${s.shape}`);
}
