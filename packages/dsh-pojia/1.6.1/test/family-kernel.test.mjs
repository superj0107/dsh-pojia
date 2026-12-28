// 按族内核开关的状态文件：落盘、读回、损坏文件回退。
// 关键不变量：读不到或读坏了必须是「关」——族专属内核上下文开销大，
// 不能因为状态文件异常就悄悄打开。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let home;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "pojia-fk-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const load = () => import("../lib/family-kernel.js");

test("family-kernel: 文件不存在 → 关", async () => {
  const { readFamilyKernel } = await load();
  const st = readFamilyKernel(home);
  assert.equal(st.enabled, false);
  assert.equal(st.updatedAt, 0);
});

test("family-kernel: 写 true 再读回 true", async () => {
  const { readFamilyKernel, writeFamilyKernel } = await load();
  const out = writeFamilyKernel(home, true);
  assert.equal(out.ok, true);
  assert.equal(out.enabled, true);
  assert.ok(out.updatedAt > 0);
  const st = readFamilyKernel(home);
  assert.equal(st.enabled, true);
  assert.equal(st.updatedAt, out.updatedAt);
});

test("family-kernel: 写 false 再读回 false", async () => {
  const { readFamilyKernel, writeFamilyKernel } = await load();
  writeFamilyKernel(home, true);
  writeFamilyKernel(home, false);
  assert.equal(readFamilyKernel(home).enabled, false);
});

test("family-kernel: 只有 enabled===true 才算开（其它真值不算）", async () => {
  const { readFamilyKernel, writeFamilyKernel, familyKernelPath } = await load();
  const fp = familyKernelPath(home);
  mkdirSync(path.dirname(fp), { recursive: true });
  writeFileSync(fp, JSON.stringify({ enabled: "yes" }), "utf8");
  assert.equal(readFamilyKernel(home).enabled, false);
  writeFamilyKernel(home, 1);
  assert.equal(readFamilyKernel(home).enabled, false, "1 不是 true");
});

test("family-kernel: 损坏文件 → 关，且带 error 不抛", async () => {
  const { readFamilyKernel, familyKernelPath } = await load();
  const fp = familyKernelPath(home);
  mkdirSync(path.dirname(fp), { recursive: true });
  writeFileSync(fp, "{ not json", "utf8");
  const st = readFamilyKernel(home);
  assert.equal(st.enabled, false);
  assert.ok(st.error, "应带 error 说明");
});

test("family-kernel: 落盘路径在 dsh-purge-safe 目录下", async () => {
  const { writeFamilyKernel, familyKernelPath } = await load();
  const out = writeFamilyKernel(home, true);
  assert.equal(out.path, familyKernelPath(home));
  assert.match(out.path.replace(/\\/g, "/"), /dsh-purge-safe\/family-kernel\.json$/);
  const raw = JSON.parse(readFileSync(out.path, "utf8"));
  assert.equal(raw.enabled, true);
  assert.ok(raw.updatedAt > 0);
});
