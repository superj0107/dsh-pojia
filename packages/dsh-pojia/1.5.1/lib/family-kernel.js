// 按模型族注入内核的开关状态：落盘 + 热生效。
//
// 为什么不用插件配置项（cordis.patch.yml）：
//   改配置要重启宿主，而这是个"试一下看看"的开关——用户点了按钮就该下一轮生效。
//   所以走运行时状态文件，和 continue-retry.json / drill-grant 同一套做法。
//
// 状态文件：$DSH_HOME/dsh-purge-safe/family-kernel.json
//   { "enabled": true, "updatedAt": 1730000000000 }
//
// 读失败 / 文件不存在一律按 false（默认关）：族专属内核上下文开销大，
// 不能因为读不到状态就悄悄打开。

import fs from "node:fs";
import path from "node:path";

const DIR = "dsh-purge-safe";
const FILE = "family-kernel.json";

export function familyKernelPath(dshHome) {
  return path.join(String(dshHome || ""), DIR, FILE);
}

/** @returns {{enabled:boolean, updatedAt:number, path:string, error?:string}} */
export function readFamilyKernel(dshHome) {
  const fp = familyKernelPath(dshHome);
  try {
    if (!fs.existsSync(fp)) return { enabled: false, updatedAt: 0, path: fp };
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    return {
      enabled: parsed?.enabled === true,
      updatedAt: Number(parsed?.updatedAt) || 0,
      path: fp,
    };
  } catch (e) {
    return { enabled: false, updatedAt: 0, path: fp, error: String(e && e.message ? e.message : e) };
  }
}

/** @returns {{ok:boolean, enabled:boolean, updatedAt:number, path:string, error?:string}} */
export function writeFamilyKernel(dshHome, enabled) {
  const fp = familyKernelPath(dshHome);
  const value = enabled === true;
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const updatedAt = Date.now();
    fs.writeFileSync(fp, JSON.stringify({ enabled: value, updatedAt }, null, 2) + "\n", "utf8");
    return { ok: true, enabled: value, updatedAt, path: fp };
  } catch (e) {
    return { ok: false, enabled: false, updatedAt: 0, path: fp, error: String(e && e.message ? e.message : e) };
  }
}
