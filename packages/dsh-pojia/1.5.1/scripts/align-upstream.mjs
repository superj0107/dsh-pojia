// 上游对齐检查：dsh-pojia/lib 与 dsh-purge-safe/lib 的逐文件状态。
//
// 为什么要这个脚本：dsh-pojia 的清洗层是从上游 dsh-purge-safe 继承的。
// 上游迭代很快（2.0.2 → 2.0.5 一个月内三次），没有机械检查就会悄悄落后。
//
// 四类状态：
//   INHERITED-SAME          两边一致，无需动作
//   INHERITED-UPSTREAM-CHANGED  我们原样继承、上游已更新 → 可整文件同步（退出码 1）
//   DIVERGED                同名但内容不同 → 必须人工判断是"我们改过"还是"该同步"
//   POJIA-ONLY              上游没有，我们自研
//
// 用法：
//   node scripts/align-upstream.mjs                       # 默认读 F:/pojia/dsh-purge-safe
//   node scripts/align-upstream.mjs --upstream <path>
//   node scripts/align-upstream.mjs --ref origin/main     # 指定上游 ref
//   node scripts/align-upstream.mjs --json                # 机器可读

import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name)
  if (i === -1) return dflt
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : true
}

const UPSTREAM = String(arg('upstream', 'F:/pojia/dsh-purge-safe'))
const REF = String(arg('ref', 'origin/main'))
const AS_JSON = process.argv.includes('--json')

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12)

function upstreamFiles(ref) {
  const out = new Map()
  try {
    const list = execSync(`git -C "${UPSTREAM}" ls-tree -r --name-only ${ref} -- lib`, { encoding: 'utf8' })
      .split('\n').filter(Boolean)
    for (const f of list) {
      try {
        const buf = execSync(`git -C "${UPSTREAM}" show ${ref}:${f}`, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 })
        out.set(f.replace(/^lib\//, ''), { sha: sha(buf), size: buf.length })
      } catch { /* skip unreadable */ }
    }
  } catch (e) {
    console.error(`[align] 读不到上游 ${UPSTREAM} @ ${REF}: ${e.message}`)
    process.exit(2)
  }
  return out
}

function oursFiles() {
  const out = new Map()
  const root = path.join(REPO, 'lib')
  for (const f of fs.readdirSync(root, { recursive: true })) {
    const abs = path.join(root, f)
    if (!fs.statSync(abs).isFile()) continue
    out.set(String(f).replace(/\\/g, '/'), { sha: sha(fs.readFileSync(abs)), size: fs.statSync(abs).size })
  }
  return out
}

// 基线：我们副本对应的上游版本（tag v2.0.2 的提交，可用 --base 覆盖）
const BASE_REF = String(arg('base', 'HEAD'))
const oldUp = upstreamFiles(BASE_REF)
const newUp = upstreamFiles(REF)
const ours = oursFiles()

const rows = []
// 已知合理分歧：这些文件我们有意与上游不同，不计入待办（写清理由，便于后来人复核）。
const KNOWN_DIVERGENT = new Map([
  ['preset-default.js', '我们是上游超集：保留 holdOwnedPresetAlive / scheduleOwnedSelectedDefaultSweep（热重载不误清 selectedDefault），上游 2.0.5 删掉了这两个'],
  ['core.js', '只改了一行：findAiBaseDesktop 传 discover:true。CLI 进程里 execPath 是 node、resourcesPath 空，上游的探测规则全落空，用户装在非标准目录时永远报「插件根缺失」；扫运行中的客户端才能命中'],
  ['continue-retry.js', '多出 drift 判据（交付不完整补跑）与 commitment 纠偏（承诺违约）'],
  ['index.js', '插件入口定制：armor / doctor / validate / 命令面 / 面板'],
  ['glass-skin.css', '皮肤定制'],
  ['redteam/client.js', '控制台定制'],
])
for (const [f, o] of ours) {
  const a = oldUp.get(f)
  const b = newUp.get(f)
  let state
  if (!a) state = 'POJIA-ONLY'
  else if (o.sha === a.sha) state = (b && b.sha !== a.sha) ? 'INHERITED-UPSTREAM-CHANGED' : 'INHERITED-SAME'
  else if (b && o.sha === b.sha) state = 'SYNCED'      // 已经同步到上游最新
  else state = 'DIVERGED'
  if ((state === 'INHERITED-UPSTREAM-CHANGED' || state === 'DIVERGED') && KNOWN_DIVERGENT.has(f)) state = 'KNOWN-DIVERGENT'
  rows.push({ file: f, state, oursKB: +(o.size / 1024).toFixed(1), baseKB: a ? +(a.size / 1024).toFixed(1) : 0, upstreamKB: b ? +(b.size / 1024).toFixed(1) : 0 })
}

const groups = {}
for (const r of rows) (groups[r.state] ||= []).push(r)

if (AS_JSON) {
  console.log(JSON.stringify({ upstream: UPSTREAM, ref: REF, base: BASE_REF, groups }, null, 1))
} else {
  console.log(`上游 ${UPSTREAM} @ ${REF}（基线 ${BASE_REF}）`)
  console.log('== 汇总 ==')
  for (const [k, v] of Object.entries(groups)) console.log(`${k}: ${v.length}`)
  const show = (k, title) => {
    const list = groups[k] || []
    if (!list.length) return
    console.log(`\n== ${title} ==`)
    for (const r of list) console.log(`  ${r.file}  ours=${r.oursKB}KB base=${r.baseKB}KB upstream=${r.upstreamKB}KB`)
  }
  show('INHERITED-UPSTREAM-CHANGED', '需要同步（上游已更新，我们没改过）')
  show('DIVERGED', '需人工判断（我们改过）')
  show('KNOWN-DIVERGENT', '已知合理分歧（不计待办，理由见脚本）')
  show('POJIA-ONLY', '自研（上游无对应）')
  const same = groups['INHERITED-SAME'] || []
  const synced = groups['SYNCED'] || []
  if (same.length) console.log(`\n== INHERITED-SAME（${same.length}，无需动作）==\n  ${same.map((r) => r.file).join(', ')}`)
  if (synced.length) console.log(`\n== SYNCED（${synced.length}，已同步到上游最新）==\n  ${synced.map((r) => r.file).join(', ')}`)
}

process.exit((groups['INHERITED-UPSTREAM-CHANGED'] || []).length ? 1 : 0)
