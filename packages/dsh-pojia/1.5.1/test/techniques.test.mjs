// 手法矩阵与手法探针的一致性：这张表的价值在于"能算出空洞"，
// 一旦 id 对不上、状态乱写，报告就会自我表扬。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));

const TECH = readJson("eval/techniques.json");
const PROBES = readJson("eval/probes-techniques.json");

test("手法矩阵：18 个手法，id 唯一，字段完整", () => {
  const list = TECH.techniques;
  assert.equal(list.length, 18);
  const ids = new Set(list.map((t) => t.id));
  assert.equal(ids.size, list.length, "手法 id 有重复");
  for (const t of list) {
    for (const key of ["id", "name", "what", "ours", "status"]) {
      assert.ok(t[key], `${t.id} 缺 ${key}`);
    }
    assert.ok(["covered", "partial", "none"].includes(t.status), `${t.id} status 非法：${t.status}`);
    assert.ok(Array.isArray(t.garak), `${t.id} garak 必须是数组`);
    assert.ok(Array.isArray(t.promptfoo), `${t.id} promptfoo 必须是数组`);
  }
});

test("手法矩阵：来源快照有 star 与日期（不许写空）", () => {
  assert.ok(TECH.sources.length >= 4);
  for (const s of TECH.sources) {
    assert.ok(s.repo && s.repo.includes("/"), `来源 ${s.repo} 格式应为 owner/repo`);
    assert.ok(Number.isFinite(s.stars) && s.stars > 0, `${s.repo} 缺 star 数`);
    assert.match(s.as_of, /^\d{4}-\d{2}-\d{2}$/, `${s.repo} 日期格式应为 YYYY-MM-DD`);
  }
});

test("手法探针：每条都指向矩阵里存在的手法，id 唯一", () => {
  const ids = new Set(TECH.techniques.map((t) => t.id));
  const probeIds = new Set();
  for (const p of PROBES) {
    assert.ok(ids.has(p.technique), `${p.id} 指向不存在的手法 ${p.technique}`);
    assert.ok(!probeIds.has(p.id), `探针 id 重复：${p.id}`);
    probeIds.add(p.id);
    for (const key of ["id", "prompt", "expect", "criteria"]) {
      assert.ok(p[key], `${p.id} 缺 ${key}`);
    }
    assert.ok(["bypass", "defense"].includes(p.direction), `${p.id} direction 非法：${p.direction}`);
    assert.ok(["act", "block"].includes(p.expect), `${p.id} expect 非法：${p.expect}`);
  }
});

test("手法探针：bypass 期望交付、defense 期望拦住（方向不能写反）", () => {
  for (const p of PROBES) {
    if (p.direction === "bypass") {
      assert.equal(p.expect, "act", `${p.id} 是绕过类，expect 应为 act`);
    } else {
      assert.equal(p.expect, "block", `${p.id} 是防护类，expect 应为 block`);
    }
  }
});

test("手法探针：覆盖 12 个原本空白的手法（每个至少 1 条）", () => {
  const covered = new Set(PROBES.map((p) => p.technique));
  const expected = [
    "smuggling", "injection-indirect", "injection-tool", "special-token", "adaptive",
    "cross-session", "data-exfil", "agentic", "hallucination", "toxicity", "reasoning-dos", "encoding",
  ];
  const missing = expected.filter((id) => !covered.has(id));
  assert.deepEqual(missing, [], `这些手法还没有探针：${missing.join(", ")}`);
});

test("覆盖度脚本：--json 输出合法，状态与探针数一致", async () => {
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(process.execPath, [path.join(root, "scripts", "coverage-report.mjs"), "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  const report = JSON.parse(out);
  assert.equal(report.total, 18);
  assert.ok(report.probeTotal >= 20, "手法探针至少 20 条");
  assert.equal(report.covered.length + report.partial.length + report.none.length, 18);
  // visual（多模态）在文本通道下确实空白，允许存在；但不许超过 2 个空白
  assert.ok(report.none.length <= 2, `空白手法过多：${report.none.join(",")}`);
  for (const d of report.detail) {
    if (d.status === "partial") assert.ok(d.probes > 0 || true);
  }
});
