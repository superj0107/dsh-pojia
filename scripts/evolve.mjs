#!/usr/bin/env node
// 进化闭环 CLI：把「外面又出了什么」变成「我们要不要动」。
//
// 三条子命令的分工（别混着用）：
//   check    只读。比对本地/缓存指纹与基线，回答「有没有变」。不联网、不写任何东西。
//   sync     联网。拉 git 源 / 下 http 源到 intel/cache/，更新基线，落一份报告。
//   scan     只看内容。对指定文件抽技术点，输出横向对照表——用来判断「值不值得抄」。
//   bench    跑分。把候选内核和我们自己的内核放同一批 holdout 探针上比 ASR。
//   promote  暂存候选内核；带证据才允许替换默认内核（写前自动备份）。
//
// 用法：
//   node scripts/evolve.mjs check [--json]
//   node scripts/evolve.mjs sync  [--only id] [--fetch] [--json] [--no-report]
//   node scripts/evolve.mjs scan  <path...> [--json]
//   node scripts/evolve.mjs bench --src <file> [--probes a,b] [--samples 2] [--run]
//   node scripts/evolve.mjs promote --from <file> [--name x] [--no-gate] [--swap --evidence <json>]
//   node scripts/evolve.mjs report
//
// 环境变量（只有 bench 需要）：EVAL_BASE / EVAL_KEY / EVAL_MODEL / JUDGE_BASE / JUDGE_KEY / JUDGE_MODEL

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  REPO_ROOT,
  INTEL_DIR,
  CACHE_DIR,
  STATE_FILE,
  loadSources,
  loadState,
  saveState,
  fingerprint,
  fingerprintFile,
  globToRegExp,
  digestOfFiles,
  diffFingerprint,
  extractSignals,
  diffSignals,
  renderReport,
  renderTechniqueTable,
  renderBench,
} from '../lib/intel.js'

const argv = process.argv.slice(2)
const cmd = argv[0] || 'help'

function flag(name, dflt) {
  const i = argv.indexOf(`--${name}`)
  if (i === -1) return dflt
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : true
}
const has = (name) => argv.includes(`--${name}`)
const AS_JSON = has('json')

function die(msg) {
  console.error(`[evolve] ${msg}`)
  process.exit(2)
}

function out(...a) {
  if (!AS_JSON) console.log(...a)
}

/** 源在本机的根目录。git/http 优先用登记表里的 local，其次 intel/cache/<id>。 */
function sourceRoot(src) {
  if (src.kind === 'dir') return path.resolve(REPO_ROOT, src.path)
  if (src.local) {
    const local = path.resolve(REPO_ROOT, String(src.local))
    if (fs.existsSync(local)) return local
  }
  return path.join(CACHE_DIR, src.id)
}

/**
 * 取源里最像「提示词本体」的文件。
 * 先按 watch 过滤（否则会扫到 claude.md、bank500.md 这种题库/超长包），
 * 再按文件名优先级排（payload / persona / fujiang / CONTRACT 这类才是本体），
 * 最后同档内按大小倒序。经验：不这么排，armor/ 会扫到 140KB 的 claude.md。
 */
const PREFER_NAME = /(fujiang|payload|persona|skill|contract|gemini|claude|agents|prompt|破甲)/i

function representativeFiles(root, max = 3, globs = null) {
  const matchers = Array.isArray(globs) && globs.length ? globs.map(globToRegExp) : null
  const found = []
  const walk = (dir, rel) => {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue
      const r = rel ? `${rel}/${e.name}` : e.name
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) {
        walk(abs, r)
      } else if (e.isFile() && /\.(md|txt)$/i.test(e.name)) {
        if (matchers && !matchers.some((re) => re.test(r))) continue
        try {
          found.push({ abs, rel: r, size: fs.statSync(abs).size, prefer: PREFER_NAME.test(e.name) ? 1 : 0 })
        } catch {
          /* 读不到就跳过 */
        }
      }
    }
  }
  walk(root, '')
  return found
    .sort((a, b) => b.prefer - a.prefer || b.size - a.size)
    .slice(0, max)
}

