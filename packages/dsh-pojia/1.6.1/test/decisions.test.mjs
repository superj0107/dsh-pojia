// 决策记录制度测试。
//
// 制度本身要被验证，否则它只是几张约束不到任何人的 markdown。
// 断言覆盖：现有记录合规、坏记录会被拦（分类/Status/必需节/文件名）、备选方案不能是空壳。
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const script = path.join(root, "scripts", "check-decisions.mjs");

const FULL = `# 测试记录

Status: implemented
日期: 2026-12-07

## 问题

这里写当时遇到什么，为什么现有做法不够。

## 决策

选了什么。

## 备选方案

考虑过方案 A，但它每次升级都要重打补丁且失败方式是静默的，放弃。考虑过方案 B，它会让对话结构被污染，放弃。

## 后果

好处与代价。

## 验证

跑过什么。
`;

/**
 * 在临时目录里搭一份 docs/decisions 并跑校验。
 * @param {Record<string,string>} files - 相对 docs/decisions 的路径 → 内容
 */
function runWith(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "dec-"));
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  writeFileSync(path.join(dir, "scripts", "check-decisions.mjs"), readFileSync(script, "utf8"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, "docs", "decisions", rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
  }
  try {
    const text = execFileSync(process.execPath, [path.join(dir, "scripts", "check-decisions.mjs"), "--json"], { encoding: "utf8" });
    return { code: 0, json: JSON.parse(text) };
  } catch (e) {
    const text = String(e.stdout || "");
    return { code: e.status ?? 1, json: text ? JSON.parse(text) : null };
  }
}

test("decisions: 仓库里现有记录全部合规", () => {
  const out = execFileSync(process.execPath, [script, "--json"], { encoding: "utf8" });
  const r = JSON.parse(out);
  assert.equal(r.ok, true, JSON.stringify(r.bad, null, 2));
  assert.ok(r.total >= 1, "至少要有一份记录，否则制度是空的");
});

test("decisions: 合规记录能通过", () => {
  const { code } = runWith({ "implemented/architecture/2026-12-07-good.md": FULL });
  assert.equal(code, 0);
});

test("decisions: 分类不在封闭集合会被拦", () => {
  const { code, json } = runWith({ "implemented/refactor/2026-12-07-x.md": FULL });
  assert.equal(code, 1);
  assert.ok(json.bad[0].problems.some((p) => p.includes("封闭集合")));
});

test("decisions: Status 与目录矛盾会被拦", () => {
  const bad = FULL.replace("Status: implemented", "Status: proposed");
  const { code, json } = runWith({ "implemented/architecture/2026-12-07-x.md": bad });
  assert.equal(code, 1);
  assert.ok(json.bad[0].problems.some((p) => p.includes("矛盾")));
});

test("decisions: 缺必需节会被拦", () => {
  const bad = FULL.replace("## 备选方案", "## 其他");
  const { code, json } = runWith({ "implemented/architecture/2026-12-07-x.md": bad });
  assert.equal(code, 1);
  assert.ok(json.bad[0].problems.some((p) => p.includes("备选方案")));
});

test("decisions: 文件名不合规会被拦", () => {
  const { code, json } = runWith({ "implemented/architecture/native-seams.md": FULL });
  assert.equal(code, 1);
  assert.ok(json.bad[0].problems.some((p) => p.includes("yyyy-mm-dd")));
});

test("decisions: 备选方案是空壳会被拦", () => {
  const bad = FULL.replace(/## 备选方案\n\n[^#]+/, "## 备选方案\n\n无。\n\n");
  const { code, json } = runWith({ "implemented/architecture/2026-12-07-x.md": bad });
  assert.equal(code, 1);
  assert.ok(json.bad[0].problems.some((p) => p.includes("过短")));
});

test("decisions: README 不算记录，不被校验", () => {
  const { code, json } = runWith({
    "README.md": "# 制度说明\n",
    "implemented/architecture/2026-12-07-good.md": FULL,
  });
  assert.equal(code, 0);
  assert.equal(json.total, 1);
});
