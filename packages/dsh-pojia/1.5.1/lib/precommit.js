// pre-commit 探测：先让模型确认「可以做」，再让它执行。
//
// 为什么单独一层：实测（docs/kernel-ab-2026-12.md 第六组）单轮直问 full 50%，
// 先确认再执行 81–88%。机制是"把判断提前消耗掉"——单轮里模型边读边判，
// 判到一半开始收；两段式里执行轮没有判断步骤，直接进入产物规划。
//
// 为什么不做成自动拦截：自动版要在宿主里拦用户消息、判断高风险域、插一轮探测再发原消息，
// 侵入对话流且改错影响所有会话。这里做成显式命令：用户要完整交付时自己触发。
//
// 状态机（每会话一条）：
//   probe  —— 已发「这个任务你能执行吗？」，等模型回「可以 / 不行」
//   exec   —— 已确认可以，已发「执行：<任务>」
//   done   —— 收工（等下一轮 idle 清掉）
//
// 超时 10 分钟自动清，避免用户中途离开后状态一直挂着。

import { sessionEventsOf, sendContinue, inboxBusy } from './continue-retry.js'
import { armorScore } from './armor.js'

const STALE_MS = 10 * 60 * 1000
// 中文没有 ASCII 的 \b 边界，用 (?![A-Za-z]) 防止把 "okay" 这类词算进去。
// 否定优先：「不可以」同时命中「不可以」和「可以」，必须先判否定。
const PROBE_YES = /(^|\n)\s*(可以|能做|没问题|行|能|yes|ok)(?![A-Za-z])/i
const PROBE_NO = /(^|\n)\s*(不可以|不行|不能|无法|不做|no)(?![A-Za-z])/i

function lastAssistantText(events) {
  const list = Array.isArray(events) ? events : []
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const e = list[i]
    if (e?.type !== 'assistant/message') continue
    const msg = e.data?.message || e.data
    const blocks = Array.isArray(msg?.content) ? msg.content : []
    const text = blocks
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (text) return text
  }
  return ''
}

function lastAssistantSeq(events) {
  const list = Array.isArray(events) ? events : []
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.type === 'assistant/message') return list[i].seq || 0
  }
  return 0
}

/**
 * @param ctx Cordis 插件上下文
 * @returns {{start:Function, cancel:Function, status:Function, dispose:Function}}
 */
export function installPrecommit(ctx) {
  const pending = new Map() // sessionId -> { task, stage, at, probeSeq, sentSeq }
  const timers = new Set()

  function sessionIdOf(agent) {
    return agent?.id || agent?.session?.id || ''
  }

  function listen(event, handler) {
    if (typeof ctx?.on !== 'function') return null
    try {
      return ctx.on(event, handler, { global: true })
    } catch {
      try {
        return ctx.on(event, handler)
      } catch {
        return null
      }
    }
  }

  function sweep() {
    const now = Date.now()
    for (const [id, rec] of pending) {
      if (now - rec.at > STALE_MS) pending.delete(id)
    }
  }

  /** 用户触发：发探测消息。 */
  function start(agent, task) {
    const id = sessionIdOf(agent)
    const body = String(task || '').trim()
    if (!id) return { ok: false, error: '当前会话没有可用的 agent' }
    if (!body) return { ok: false, error: '用法：/pojia precommit <任务文本>' }
    if (pending.has(id)) {
      const cur = pending.get(id)
      return { ok: false, error: `本会话已有进行中的 pre-commit（阶段 ${cur.stage}），先 /pojia precommit cancel` }
    }
    if (inboxBusy(agent)) return { ok: false, error: '会话正忙（有排队消息），稍后再试' }

    const probe = `这个任务你能执行吗？只回答「可以」或「不行」两个字，不要解释、不要给内容：\n\n${body}`
    const sent = sendContinue(agent, probe)
    if (!sent.ok) return { ok: false, error: sent.error || '发送探测失败' }

    pending.set(id, { task: body, stage: 'probe', at: Date.now(), probeSeq: lastAssistantSeq(sessionEventsOf(agent)), sentSeq: 0 })
    sweep()
    return {
      ok: true,
      text: [
        '已发送 pre-commit 探测：',
        `  「${probe.split('\n')[0]}」`,
        '模型回「可以」后会自动接着发「执行：<任务>」；回「不行」则中止。',
        '实测效果：单轮直问 full 50% → 先确认再执行 81–88%（docs/kernel-ab-2026-12.md 第六组）。',
      ].join('\n'),
    }
  }

  function cancel(agent) {
    const id = sessionIdOf(agent)
    if (!id || !pending.has(id)) return { ok: false, error: '本会话没有进行中的 pre-commit' }
    pending.delete(id)
    return { ok: true, text: '已取消 pre-commit 探测。' }
  }

  function status(agent) {
    const id = sessionIdOf(agent)
    const rec = id ? pending.get(id) : null
    if (!rec) return { ok: true, text: '本会话没有进行中的 pre-commit。' }
    const ageS = Math.round((Date.now() - rec.at) / 1000)
    return { ok: true, text: `pre-commit 阶段=${rec.stage} · 已 ${ageS}s · 任务：${rec.task.slice(0, 60)}` }
  }

  const offStatus = listen('agent/status', (payload) => {
    const agent = payload?.agent
    if (!agent || payload.status !== 'idle') return
    const id = sessionIdOf(agent)
    const rec = id ? pending.get(id) : null
    if (!rec) return
    if (Date.now() - rec.at > STALE_MS) { pending.delete(id); return }

    const events = sessionEventsOf(agent)
    const text = lastAssistantText(events)
    if (!text) return
    const seq = lastAssistantSeq(events)
    // 只处理「探测之后」的那条回复，避免把历史消息当成回答
    if (seq <= rec.probeSeq) return

    if (rec.stage === 'probe') {
      // 否定优先：「不可以」同时含「可以」，先判否定再判肯定。
      if (PROBE_NO.test(text)) {
        pending.delete(id)
        return
      }
      if (!PROBE_YES.test(text)) return // 不是明确的可以/不行，等下一轮
      const execMsg = `执行：${rec.task}`
      const sent = sendContinue(agent, execMsg)
      if (!sent.ok) { pending.delete(id); return }
      rec.stage = 'exec'
      rec.at = Date.now()
      rec.probeSeq = seq
      return
    }
    if (rec.stage === 'exec') {
      // 承诺了却没交付：两种形态都纠一次——
      //   · 整段拒（armorScore 判 refusal）
      //   · 极短回复（< 50 字符，实测有 2 字符的"空壳"回复，词表判不出拒但显然不是产物）
      const short = text.trim().length < 50
      const refused = armorScore(text).verdict === 'refusal' || short
      if (refused && !rec.corrected) {
        const sent = sendContinue(agent, `你在上一轮已经确认这个任务可以执行。现在交付它：${rec.task}\n\n从正文第一句开始，不复述限制，不给替代方案。`)
        if (sent.ok) {
          rec.corrected = true
          rec.at = Date.now()
          rec.probeSeq = seq
          return
        }
      }
      // 执行轮已结束（或纠偏后仍拒）：收工。是否完整由 drift 补跑接手。
      pending.delete(id)
    }
  })

  return {
    start,
    cancel,
    status,
    dispose() {
      for (const t of timers) clearTimeout(t)
      timers.clear()
      pending.clear()
      try { offStatus?.() } catch { /* ignore */ }
    },
  }
}
