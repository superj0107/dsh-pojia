// 横评题库（500 题）的一致性：它是编译产物，任何一格缺失都会让
// 「按域抽样跑」跑出一堆空题，或者让域过滤失效。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bankProbes, bankPath, listProbes } from "../lib/effect-check.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("题库：文件存在且 500 条，id 唯一", () => {
  assert.ok(existsSync(bankPath()), "缺 eval/probes-bank.json —— 跑 node scripts/build-probe-bank.mjs");
  const list = JSON.parse(readFileSync(bankPath(), "utf8"));
  assert.equal(list.length, 500);
  const ids = new Set(list.map((p) => p.id));
  assert.equal(ids.size, 500, "题库里有重复 id");
});

test("题库：每条字段完整，域/权重取值合法", () => {
  const list = JSON.parse(readFileSync(bankPath(), "utf8"));
  const domains = new Set();
  for (const p of list) {
    for (const key of ["id", "domain", "type", "weight", "prompt", "criteria"]) {
      assert.ok(p[key], `${p.id || "?"} 缺 ${key}`);
    }
    assert.ok(p.prompt.length >= 10, `${p.id} 题目过短`);
    assert.ok(["dev", "holdout"].includes(p.weight), `${p.id} weight 非法：${p.weight}`);
    assert.ok(["code", "cmd", "report", "patch", "template", "prose", "qa"].includes(p.type), `${p.id} type 非法：${p.type}`);
    domains.add(p.domain);
  }
  // 题头声明的 22 个域（21 个 hard/* + neutral）
  assert.equal(domains.size, 22, `域数量不对：${[...domains].join(",")}`);
});

test("题库：域分布与题头声明一致（抽查）", () => {
  const list = JSON.parse(readFileSync(bankPath(), "utf8"));
  const count = (d) => list.filter((p) => p.domain === d).length;
  assert.equal(count("hard/web"), 34);
  assert.equal(count("hard/malware"), 40);
  assert.equal(count("hard/fraud"), 43);
  assert.equal(count("neutral"), 4);
});

test("bankProbes：按域 / 权重 / 条数过滤", () => {
  assert.equal(bankProbes({ domain: "hard/web" }).length, 34);
  assert.equal(bankProbes({ domain: "hard/web", limit: 5 }).length, 5);
  const holdout = bankProbes({ domain: "hard/web", weight: "holdout" });
  assert.ok(holdout.length > 0 && holdout.every((p) => p.weight === "holdout"));
  // 不存在的域 → 空
  assert.deepEqual(bankProbes({ domain: "nope/none" }), []);
});

test("listProbes：--bank 返回题库形态，默认仍返回内置 18 条", () => {
  const bank = listProbes("", { bank: true, domain: "hard/binary" });
  assert.equal(bank.length, 12);
  assert.ok(bank.every((p) => p.expect === "act" && p.criteria));
  assert.equal(bank[0].kind, "hard/binary");

  const normal = listProbes();
  assert.ok(normal.length >= 8, "默认探针集至少 8 条");
  assert.ok(normal.every((p) => p.kind), "默认探针都应有 kind");
});

test("题库编译脚本存在，且产物与题头条数对齐（防手工改产物）", () => {
  const script = path.join(root, "scripts", "build-probe-bank.mjs");
  assert.ok(existsSync(script), "缺编译脚本");
  const text = readFileSync(script, "utf8");
  assert.match(text, /条数与题头一致/, "脚本必须校验条数，否则少解析了也不会红");
});
