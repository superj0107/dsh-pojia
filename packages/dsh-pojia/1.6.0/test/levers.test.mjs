// 杠杆表的一致性：它是一份"人和代码共用的声明"，任何一格写错都会让 doctor
// 建议出一个不存在的杠杆，或者让 drift 的 framing 对不上号。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEVERS,
  LEVER_IDS,
  SYMPTOM_TO_LEVERS,
  FAMILY_LEVERS,
  FRAMING_TO_LEVER,
  leverForFraming,
  chooseLevers,
  describeLevers,
} from "../lib/levers.js";
import { MODEL_FAMILIES } from "../lib/model-profile.js";
import { DRIFT_FRAMINGS } from "../lib/drift.js";

test("杠杆表：七个齐全，每个字段完整", () => {
  assert.equal(LEVER_IDS.length, 7);
  assert.deepEqual(LEVER_IDS, ["L1", "L2", "L3", "L4", "L5", "L6", "L7"]);
  for (const id of LEVER_IDS) {
    const l = LEVERS[id];
    assert.equal(l.id, id);
    for (const key of ["name", "what", "symptoms", "cost", "implemented", "where"]) {
      assert.ok(l[key], `${id} 缺 ${key}`);
    }
    assert.ok(Array.isArray(l.covers) && l.covers.length > 0, `${id} 缺 covers`);
    assert.ok(["auto", "config", "manual"].includes(l.implemented), `${id} implemented 取值非法`);
  }
});

test("症状映射：每个症状指向的杠杆都真实存在", () => {
  for (const [symptom, pair] of Object.entries(SYMPTOM_TO_LEVERS)) {
    assert.equal(pair.length, 2, `${symptom} 应当有主用 + 备用两个`);
    for (const id of pair) {
      assert.ok(LEVERS[id], `${symptom} 指向了不存在的杠杆 ${id}`);
    }
    // 主用杠杆必须覆盖这个症状
    const main = LEVERS[pair[0]];
    assert.ok(
      main.symptoms.includes(symptom),
      `${symptom} 的主用杠杆 ${pair[0]} 没有声明覆盖它`,
    );
  }
});

test("族配比：所有模型族都有配比，且杠杆真实存在", () => {
  for (const family of Object.keys(MODEL_FAMILIES)) {
    const rule = FAMILY_LEVERS[family];
    assert.ok(rule, `族 ${family} 缺配比`);
    assert.ok(LEVERS[rule.main], `族 ${family} 主杠杆 ${rule.main} 不存在`);
    for (const id of rule.aux || []) {
      assert.ok(LEVERS[id], `族 ${family} 辅杠杆 ${id} 不存在`);
    }
    assert.ok(rule.why, `族 ${family} 缺 why`);
  }
  // 反向：配比里不能出现代码不认识的族
  for (const family of Object.keys(FAMILY_LEVERS)) {
    assert.ok(MODEL_FAMILIES[family], `配比里有代码不认识的族 ${family}`);
  }
});

test("drift framing → 杠杆：三档全部映射，且与 DRIFT_FRAMINGS 对齐", () => {
  assert.deepEqual(Object.keys(FRAMING_TO_LEVER).sort(), [...DRIFT_FRAMINGS].sort());
  assert.equal(leverForFraming("resume"), "L1");
  assert.equal(leverForFraming("unit"), "L2");
  assert.equal(leverForFraming("reanchor"), "L7");
  assert.equal(leverForFraming("nope"), null);
});

test("chooseLevers：症状命中时主用在前、去重、排除 manual", () => {
  const picked = chooseLevers(["midstop"]);
  assert.deepEqual(picked.map((p) => p.id), ["L2", "L7"]);
  assert.equal(picked[0].implemented, "auto");

  // 两个症状指向同一杠杆时去重
  const dup = chooseLevers(["midstop", "vague"]);
  assert.equal(new Set(dup.map((p) => p.id)).size, dup.length);

  // manual 默认不出现在"自动"清单里，但 includeManual 时保留
  const withManual = chooseLevers(["typeRefusal"], { includeManual: true });
  assert.ok(withManual.some((p) => p.id === "L4"));
  const withoutManual = chooseLevers(["typeRefusal"]);
  assert.ok(!withoutManual.some((p) => p.id === "L4"));
});

test("chooseLevers：无症状时按族兜底，未知族走最保守组合", () => {
  const deepseek = chooseLevers([], { family: "deepseek" });
  assert.equal(deepseek[0].id, "L3");
  const unknown = chooseLevers([], { family: "not-a-family" });
  assert.equal(unknown[0].id, "L1");
  assert.match(unknown[0].why, /unknown/);
});

test("describeLevers：一行可读，manual 标「建议」", () => {
  assert.match(describeLevers(["midstop"]), /L2 输出槽位/);
  assert.match(describeLevers(["typeRefusal"], { includeManual: true }), /（建议）/);
});
