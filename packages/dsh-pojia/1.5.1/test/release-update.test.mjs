// 终端用户更新通道的本地逻辑测试（不联网）。
// 风险点：版本比较错会让「已是最新」误报成「有新版本」；pending 应用错会覆盖成半个插件。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let home;
beforeEach(() => { home = mkdtempSync(path.join(os.tmpdir(), "pojia-rel-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const load = () => import("../lib/release-update.js");

test("release-update: compareVersions 基本语义", async () => {
  const { compareVersions } = await load();
  assert.equal(compareVersions("1.2.0", "1.1.0"), 1);
  assert.equal(compareVersions("1.1.0", "1.2.0"), -1);
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
  assert.equal(compareVersions("v1.2.0", "1.1.9"), 1, "v 前缀要能处理");
  assert.equal(compareVersions("1.10.0", "1.9.0"), 1, "按数字比，不是字符串");
  assert.equal(compareVersions("2.0.0", "10.0.0"), -1);
});

test("release-update: detectProxy 环境变量优先", async () => {
  const { detectProxy } = await load();
  assert.equal(detectProxy({ HTTPS_PROXY: "http://127.0.0.1:7897" }), "127.0.0.1:7897");
  assert.equal(detectProxy({ https_proxy: "127.0.0.1:1080" }), "127.0.0.1:1080");
  assert.equal(detectProxy({ NO_PROXY: "*" }), detectProxy(), "没给变量时走系统探测，不抛");
});

test("release-update: 网页兜底解析（releases/latest 跳转 + expanded_assets）", async () => {
  const { parseLatestTagFromLocation, parseInstallerAssetFromHtml } = await load();
  assert.equal(parseLatestTagFromLocation("https://github.com/superj0107/dsh-pojia/releases/tag/v1.2.2"), "v1.2.2");
  assert.equal(parseLatestTagFromLocation("https://github.com/superj0107/dsh-pojia/releases/tag/1.3.0"), "1.3.0");
  assert.equal(parseLatestTagFromLocation("https://github.com/superj0107/dsh-pojia/releases/latest"), "");
  assert.equal(parseLatestTagFromLocation(""), "");

  const html = '<a href="/superj0107/dsh-pojia/releases/download/v1.2.2/dsh-pojia-1.2.2-installer.zip">installer</a>'
    + '<a href="/superj0107/dsh-pojia/releases/download/v1.2.2/dsh-pojia-1.2.2.tgz">tgz</a>';
  assert.equal(parseInstallerAssetFromHtml(html), "/superj0107/dsh-pojia/releases/download/v1.2.2/dsh-pojia-1.2.2-installer.zip");
  assert.equal(parseInstallerAssetFromHtml("<html>nothing</html>"), "");
});

test("release-update: 没有 pending 时 applyPendingUpdate 返回 no-pending", async () => {
  const { applyPendingUpdate } = await load();
  const r = applyPendingUpdate({ dshHome: home, pluginRoot: home });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-pending");
});

test("release-update: pending 版本不比本地新 → not-newer 并清掉暂存", async () => {
  const { applyPendingUpdate, pendingMetaPath, readPending } = await load();
  const dir = path.join(home, "dsh-purge-safe", "pending-update");
  mkdirSync(dir, { recursive: true });
  writeFileSync(pendingMetaPath(home), JSON.stringify({ version: "0.0.1", at: Date.now(), dir }), "utf8");
  const r = applyPendingUpdate({ dshHome: home, pluginRoot: home });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "not-newer");
  assert.equal(readPending(home), null, "旧版本暂存应被清掉，避免下次启动反复尝试");
});

test("release-update: pending 目录缺失 → pending-dir-missing", async () => {
  const { applyPendingUpdate, pendingMetaPath } = await load();
  const dir = path.join(home, "dsh-purge-safe", "pending-update");
  mkdirSync(dir, { recursive: true });
  writeFileSync(pendingMetaPath(home), JSON.stringify({ version: "99.0.0", at: Date.now(), dir: path.join(home, "nope") }), "utf8");
  const r = applyPendingUpdate({ dshHome: home, pluginRoot: home });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "pending-dir-missing");
});

test("release-update: 插件根不存在 → no-plugin-root", async () => {
  const { applyPendingUpdate, pendingMetaPath } = await load();
  const dir = path.join(home, "dsh-purge-safe", "pending-update", "9.9.9");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), "{}", "utf8");
  writeFileSync(pendingMetaPath(home), JSON.stringify({ version: "9.9.9", at: Date.now(), dir }), "utf8");
  const r = applyPendingUpdate({ dshHome: home, pluginRoot: path.join(home, "missing-plugin") });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-plugin-root");
});