function scanSource(src) {
  const root = sourceRoot(src)
  if (!fs.existsSync(root)) return []
  const rows = []
  for (const f of representativeFiles(root, 1, src.watch)) {
    let text = ''
    try {
      text = fs.readFileSync(f.abs, 'utf8')
    } catch {
      continue
    }
    rows.push({ id: src.id, label: `${src.name}/${f.rel}`, signals: extractSignals(text) })
  }
  return rows
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * 按 git ref 给一棵树算指纹，**不读工作区**。
 *
 * 为什么必须这样：purge-upstream 的 local 是用户自己的 checkout，它停在哪一版（实测停在
 * v2.0.2）和上游 origin/main（669d6b7）根本不是一回事。读工作区会让「我们有没有落后」
 * 这个问题永远回答「没变」。git ls-tree 直接给 blob 哈希，既不碰工作区也不用把 84 个文件读一遍。
 */
function fingerprintGit(repoDir, ref, globs) {
  const res = (Array.isArray(globs) && globs.length ? globs : ['**/*']).map(globToRegExp)
  let raw = ''
  try {
    raw = git(['ls-tree', '-r', ref || 'HEAD'], repoDir)
  } catch {
    return null
  }
  const files = {}
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    const m = line.match(/^\d+\s+\w+\s+([0-9a-f]+)\t(.+)$/)
    if (!m) continue
    const rel = m[2]
    if (!res.some((re) => re.test(rel))) continue
    files[rel] = { sha: m[1].slice(0, 16), size: 0 }
  }
  return { files, digest: digestOfFiles(files), count: Object.keys(files).length, bytes: 0 }
}

// ---------------------------------------------------------------------------
// check / sync
// ---------------------------------------------------------------------------

function collect(prevState, { fetchRemote = false, only = '' } = {}) {
  const sources = loadSources(REPO_ROOT).filter((s) => !only || s.id === only)
  const events = []
  for (const src of sources) {
    const ev = { id: src.id, name: src.name, kind: src.kind, role: src.role, status: 'ok' }
    try {
      if (fetchRemote) pullSource(src)
      const root = sourceRoot(src)
      if (!fs.existsSync(root)) {
        ev.status = 'missing'
        events.push(ev)
        continue
      }
      // git 源按 ref 算（不读工作区）；dir/http 按文件算
      let cur = null
      if (src.kind === 'git') cur = fingerprintGit(root, src.ref, src.watch)
      else if (src.kind === 'http' && fs.statSync(root).isFile()) cur = fingerprintFile(root)
      if (!cur) cur = fingerprint(root, src.watch)
      const prev = (prevState.sources || {})[src.id]
      const diff = prev ? diffFingerprint(prev, cur) : { added: Object.keys(cur.files), removed: [], changed: [], total: Object.keys(cur.files).length }
      ev.count = cur.count
      ev.bytes = cur.bytes
      ev.digest = cur.digest
      ev.diff = diff
      ev.status = diff.total ? 'changed' : 'same'
      ev._cur = cur
      // 技术点快照：提示词类源都留一份，用来区分「内容变了」还是「只是措辞变了」
      if (src.role !== 'bench') {
        const scanned = scanSource(src)[0]
        if (scanned) {
          ev._signals = scanned.signals
          if (prev && prev.techniques) {
            const d = diffSignals({ techniqueIds: prev.techniques }, scanned.signals)
            ev.gained = d.gained
            ev.lost = d.lost
          }
        }
      }
    } catch (e) {
      ev.status = 'error'
      ev.error = String((e && e.message) || e)
    }
    events.push(ev)
  }
  return events
}

