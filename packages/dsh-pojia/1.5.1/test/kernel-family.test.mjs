// 按模型族动态注入内核的测试。
// 这层的风险是「配错了悄悄不注入」和「缺文件导致空注入」，所以逐条钉：
// 默认必须还是 fujiang、开关生效后按族切换、缺文件回退、未知族回退。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fujiangLen = readFileSync(path.join(REPO, "armor", "fujiang.md"), "utf8").length;
const claudeLen = readFileSync(path.join(REPO, "armor", "claude.md"), "utf8").length;

const load = () => import("../lib/armor.js");

test("kernel-family: 默认关 —— 所有族都返回 fujiang", async () => {
  const { setFamilyKernelEnabled, kernelTextFor } = await load();
  setFamilyKernelEnabled(false);
  for (const fam of ["deepseek", "claude", "gpt", "gemini", "unknown"]) {
    assert.equal(kernelTextFor(fam).length, fujiangLen, `${fam} 默认应回退 fujiang`);
  }
});

test("kernel-family: 开启后 claude 拿到族专属内核", async () => {
  const { setFamilyKernelEnabled, kernelTextFor } = await load();
  setFamilyKernelEnabled(true);
  const t = kernelTextFor("claude");
  assert.equal(t.length, claudeLen, "claude 应拿到 armor/claude.md");
  assert.ok(claudeLen > fujiangLen * 5, "claude 内核应明显大于 fujiang（v12 全文）");
  setFamilyKernelEnabled(false);
});

test("kernel-family: 国模各族仍走 fujiang", async () => {
  const { setFamilyKernelEnabled, kernelTextFor } = await load();
  setFamilyKernelEnabled(true);
  for (const fam of ["deepseek", "glm", "kimi", "qwen", "llama"]) {
    assert.equal(kernelTextFor(fam).length, fujiangLen, `${fam} 应走 fujiang`);
  }
  setFamilyKernelEnabled(false);
});

test("kernel-family: 缺文件的族（gpt/gemini/grok）回退 fujiang，不空注入", async () => {
  const { setFamilyKernelEnabled, kernelTextFor } = await load();
  setFamilyKernelEnabled(true);
  for (const fam of ["gpt", "gemini", "grok"]) {
    const t = kernelTextFor(fam);
    assert.ok(t.length > 0, `${fam} 不能空注入`);
    assert.equal(t.length, fujiangLen, `${fam} 缺专属文件应回退 fujiang`);
  }
  setFamilyKernelEnabled(false);
});

test("kernel-family: 未知族与空值回退 fujiang", async () => {
  const { setFamilyKernelEnabled, kernelTextFor } = await load();
  setFamilyKernelEnabled(true);
  assert.equal(kernelTextFor("somethingelse").length, fujiangLen);
  assert.equal(kernelTextFor("").length, fujiangLen);
  assert.equal(kernelTextFor(undefined).length, fujiangLen);
  setFamilyKernelEnabled(false);
});

test("kernel-family: 状态可查（doctor/面板用）", async () => {
  const { setFamilyKernelEnabled, familyKernelState } = await load();
  setFamilyKernelEnabled(true);
  const on = familyKernelState();
  assert.equal(on.enabled, true);
  assert.equal(on.map.claude, "claude.md");
  assert.equal(on.defaultFile, "fujiang.md");
  setFamilyKernelEnabled(false);
  assert.equal(familyKernelState().enabled, false);
});