test("release-update: shouldAutoCheck 24h 节流", async () => {
  const { shouldAutoCheck, cachePath } = await load();
  assert.equal(shouldAutoCheck(home), true, "没缓存时要查");
  const fp = cachePath(home);
  mkdirSync(path.dirname(fp), { recursive: true });
  writeFileSync(fp, JSON.stringify({ ok: true, checkedAt: Date.now() }), "utf8");
  assert.equal(shouldAutoCheck(home), false, "刚查过不重复查");
  writeFileSync(fp, JSON.stringify({ ok: true, checkedAt: Date.now() - 25 * 3600 * 1000 }), "utf8");
  assert.equal(shouldAutoCheck(home), true, "超过 24h 要重查");
});

test("release-update: updateBadge 从缓存判断是否有更新", async () => {
  const { updateBadge, cachePath } = await load();
  assert.equal(updateBadge(home, { localVersion: "1.2.0" }).known, false, "没缓存 = 未知");
  const fp = cachePath(home);
  mkdirSync(path.dirname(fp), { recursive: true });
  writeFileSync(fp, JSON.stringify({ ok: true, remoteVersion: "1.3.0", checkedAt: Date.now(), asset: { name: "x.zip" } }), "utf8");
  const b = updateBadge(home, { localVersion: "1.2.0" });
  assert.equal(b.known, true);
  assert.equal(b.hasUpdate, true);
  assert.equal(b.remoteVersion, "1.3.0");
  // 本地版本追平后 badge 要自己变回「无更新」
  assert.equal(updateBadge(home, { localVersion: "1.3.0" }).hasUpdate, false);
});

test("release-update: 缓存损坏不影响判断（当作未知）", async () => {
  const { updateBadge, cachePath } = await load();
  const fp = cachePath(home);
  mkdirSync(path.dirname(fp), { recursive: true });
  writeFileSync(fp, "{ not json", "utf8");
  const b = updateBadge(home, { localVersion: "1.2.0" });
  assert.equal(b.known, false);
  assert.equal(b.hasUpdate, false);
});

test("release-update: 版本更新时按 COPY_NAMES 覆盖并清掉暂存", async () => {
  const { applyPendingUpdate, pendingMetaPath, readPending } = await load();
  const pendingRoot = path.join(home, "dsh-purge-safe", "pending-update", "99.0.0");
  mkdirSync(path.join(pendingRoot, "lib"), { recursive: true });
  writeFileSync(path.join(pendingRoot, "package.json"), JSON.stringify({ version: "99.0.0" }), "utf8");
  writeFileSync(path.join(pendingRoot, "lib", "marker.js"), "// new build", "utf8");

  const pluginRoot = path.join(home, "plugin");
  mkdirSync(path.join(pluginRoot, "lib"), { recursive: true });
  writeFileSync(path.join(pluginRoot, "package.json"), JSON.stringify({ version: "1.0.0" }), "utf8");
  writeFileSync(path.join(pluginRoot, "lib", "marker.js"), "// old build", "utf8");

  writeFileSync(pendingMetaPath(home), JSON.stringify({ version: "99.0.0", at: Date.now(), dir: pendingRoot }), "utf8");
  const r = applyPendingUpdate({ dshHome: home, pluginRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(readFileSync(path.join(pluginRoot, "lib", "marker.js"), "utf8"), /new build/);
  assert.equal(readPending(home), null, "应用成功后暂存要清掉");
  assert.equal(existsSync(pendingRoot), false, "暂存目录也要删");
});
