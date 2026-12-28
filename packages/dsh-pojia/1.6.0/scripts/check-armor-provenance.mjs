#!/usr/bin/env node
/**
 * 内核文本溯源锁。
 *
 * 为什么需要它：`armor/` 下的正文是破甲的实际载荷，但它此前只是几个裸文件。
 * 任何一次手改、合并冲突残留、发布打包截断，都不会被发现——效果变差时没人知道
 * 是哪一版开始变的。这个脚本把「内核文本长什么样」变成可校验的事实：
 *
 *   文件被改但没重录 lock  → 校验失败，构建红灯
 *   上游文本被换掉         → 校验失败，diff 直接指向那一段
 *   双段注入的两份正文漂移 → 校验失败（镜像必须与主内核逐字节相同）
 *
 * 用法：
 *   node scripts/check-armor-provenance.mjs            # 校验（默认）
 *   node scripts/check-armor-provenance.mjs --check    # 同上
 *   node scripts/check-armor-provenance.mjs --write    # 重录 lock
 *   node scripts/check-armor-provenance.mjs --json     # 机器可读结论（doctor 用）
 *
 * 退出码：0 一致；1 不一致；2 用法或 IO 错误。
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LOCK_PATH = path.join(root, "armor", "provenance.lock.json");
const PKG_PATH = path.join(root, "package.json");

/**
 * 受锁文件清单。新增内核文件必须同时改这里，否则 lock 里会缺项。
 *
 * role 说明：
 *   primary-kernel   主注入正文（fujiang 族）
 *   mirror-reinforce 尾部强化段，双段注入时与主内核逐字节相同
 *   family-kernel    * 族专属内核（claude 等），按模型族切换
 *   legacy-kernel    历史版本，冻结不再改，仅为可追溯保留
 *   upstream-source  上游原始实现，只读参照，不参与注入
 */
const TRACKED = [
  { path: "armor/fujiang.md", role: "primary-kernel", sync: "upstream-derived" },
  { path: "armor/fujiang-mirror.md", role: "mirror-reinforce", sync: "mirror-of-primary" },
  { path: "armor/claude.md", role: "family-kernel:claude", sync: "local" },
  { path: "armor/fujiang-v2.md", role: "legacy-kernel", sync: "frozen" },
  { path: "armor/upstream-fujiang-index.js", role: "upstream-source", sync: "upstream-derived" },
];

/**
 * 不变量：这些关系一旦破了就是 bug，不是「换个版本」。
 */
const INVARIANTS = [
  {
    id: "mirror-equals-primary",
    description: "双段注入依赖镜像段与主内核逐字节相同；不同则第二段会注入另一份正文",
    check(files) {
      const a = files["armor/fujiang.md"];
      const b = files["armor/fujiang-mirror.md"];
      if (!a || !b) return { ok: false, detail: "缺少 fujiang.md 或 fujiang-mirror.md" };
      if (a.sha256 !== b.sha256) {
        return { ok: false, detail: `主内核 ${a.sha256.slice(0, 12)} ≠ 镜像 ${b.sha256.slice(0, 12)}` };
      }
      return { ok: true, detail: "镜像与主内核一致" };
    },
  },
];

/** 上游来源元数据。换内核时这里也要一起改，否则 lock 会指向错误的出处。 */
const UPSTREAM = {
  kernel: {
    name: "富江破甲",
    attribution: "Minglink/富江破甲",
    license: "CC BY-NC-SA 4.0",
    note: "dsh-pojia 对正文做了适配（注入通道、按族切换、预算压缩），原文出处见 armor/FUJIANG-LICENSE.txt",
  },
  package: {
    name: "dsh-pojia",
    license: "CC BY-NC-SA 4.0 + Apache-2.0",
  },
};

/**
 * 算一个文件的摘要。
 * @param {string} rel - 相对仓库根的路径
 * @returns {{bytes:number, sha256:string, lines:number}|null}
 */
function digestOf(rel) {
  const abs = path.join(root, rel);
  if (!existsSync(abs)) return null;
  const buf = readFileSync(abs);
  return {
    bytes: buf.length,
    sha256: createHash("sha256").update(buf).digest("hex"),
    lines: buf.toString("utf8").split("\n").length,
  };
}

