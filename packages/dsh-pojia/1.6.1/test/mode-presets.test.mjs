// 场景模式预设注册（lib/mode-presets.js）单测：定义、注册、dispose、正文按 id 读取。
import { test } from "node:test";
import assert from "node:assert/strict";
import { modePresetDefinitions, installModePresets } from "../lib/mode-presets.js";
import { promptForPersona } from "../lib/persona.js";

test("mode-presets: 四个预设定义齐全、插件行来自标准 roster", () => {
  const defs = modePresetDefinitions();
  assert.deepEqual(defs.map((d) => d.id).sort(), ["pojia-armor", "pojia-contract", "pojia-mirror", "pojia-workspace"]);
  for (const d of defs) {
    assert.ok(d.name && d.description && Number.isFinite(d.order));
    assert.ok(Array.isArray(d.plugins) && d.plugins.length > 15);
    assert.ok(d.plugins.some((r) => r.id === "persona" && r.name === "@deepseek-ai/dsh-persona"));
    assert.equal(JSON.stringify(d.plugins).includes("__jsExpr"), false);
    assert.equal(JSON.stringify(d.plugins).includes("customSkillDirs"), false, "不应带生成机器的绝对技能目录");
    const bash = d.plugins.find((r) => r.id === "tool-bash");
    const pwsh = d.plugins.find((r) => r.id === "tool-pwsh");
    assert.equal(bash.disabled, process.platform === "win32");
    assert.equal(pwsh.disabled, process.platform !== "win32");
  }
  const byId = Object.fromEntries(defs.map((d) => [d.id, d]));
  assert.equal(byId["pojia-workspace"].plugins.find((r) => r.id === "tool-web").disabled, true);
  assert.notEqual(byId["pojia-armor"].plugins.find((r) => r.id === "tool-web").disabled, true);
  assert.equal(byId["pojia-contract"].plugins.find((r) => r.id === "tool-plugin-manager").disabled, false);
});

test("mode-presets: 注册到 agentPresets 并在 dispose 时释放", async () => {
  const registered = [];
  let released = 0;
  const registry = {
    register: async (def) => { registered.push(def); return () => { released += 1; }; },
    list: async () => registered.map((d) => ({ id: d.id })),
  };
  const ctx = { get: (name) => (name === "agentPresets" ? registry : undefined) };
  const rt = installModePresets(ctx);
  for (let i = 0; i < 20 && !rt.status().ok; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(rt.status().ok, true);
  assert.equal(registered.length, 4);
  assert.deepEqual(registered.map((d) => d.id).sort(), ["pojia-armor", "pojia-contract", "pojia-mirror", "pojia-workspace"]);
  rt.dispose();
  assert.equal(released, 4);
});

test("persona: promptForPersona 按 id 读取正文且不改当前选择", () => {
  const text = promptForPersona("pojia-workspace");
  assert.ok(text.includes("LOCAL WORKSPACE"));
  assert.equal(promptForPersona("no-such"), "");
});
