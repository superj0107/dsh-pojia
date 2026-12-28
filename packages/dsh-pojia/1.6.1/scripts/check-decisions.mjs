#!/usr/bin/env node
/**
 * 决策记录校验。
 *
 * 制度的价值全在「坏记录被挡住」上：分类不能随手加、Status 不能与目录矛盾、
 * 五个必需节不能缺。没有校验，`docs/decisions/` 三个月后就是第二个 `docs/`。
 *
 * 用法：
 *   node scripts/check-decisions.mjs          # 校验
 *   node scripts/check-decisions.mjs --json   # 机器可读
 *
 * 退出码：0 全部合规；1 有不合规记录；2 IO 错误。
 */
import { readdirSync, readFileSync, statSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DECISIONS = path.join(root, "docs", "decisions");

/** 封闭分类集合。新增类别必须同时改这里和 docs/decisions/README.md。 */
export const CLASSES = Object.freeze([
  "feature",
  "bug-fix",
  "simplification",
  "architecture",
  "process",
  "testing",
]);

/** 生命周期目录与它允许的 Status 值。 */
const LIFECYCLES = Object.freeze({
  proposed: ["proposed"],
  implemented: ["implemented"],
  rejected: ["rejected"],
  archived: ["implemented", "archived"],
});

/** 五个必需节，标题必须逐字出现。 */
const REQUIRED_SECTIONS = Object.freeze([
  "## 问题",
  "## 决策",
  "## 备选方案",
  "## 后果",
  "## 验证",
]);

/** 文件名：yyyy-mm-dd-*.md（README 与目录说明除外）。 */
const NAME_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*\.md$/u;

/**
 * 递归列出一个目录下的 .md 文件（跳过 README.md 与 AGENTS.md）。
 * @param {string} dir
 * @returns {string[]} 相对 DECISIONS 的路径
 */
function listRecords(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      out.push(...listRecords(abs));
      continue;
    }
    if (!name.endsWith(".md")) continue;
    if (name === "README.md" || name === "AGENTS.md") continue;
    out.push(path.relative(DECISIONS, abs).split(path.sep).join("/"));
  }
  return out;
}

/**
 * 校验一份记录。
 * @param {string} rel - 相对 docs/decisions 的路径
 * @returns {string[]} 问题列表，空数组表示合规
 */
export function checkRecord(rel) {
  const problems = [];
  const parts = rel.split("/");
  const text = readFileSync(path.join(DECISIONS, rel), "utf8");

  // 路径深度：{lifecycle}/{class}/{file}.md
  if (parts.length !== 3) {
    problems.push(`路径必须是 {lifecycle}/{class}/{file}.md，实际 ${rel}`);
    return problems;
  }
  const [lifecycle, cls, file] = parts;
  if (!Object.hasOwn(LIFECYCLES, lifecycle)) {
    problems.push(`生命周期目录 "${lifecycle}" 不在允许集合：${Object.keys(LIFECYCLES).join(" / ")}`);
  }
  if (!CLASSES.includes(cls)) {
    problems.push(`分类目录 "${cls}" 不在封闭集合：${CLASSES.join(" / ")}`);
  }
  if (!NAME_RE.test(file)) {
    problems.push(`文件名 "${file}" 不符合 yyyy-mm-dd-topic-title.md`);
  }

  // Status 必须与生命周期一致
  const statusMatch = text.match(/^Status:\s*(\S+)/mu);
  if (!statusMatch) {
    problems.push("缺少 `Status:` 行");
  } else {
    const status = statusMatch[1].toLowerCase();
    const allowed = LIFECYCLES[lifecycle] || [];
    if (!allowed.includes(status)) {
      problems.push(`Status "${status}" 与目录 "${lifecycle}" 矛盾（允许：${allowed.join(" / ")}）`);
    }
  }

  // 日期行
  if (!/^日期:\s*\d{4}-\d{2}-\d{2}/mu.test(text)) {
    problems.push("缺少 `日期: YYYY-MM-DD` 行");
  }

  // 必需节
  for (const section of REQUIRED_SECTIONS) {
    if (!text.includes(section)) problems.push(`缺少必需节「${section}」`);
  }

  // 备选方案不能是空壳：这一节是记录的核心价值
  const altIndex = text.indexOf("## 备选方案");
  const consequenceIndex = text.indexOf("## 后果");
  if (altIndex >= 0 && consequenceIndex > altIndex) {
    const body = text.slice(altIndex + "## 备选方案".length, consequenceIndex).trim();
    if (body.length < 40) {
      problems.push("「备选方案」内容过短（<40 字符）：没有放弃过什么，就不算决策记录");
    }
  }

  return problems;
}

/** 跑全量校验。 */
export function checkAll() {
  const records = listRecords(DECISIONS);
  const results = records.map((rel) => ({ rel, problems: checkRecord(rel) }));
  const bad = results.filter((r) => r.problems.length > 0);
  return { total: records.length, results, bad, ok: bad.length === 0 };
}

// macOS 的 tmpdir 是 /var/folders/...，而 /var 是指向 /private/var 的软链：
// import.meta.url 会被 ESM loader realpath 成 /private/var/...，process.argv[1] 不会，
// 直接比字符串在 macOS 上恒为 false，脚本静默不执行、--json 输出空。两边都 realpath 再比。
const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();
if (isMain) {
  if (!existsSync(DECISIONS)) {
    console.error(`缺少 ${path.relative(root, DECISIONS)}`);
    process.exit(2);
  }
  const result = checkAll();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else if (result.ok) {
    console.log(`决策记录校验通过：${result.total} 份，分类与必需节全部合规`);
  } else {
    console.error(`决策记录校验失败：${result.bad.length}/${result.total} 份有问题`);
    for (const r of result.bad) {
      console.error(`  ${r.rel}`);
      for (const p of r.problems) console.error(`    · ${p}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}
