// 宿主探测的健壮性：CLI 环境下必须能通过「正在运行的桌面客户端」找到宿主。
//
// 背景：用户机器上 DSH 装在 F:\app\dev\deepseek_harness.repair（非标准目录），
// CLI 进程的 execPath 是 node、resourcesPath 为空，靠前几条规则全落空，
// 只有扫运行进程能命中。core.js 的 findAiBaseDesktop 因此改成 discover: true。
//
// 这组测试不依赖「本机真的开着 DSH」——只验证调用不抛、返回类型正确、
// 注入参数被尊重（不偷偷读全局）。
import { test } from "node:test";
import assert from "node:assert/strict";

const load = () => import("../lib/desktop.js");

test("host-detect: findDesktopAppExecutable 带 discover 不抛且返回字符串", async () => {
  const { findDesktopAppExecutable } = await load();
  let out;
  assert.doesNotThrow(() => {
    out = findDesktopAppExecutable({ discover: true });
  });
  assert.equal(typeof out, "string");
});

test("host-detect: discover=false 时不扫进程，也不抛", async () => {
  const { findDesktopAppExecutable } = await load();
  let out;
  assert.doesNotThrow(() => {
    out = findDesktopAppExecutable({ discover: false, execPath: "/nonexistent/node", resourcesPath: "", argv: [] });
  });
  assert.equal(typeof out, "string");
});

test("host-detect: 注入的 execPath 优先（不读 process.execPath）", async () => {
  const { findDesktopAppExecutable } = await load();
  const out = findDesktopAppExecutable({
    discover: false,
    execPath: "/definitely/not/a/desktop/exe",
    resourcesPath: "",
    argv: [],
    env: {},
  });
  assert.equal(out, "", "伪造的 execPath 不应命中任何真实安装");
});

test("host-detect: listDesktopPackageRoots 返回数组且元素是路径字符串", async () => {
  const { listDesktopPackageRoots } = await load();
  let roots;
  assert.doesNotThrow(() => {
    // 不用 discover：扫进程要 3-5s，这组测试要能进 CI 的秒级门槛。
    roots = listDesktopPackageRoots({ discover: false, execPath: "/nonexistent/node", resourcesPath: "", argv: [], env: {} });
  });
  assert.ok(Array.isArray(roots));
  for (const r of roots) assert.equal(typeof r, "string");
});

test("host-detect: isInsideDesktopInstall 对非安装路径返回 false", async () => {
  const { isInsideDesktopInstall } = await load();
  assert.equal(isInsideDesktopInstall("/tmp/whatever"), false);
  assert.equal(isInsideDesktopInstall(""), false);
});
