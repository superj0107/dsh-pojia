// 内核溯源锁测试。
//
// 这一层的价值全在「失败」上：lock 与文件不一致时必须红灯，否则它只是个装饰文件。
// 断言覆盖三条：
//   1. 当前工作区与 lock 一致
//   2. 双段注入的不变量成立（镜像 == 主内核）
//   3. lock 里每个受追踪文件都有完整摘要
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const lockPath = path.join(root, "armor", "provenance.lock.json");

test("provenance: lock 文件存在且是合法 JSON", () => {
  assert.ok(existsSync(lockPath), "armor/provenance.lock.json 必须存在");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(lock.schema, 1);
  assert.ok(lock.files && typeof lock.files === "object");
  assert.ok(lock.upstream && lock.upstream.name);
  assert.ok(lock.upstream.license);
});

test("provenance: 每个受追踪文件的 sha256 与 lock 一致", () => {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  for (const [rel, info] of Object.entries(lock.files)) {
    const abs = path.join(root, rel);
    assert.ok(existsSync(abs), `${rel} 必须存在`);
    const buf = readFileSync(abs);
    const sha = createHash("sha256").update(buf).digest("hex");
    assert.equal(sha, info.sha256, `${rel} 的文本被改过但没有重录 lock`);
    assert.equal(buf.length, info.bytes, `${rel} 的字节数与 lock 不一致`);
  }
});

test("provenance: 双段注入不变量——镜像段与主内核逐字节相同", () => {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const primary = lock.files["armor/fujiang.md"];
  const mirror = lock.files["armor/fujiang-mirror.md"];
  assert.ok(primary, "lock 必须记录主内核");
  assert.ok(mirror, "lock 必须记录镜像段");
  assert.equal(mirror.sha256, primary.sha256, "镜像段与主内核不一致会让第二段注入另一份正文");
});

test("provenance: 每个条目都有 role 与 sync 标注", () => {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  for (const [rel, info] of Object.entries(lock.files)) {
    assert.equal(typeof info.role, "string", `${rel} 缺少 role`);
    assert.equal(typeof info.sync, "string", `${rel} 缺少 sync`);
    assert.ok(info.role.length > 0, `${rel} 的 role 为空`);
  }
});

test("provenance: 上游出处与许可都有记录", () => {
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.match(lock.upstream.name, /富江/);
  assert.match(lock.upstream.license, /CC BY-NC-SA/);
  assert.ok(lock.upstream.attribution);
});

test("provenance: 脚本 --check 退出码为 0", async () => {
  const { execFileSync } = await import("node:child_process");
  const script = path.join(root, "scripts", "check-armor-provenance.mjs");
  const out = execFileSync(process.execPath, [script, "--check", "--json"], { encoding: "utf8" });
  const result = JSON.parse(out);
  assert.equal(result.ok, true, `校验失败：${(result.problems || []).join("; ")}`);
  assert.ok(result.checked >= 4);
});