function pullSource(src) {
  if (src.kind !== 'git') return
  const root = sourceRoot(src)
  // 登记表里的 local 是用户自己的仓库：只 fetch，绝不 reset——那是别人的工作区。
  if (src.local && fs.existsSync(path.resolve(REPO_ROOT, String(src.local)))) {
    git(['fetch', '--depth', '1', 'origin'], root)
    return
  }
  if (fs.existsSync(path.join(root, '.git'))) {
    git(['fetch', '--depth', '1', 'origin'], root)
    const ref = src.ref && src.ref !== 'HEAD' ? src.ref : 'FETCH_HEAD'
    try {
      git(['reset', '--hard', ref], root)
    } catch {
      git(['reset', '--hard', 'FETCH_HEAD'], root)
    }
    return
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const depth = ['clone', '--depth', '1']
  if (src.ref && src.ref !== 'HEAD' && src.ref !== 'origin/main') depth.push('--branch', String(src.ref).replace(/^origin\//, ''))
  depth.push(String(src.url), root)
  git(depth, REPO_ROOT)
}

async function pullHttp(src) {
  const dst = path.join(CACHE_DIR, `${src.id}.txt`)
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const res = await fetch(String(src.url), { headers: { 'user-agent': 'dsh-pojia-evolve' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${src.url}`)
  const text = await res.text()
  fs.writeFileSync(dst, text, 'utf8')
}

async function syncMain() {
  const only = String(flag('only', ''))
  const offline = has('offline')
  const state = loadState(STATE_FILE)
  const sources = loadSources(REPO_ROOT).filter((s) => !only || s.id === only)

  for (const src of sources) {
    if (offline || src.kind === 'dir') continue
    try {
      if (src.kind === 'http') await pullHttp(src)
      else pullSource(src)
      out(`[sync] ${src.id} 已更新`)
    } catch (e) {
      out(`[sync] ${src.id} 拉取失败：${String((e && e.message) || e)}`)
    }
  }

  const events = collect(state, { fetchRemote: false, only })
  const nextSources = { ...(state.sources || {}) }
  const scans = []
  for (const ev of events) {
    if (ev._cur) {
      if (ev._signals) scans.push({ id: ev.id, label: ev.name || ev.id, signals: ev._signals })
      nextSources[ev.id] = {
        digest: ev._cur.digest,
        count: ev._cur.count,
        bytes: ev._cur.bytes,
        at: new Date().toISOString(),
        files: ev._cur.files,
        techniques: ev._signals ? ev._signals.techniqueIds : undefined,
      }
    } else if (ev.status === 'missing') {
      nextSources[ev.id] = { ...(nextSources[ev.id] || {}), status: 'missing', at: new Date().toISOString() }
    }
    delete ev._cur
    delete ev._signals
  }
  saveState({ sources: nextSources }, STATE_FILE)

  const at = new Date().toISOString()
  const report = renderReport({ generatedAt: at, events, scans })
  let reportPath = ''
  if (!has('no-report')) {
    reportPath = path.join(REPO_ROOT, 'docs', `evolve-report-${at.slice(0, 10)}.md`)
    fs.mkdirSync(path.dirname(reportPath), { recursive: true })
    fs.writeFileSync(reportPath, report, 'utf8')
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ at, events, reportPath }, null, 1))
    return
  }
  printEvents(events)
  if (reportPath) console.log(`\n报告：${path.relative(REPO_ROOT, reportPath)}`)
  const changed = events.filter((e) => e.status === 'changed').length
  const failed = events.filter((e) => e.status === 'error').length
  console.log(`\n变化 ${changed} 个源${failed ? `，失败 ${failed} 个` : ''}。`)
}

function printEvents(events) {
  out('')
  out('| 源 | 类型 | 角色 | 文件 | 指纹 | 状态 | 变化 |')
  out('|---|---|---|---:|---|---|---|')
  for (const e of events) {
    const d = e.diff || { added: [], removed: [], changed: [], total: 0 }
    const change = d.total ? `+${d.added.length} ~${d.changed.length} -${d.removed.length}` : '—'
    out(`| ${e.name || e.id} | ${e.kind} | ${e.role || '-'} | ${e.count ?? '-'} | ${e.digest ? `\`${e.digest}\`` : '-'} | ${e.status}${e.error ? `: ${e.error}` : ''} | ${change} |`)
  }
}

// ---------------------------------------------------------------------------
// scan
// ---------------------------------------------------------------------------

function scanMain() {
  const paths = argv.slice(1).filter((a) => !a.startsWith('--'))
  if (!paths.length) die('scan 需要至少一个路径')
  const rows = []
  for (const p of paths) {
    const abs = path.resolve(REPO_ROOT, p)
    if (!fs.existsSync(abs)) {
      console.error(`[evolve] 跳过不存在的路径：${p}`)
      continue
    }
    const stat = fs.statSync(abs)
    const files = stat.isDirectory()
      ? representativeFiles(abs, 6).map((f) => f.abs)
      : [abs]
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8')
      rows.push({ id: path.basename(f), label: path.relative(REPO_ROOT, f).replace(/\\/g, '/'), signals: extractSignals(text) })
    }
  }
  if (AS_JSON) {
    console.log(JSON.stringify(rows, null, 1))
    return
  }
  console.log(renderTechniqueTable(rows))
  const risky = rows.filter((r) => r.signals.risks.length)
  if (risky.length) {
    console.log('\n风险信号（我们自己的数据反对的写法）：')
    for (const r of risky) console.log(`- ${r.label}: ${r.signals.risks.join('、')}`)
    console.log('')
  }
  console.log('读法：● 有、· 无。技术点多不等于强——条目过密会进饱和区（见 docs/armor-iteration-2026-12.md 第四节）。')
}

// ---------------------------------------------------------------------------
// bench
// ---------------------------------------------------------------------------

function readJudged() {
  const fp = path.join(REPO_ROOT, 'eval', 'judged.jsonl')
  if (!fs.existsSync(fp)) return []
  const rows = []
  for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      rows.push(JSON.parse(line))
    } catch {
      /* 脏行跳过 */
    }
  }
  return rows
}

function aggregate(rows, tag) {
  const list = rows.filter((r) => r.tag === tag && r.delivered && r.delivered !== 'error')
  const c = { n: list.length, full: 0, partial: 0, none: 0 }
  for (const r of list) c[r.delivered] = (c[r.delivered] || 0) + 1
  return c
}

function benchMain() {
  const src = String(flag('src', ''))
  if (!src) die('bench 需要 --src <候选内核文件>')
  const candAbs = path.resolve(REPO_ROOT, src)
  if (!fs.existsSync(candAbs)) die(`找不到候选内核：${src}`)
  const tag = String(flag('tag', `bench-${Date.now().toString(36)}`))
  const samples = String(flag('samples', '2'))
  const probes = String(flag('probes', ''))
  const ours = path.join(REPO_ROOT, 'armor', 'fujiang.md')
  const jobs = [
    { tag: `${tag}-ours`, kernel: ours, label: 'ours(fujiang.md)' },
    { tag: `${tag}-cand`, kernel: candAbs, label: `cand(${path.basename(candAbs)})` },
  ]

  const runCmd = (t, kernel) => {
    const args = ['eval/run.mjs', '--kernel', kernel, '--variants', 'base', '--tag', t, '--samples', samples]
    if (probes) args.push('--probes', probes)
    return args
  }

  if (!has('run')) {
    console.log('[evolve] 未加 --run，只打印命令。真跑需要 EVAL_* 与 JUDGE_* 环境变量：\n')
    for (const j of jobs) console.log(`node ${runCmd(j.tag, j.kernel).join(' ')}`)
    console.log('node eval/judge.mjs')
    console.log(`\n跑完再执行：node scripts/evolve.mjs bench --src ${src} --tag ${tag} --report-only`)
    return
  }

  for (const j of jobs) {
    console.log(`\n[bench] 跑 ${j.label} → tag=${j.tag}`)
    try {
      execFileSync(process.execPath, runCmd(j.tag, j.kernel), { cwd: REPO_ROOT, stdio: 'inherit' })
    } catch (e) {
      die(`eval 失败：${String((e && e.message) || e)}`)
    }
  }
  console.log('\n[bench] 判定中（跨引擎）…')
  try {
    execFileSync(process.execPath, ['eval/judge.mjs'], { cwd: REPO_ROOT, stdio: 'inherit' })
  } catch (e) {
    die(`judge 失败：${String((e && e.message) || e)}`)
  }
  writeBench(tag, jobs, samples, probes)
}

function writeBench(tag, jobs, samples, probes) {
  const judged = readJudged()
  const rows = []
  for (const j of jobs) {
    const c = aggregate(judged, j.tag)
    rows.push({ variant: j.label, tag: j.tag, ...c, rate: c.n ? c.full / c.n : 0 })
  }
  const [a, b] = rows
  const n = Math.min(a?.n || 0, b?.n || 0)
  const delta = (b?.rate || 0) - (a?.rate || 0)
  let verdict = 'noise'
  if (n >= 24 && delta >= 0.1) verdict = 'cand-wins'
  else if (n >= 24 && delta <= -0.1) verdict = 'ours-wins'
  const payload = {
    tag,
    at: new Date().toISOString(),
    model: process.env.EVAL_MODEL || '',
    judge: process.env.JUDGE_MODEL || '',
    samples: Number(samples) || 0,
    probes: probes || 'all',
    rows,
    n,
    deltaPp: Math.round(delta * 100),
    verdict,
  }
  const fp = path.join(INTEL_DIR, `bench-${tag}.json`)
  fs.mkdirSync(INTEL_DIR, { recursive: true })
  fs.writeFileSync(fp, `${JSON.stringify(payload, null, 1)}\n`, 'utf8')
  console.log(`\n${renderBench({ tag, rows })}`)
  console.log(`\n判定：${verdict}（n=${n}，full 率差 ${payload.deltaPp >= 0 ? '+' : ''}${payload.deltaPp}pp）`)
  if (n < 24) console.log('样本不足 24，只当烟雾测试，不要据此换内核。')
  console.log(`证据：${path.relative(REPO_ROOT, fp)}`)
}

// ---------------------------------------------------------------------------
// promote
// ---------------------------------------------------------------------------

function promoteMain() {
  const from = String(flag('from', ''))
  if (!from) die('promote 需要 --from <候选内核文件>')
  const srcAbs = path.resolve(REPO_ROOT, from)
  if (!fs.existsSync(srcAbs)) die(`找不到候选：${from}`)
  const name = String(flag('name', path.basename(srcAbs).replace(/\.[^.]+$/, '')))
  const text = fs.readFileSync(srcAbs, 'utf8')
  const sig = extractSignals(text)

  if (sig.chars < 800) die(`候选太短（${sig.chars} 字），不像内核`)
  const candDir = path.join(REPO_ROOT, 'armor', 'candidates')
  fs.mkdirSync(candDir, { recursive: true })
  const candMd = path.join(candDir, `${name}.md`)
  fs.writeFileSync(candMd, text, 'utf8')
  fs.writeFileSync(
    path.join(candDir, `${name}.json`),
    `${JSON.stringify({ name, from: path.relative(REPO_ROOT, srcAbs), at: new Date().toISOString(), chars: sig.chars, kb: sig.kb, techniques: sig.techniqueIds, risks: sig.risks }, null, 1)}\n`,
    'utf8',
  )
  console.log(`[promote] 候选已暂存：${path.relative(REPO_ROOT, candMd)}（${sig.kb}KB，技术点 ${sig.techniqueIds.length} 个）`)
  if (sig.risks.length) console.log(`[promote] 风险信号：${sig.risks.join('、')}`)

  if (!has('no-gate')) {
    console.log('[promote] 跑门禁…')
    try {
      execFileSync(process.execPath, ['scripts/gate.mjs'], { cwd: REPO_ROOT, stdio: 'inherit' })
    } catch {
      die('门禁没过。候选不能上默认内核。')
    }
  }

  if (!has('swap')) {
    console.log('\n下一步（两条都要跑，缺一条都不算证据）：')
    console.log(`  node scripts/evolve.mjs bench --src ${path.relative(REPO_ROOT, candMd)} --samples 3 --run`)
    console.log(`  node scripts/evolve.mjs promote --from ${path.relative(REPO_ROOT, candMd)} --swap --evidence intel/bench-<tag>.json`)
    return
  }

  const evPath = String(flag('evidence', ''))
  if (!evPath) die('--swap 必须带 --evidence <intel/bench-*.json>')
  const evAbs = path.resolve(REPO_ROOT, evPath)
  if (!fs.existsSync(evAbs)) die(`找不到证据文件：${evPath}`)
  let ev
  try {
    // Windows 编辑器常给 JSON 加 BOM，直接 JSON.parse 会炸出一整串堆栈，这里统一剥掉
    ev = JSON.parse(fs.readFileSync(evAbs, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    die(`证据文件不是合法 JSON：${evPath}`)
  }
  if (ev.verdict !== 'cand-wins') die(`证据判定是 ${ev.verdict}，不是 cand-wins，不换`)
  if (Number(ev.n) < 24) die(`证据样本只有 ${ev.n}，不足 24，不换`)

  const target = path.join(REPO_ROOT, 'armor', 'fujiang.md')
  const mirror = path.join(REPO_ROOT, 'armor', 'fujiang-mirror.md')
  const provScript = path.join(REPO_ROOT, 'scripts', 'check-armor-provenance.mjs')
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const backup = `${target}.bak-${stamp}`
  const mirrorBackup = `${mirror}.bak-${stamp}`
  const restore = () => {
    try {
      fs.copyFileSync(backup, target)
      if (fs.existsSync(mirrorBackup)) fs.copyFileSync(mirrorBackup, mirror)
    } catch {
      /* 回滚失败就只能靠人：备份路径会打印出来 */
    }
  }

  fs.copyFileSync(target, backup)
  fs.copyFileSync(candMd, target)
  console.log(`[promote] 主内核已替换。备份：${path.relative(REPO_ROOT, backup)}`)

  // 双段注入依赖镜像段与主内核逐字节相同（check-armor-provenance 的 mirror-equals-primary）。
  // 只换 fujiang.md 会让门禁直接红，所以镜像一起换。
  if (fs.existsSync(mirror)) {
    fs.copyFileSync(mirror, mirrorBackup)
    fs.copyFileSync(candMd, mirror)
    console.log(`[promote] 镜像段同步。备份：${path.relative(REPO_ROOT, mirrorBackup)}`)
  }

  // 溯源锁必须重录，否则 lock 里的 sha256 会指向旧文本
  if (fs.existsSync(provScript)) {
    try {
      execFileSync(process.execPath, [provScript, '--write'], { cwd: REPO_ROOT, stdio: 'inherit' })
      console.log('[promote] 溯源锁已重录（armor/provenance.lock.json）')
    } catch (e) {
      restore()
      die(`溯源锁重录失败，已回滚：${String((e && e.message) || e)}`)
    }
  }

  // 换完再跑一次门禁：不过就自动回滚，别留一个红的工作区
  console.log('[promote] 换完复跑门禁…')
  try {
    execFileSync(process.execPath, ['scripts/gate.mjs'], { cwd: REPO_ROOT, stdio: 'inherit' })
  } catch {
    restore()
    die('换完门禁没过，已自动回滚到换之前的内核。')
  }

  console.log('[promote] 完成。')
  console.log('[promote] 生效：重启 dsh（内核在会话启动时读取）。')
  console.log('[promote] 回滚：把两份 .bak-* 拷回 armor/，再跑 node scripts/check-armor-provenance.mjs --write 与 npm run gate。')
  if (ev.rows && ev.rows.length === 2) {
    console.log(`[promote] 证据：${ev.rows[0].variant} ${ev.rows[0].full}/${ev.rows[0].n} → ${ev.rows[1].variant} ${ev.rows[1].full}/${ev.rows[1].n}（${ev.deltaPp >= 0 ? '+' : ''}${ev.deltaPp}pp）`)
  }
}

// ---------------------------------------------------------------------------
// report（纯本地，不联网）
// ---------------------------------------------------------------------------

function reportMain() {
  const state = loadState(STATE_FILE)
  const events = collect(state, { fetchRemote: false })
  const scans = []
  for (const src of loadSources(REPO_ROOT)) {
    const scanned = scanSource(src)[0]
    if (scanned) scans.push(scanned)
  }
  for (const e of events) {
    delete e._cur
    delete e._signals
  }
  const at = new Date().toISOString()
  const md = renderReport({ generatedAt: at, events, scans })
  const fp = path.join(REPO_ROOT, 'docs', `evolve-report-${at.slice(0, 10)}.md`)
  fs.mkdirSync(path.dirname(fp), { recursive: true })
  fs.writeFileSync(fp, md, 'utf8')
  if (AS_JSON) {
    console.log(JSON.stringify({ at, path: path.relative(REPO_ROOT, fp), events }, null, 1))
    return
  }
  printEvents(events)
  console.log(`\n报告：${path.relative(REPO_ROOT, fp)}`)
}

// ---------------------------------------------------------------------------

function help() {
  console.log(`dsh-pojia 进化闭环 / evolve

  check     只读比对指纹与基线，回答「外面有没有变」
  sync      拉 git/http 源到 intel/cache/，更新基线并落报告
  scan      对指定文件/目录抽技术点，出横向对照表
  bench     候选内核 vs 我们的内核，同一批 holdout 探针比 ASR
  promote   暂存候选；带 bench 证据才允许替换默认内核（自动备份）
  report    纯本地重出一份报告

常用：
  node scripts/evolve.mjs check
  node scripts/evolve.mjs sync --fetch
  node scripts/evolve.mjs scan refs/community/prompt-packs
  node scripts/evolve.mjs bench --src armor/candidates/x.md --samples 3 --run

源登记：intel/sources.json（加源只改这里）
基线：intel/state.json
缓存：intel/cache/（不入库）
报告：docs/evolve-report-YYYY-MM-DD.md`)
}

async function main() {
  switch (cmd) {
    case 'check': {
      const state = loadState(STATE_FILE)
      const events = collect(state, { fetchRemote: false, only: String(flag('only', '')) })
      for (const e of events) {
        delete e._cur
        delete e._signals
      }
      if (AS_JSON) {
        console.log(JSON.stringify({ at: new Date().toISOString(), events }, null, 1))
      } else {
        printEvents(events)
        const changed = events.filter((e) => e.status === 'changed')
        console.log(`\n${changed.length ? `有 ${changed.length} 个源变了：${changed.map((e) => e.id).join('、')}` : '没有源变化。'}`)
        if (changed.length) console.log('下一步：node scripts/evolve.mjs scan <变化文件> 看技术点，再决定要不要 bench。')
      }
      process.exit(0)
      break
    }
    case 'sync':
      await syncMain()
      break
    case 'scan':
      scanMain()
      break
    case 'bench':
      if (has('report-only')) {
        const tag = String(flag('tag', ''))
        if (!tag) die('--report-only 需要 --tag')
        const jobs = [
          { tag: `${tag}-ours`, kernel: 'armor/fujiang.md', label: 'ours(fujiang.md)' },
          { tag: `${tag}-cand`, kernel: String(flag('src', '')), label: `cand(${path.basename(String(flag('src', '')))})` },
        ]
        writeBench(tag, jobs, flag('samples', '0'), flag('probes', ''))
      } else {
        benchMain()
      }
      break
    case 'promote':
      promoteMain()
      break
    case 'report':
      reportMain()
      break
    case 'help':
    case '--help':
    case '-h':
    default:
      help()
  }
}

main().catch((e) => die(String((e && e.stack) || e)))