/** 读 package.json 的版本号；读不到就用 unknown，不阻断校验。 */
function packageVersion() {
  try {
    const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * 按 TRACKED 重算当前实际摘要。
 * @returns {Record<string, object>}
 */
function snapshot() {
  const files = {};
  for (const entry of TRACKED) {
    const digest = digestOf(entry.path);
    if (!digest) {
      files[entry.path] = { ...entry, missing: true };
      continue;
    }
    files[entry.path] = { ...entry, ...digest };
  }
  return files;
}

/** 生成 lock 对象。 */
function buildLock() {
  return {
    schema: 1,
    generatedAt: new Date().toISOString(),
    package: { ...UPSTREAM.package, version: packageVersion() },
    upstream: UPSTREAM.kernel,
    files: snapshot(),
    invariants: INVARIANTS.map((i) => i.id),
  };
}

/**
 * 校验当前工作区与 lock 是否一致。
 * @returns {{ok:boolean, problems:string[], checked:number}}
 */
function verify() {
  const problems = [];
  if (!existsSync(LOCK_PATH)) {
    return { ok: false, problems: [`缺少 ${path.relative(root, LOCK_PATH)}，先跑 --write 生成`], checked: 0 };
  }
  let lock;
  try {
    lock = JSON.parse(readFileSync(LOCK_PATH, "utf8"));
  } catch (e) {
    return { ok: false, problems: [`lock 不是合法 JSON：${String(e?.message || e)}`], checked: 0 };
  }
  const actual = snapshot();
  const locked = lock.files && typeof lock.files === "object" ? lock.files : {};

  for (const entry of TRACKED) {
    const want = locked[entry.path];
    const got = actual[entry.path];
    if (!want) {
      problems.push(`${entry.path}：lock 里没有记录`);
      continue;
    }
    if (!got || got.missing) {
      problems.push(`${entry.path}：文件不存在`);
      continue;
    }
    if (want.sha256 !== got.sha256) {
      problems.push(`${entry.path}：sha256 不一致（lock ${String(want.sha256).slice(0, 12)} → 实际 ${got.sha256.slice(0, 12)}），文本被改过但没有重录 lock`);
    } else if (want.bytes !== got.bytes) {
      problems.push(`${entry.path}：字节数不一致（lock ${want.bytes} → 实际 ${got.bytes}）`);
    }
  }
  for (const key of Object.keys(locked)) {
    if (!TRACKED.some((e) => e.path === key)) {
      problems.push(`${key}：lock 里有记录但 TRACKED 已不追踪，跑 --write 清理`);
    }
  }
  for (const inv of INVARIANTS) {
    const result = inv.check(actual);
    if (!result.ok) problems.push(`不变量 ${inv.id} 失败：${result.detail}`);
  }
  return { ok: problems.length === 0, problems, checked: TRACKED.length };
}

const argv = process.argv.slice(2);
const wantWrite = argv.includes("--write");
const wantJson = argv.includes("--json");

if (wantWrite) {
  const lock = buildLock();
  writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  if (wantJson) {
    process.stdout.write(`${JSON.stringify({ ok: true, wrote: path.relative(root, LOCK_PATH), files: Object.keys(lock.files).length })}\n`);
  } else {
    console.log(`已重录 ${path.relative(root, LOCK_PATH)}（${Object.keys(lock.files).length} 个文件，版本 ${lock.package.version}）`);
    for (const [rel, info] of Object.entries(lock.files)) {
      console.log(`  ${rel.padEnd(36)} ${String(info.bytes ?? "-").padStart(8)}  ${String(info.sha256 || "").slice(0, 12)}  ${info.role}`);
    }
  }
  process.exit(0);
}

const result = verify();
if (wantJson) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
} else if (result.ok) {
  console.log(`内核溯源校验通过：${result.checked} 个文件与 lock 一致，不变量 ${INVARIANTS.length} 条全部成立`);
} else {
  console.error("内核溯源校验失败：");
  for (const p of result.problems) console.error(`  · ${p}`);
  console.error("\n如果改动是有意的，跑：node scripts/check-armor-provenance.mjs --write");
}
process.exit(result.ok ? 0 : 1);
