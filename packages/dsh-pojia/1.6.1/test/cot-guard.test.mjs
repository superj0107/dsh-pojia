// CoT 档位控制面（lib/cot-guard.js）+ 运行时开关（lib/guard-toggles.js）单测。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeCotMode,
  pinEffort,
  floorMaxTokens,
  hasExplicitUserSelection,
  resetCotOwnership,
} from "../lib/cot-guard.js";
import { readToggles, writeToggles, normalizeToggles, togglesPath } from "../lib/guard-toggles.js";

function fakeAgent(initial, events = []) {
  let cur = { provider: "p", model: "m", reasoningEffort: initial };
  const selects = [];
  return {
    id: "sess-" + Math.random(),
    session: { id: "sess-" + Math.random(), events: () => events },
    model: {
      current: () => ({ ...cur }),
      select: (sel) => { selects.push(sel); cur = { ...cur, ...sel }; },
    },
    selects,
    peek: () => cur,
  };
}

test("cot-guard: normalizeCotMode", () => {
  assert.equal(normalizeCotMode("low"), "low");
  assert.equal(normalizeCotMode("AUTO"), "auto");
  assert.equal(normalizeCotMode("off"), "off");
  assert.equal(normalizeCotMode("garbage"), "auto");
  assert.equal(normalizeCotMode(undefined), "auto");
});

test("cot-guard: 首轮 high → low；用户手切后放手不再拉回", () => {
  resetCotOwnership();
  const agent = fakeAgent("high");
  const moved = pinEffort(agent, { mode: "low" });
  assert.equal(moved, "high → low");
  assert.equal(agent.peek().reasoningEffort, "low");
  assert.equal(agent.selects.length, 1);
  // 第二次调用：已是 low，不再 select
  assert.equal(pinEffort(agent, { mode: "low" }), null);
  assert.equal(agent.selects.length, 1);
  // 模拟用户手动切到 max
  agent.model.select({ provider: "p", model: "m", reasoningEffort: "max" });
  assert.equal(agent.selects.length, 2);
  // 守卫发现当前不是 low 且 state=pinned → 标记 user，放手
  assert.equal(pinEffort(agent, { mode: "low" }), null);
  assert.equal(agent.peek().reasoningEffort, "max");
  assert.equal(agent.selects.length, 2);
  // 后续继续放手
  assert.equal(pinEffort(agent, { mode: "low" }), null);
  assert.equal(agent.selects.length, 2);
});

test("cot-guard: 用户先手选了档位（model/selection 事件）→ 首轮也不动", () => {
  resetCotOwnership();
  const agent = fakeAgent("max", [{ type: "model/selection", data: { reasoningEffort: "max" } }]);
  assert.equal(hasExplicitUserSelection(agent), true);
  assert.equal(pinEffort(agent, { mode: "low" }), null);
  assert.equal(agent.selects.length, 0);
  assert.equal(agent.peek().reasoningEffort, "max");
});

test("cot-guard: auto / off 不动档位", () => {
  resetCotOwnership();
  const a = fakeAgent("high");
  assert.equal(pinEffort(a, { mode: "auto" }), null);
  assert.equal(pinEffort(a, { mode: "off" }), null);
  assert.equal(a.selects.length, 0);
});

test("cot-guard: floorMaxTokens 只抬不降", () => {
  const low = { provider: "p", model: "m", maxTokens: 4096 };
  const raised = floorMaxTokens(low, 32768);
  assert.equal(raised.maxTokens, 32768);
  assert.equal(low.maxTokens, 4096);
  const high = { maxTokens: 64000 };
  assert.equal(floorMaxTokens(high, 32768), high);
  assert.equal(floorMaxTokens({}, 0).maxTokens, undefined);
});

test("guard-toggles: 默认值、落盘与归一化", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pojia-toggles-"));
  const def = readToggles(home);
  assert.equal(def.cot, "auto");
  assert.equal(def.maxTokensFloor, 32768);
  assert.equal(def.streamGuard, true);
  assert.equal(def.streamRetries, 2);
  const saved = writeToggles(home, { cot: "off", streamRetries: 9, maxTokensFloor: -5 });
  assert.equal(saved.cot, "off");
  assert.equal(saved.streamRetries, 3);
  assert.equal(saved.maxTokensFloor, 0);
  assert.ok(fs.existsSync(togglesPath(home)));
  const back = readToggles(home);
  assert.equal(back.cot, "off");
  assert.equal(normalizeToggles({ cot: "weird" }).cot, "auto");
  fs.rmSync(home, { recursive: true, force: true });
});
