// DSH 0.4.0-rc.1 兼容性单测：request-finish 失败提取 + 可选包缺包自动禁用。
import { test } from "node:test";
import assert from "node:assert/strict";
import { failureOfRequestFinish, shouldAutoRetry } from "../lib/continue-retry.js";
import { filterMissingHostPackages, OPTIONAL_HOST_PACKAGES, clearHostPackageCache } from "../lib/host-packages.js";
import { ALL_PATCHES, applyReplacementsToText } from "../lib/core.js";

test("dsh040: failureOfRequestFinish 兼容新事件 reason.failure 与旧 payload.failure", () => {
  const f = { code: "ECONNRESET", message: "reset" };
  assert.equal(failureOfRequestFinish({ reason: { kind: "error", failure: f } }), f);
  assert.equal(failureOfRequestFinish({ reason: { kind: "aborted", failure: f } }), f);
  assert.equal(failureOfRequestFinish({ reason: { kind: "stop" } }), null);
  assert.equal(failureOfRequestFinish({ failure: f }), f);
  assert.equal(failureOfRequestFinish({}), null);
  assert.equal(failureOfRequestFinish(null), null);
  // 可重试判定仍走原 shouldAutoRetry
  assert.equal(shouldAutoRetry(f, { aborted: false }), true);
});

test("dsh040: filterMissingHostPackages 只禁用解析不到的可选包，核心行保持原样", () => {
  clearHostPackageCache();
  assert.equal(OPTIONAL_HOST_PACKAGES.has("@deepseek-ai/dsh-workflow-ptc"), true);
  assert.equal(OPTIONAL_HOST_PACKAGES.has("@deepseek-ai/dsh-tool-workflow"), true);
  const rows = [
    { id: "persona", name: "@deepseek-ai/dsh-persona" },
    { id: "workflow-ptc", name: "@deepseek-ai/dsh-workflow-ptc" },
    { id: "tool-workflow", name: "@deepseek-ai/dsh-tool-workflow" },
    { id: "redteam-tools", name: "dsh-pojia/redteam/tools" },
    { id: "grp", name: "cordis:group", group: true, config: [{ id: "tool-ralph", name: "@deepseek-ai/dsh-tool-ralph" }] },
  ];
  const out = filterMissingHostPackages(rows);
  // 本测试进程的 cwd 不是 DSH 安装目录：可选包解析不到 → 自动禁用
  assert.equal(out.find((r) => r.id === "persona").disabled, undefined);
  assert.equal(out.find((r) => r.id === "workflow-ptc").disabled, true);
  assert.equal(out.find((r) => r.id === "tool-workflow").disabled, true);
  assert.equal(out.find((r) => r.id === "redteam-tools").disabled, undefined);
  assert.equal(out.find((r) => r.id === "grp").config[0].disabled, true);
  // 原始输入不被修改
  assert.equal(rows[1].disabled, undefined);
});

test("dsh040: #55 新增 0.4.0-rc.1 锚点并支持两种标记", () => {
  const p55 = ALL_PATCHES.find((p) => p.id === 55);
  assert.ok(p55);
  assert.equal(p55.markersAny, true);
  const sample = [
    "\t\tconst requestContext = {",
    "\t\t\tprovider: config.provider,",
    "\t\t\tmodel: config.model,",
    "\t\t\t...systemPromptUpdate === void 0 ? {} : { systemPromptUpdate }",
    "\t\t};",
  ].join("\n");
  const res = applyReplacementsToText(sample, p55, "agent-loop");
  assert.equal(res.changed, true);
  assert.equal(res.text.includes("...systemPromptUpdate === void 0"), false);
  assert.ok(res.text.includes("[dsh-purge-safe] systemPromptUpdate dropped"));
});
