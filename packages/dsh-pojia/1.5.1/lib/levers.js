/**
 * 七个加载杠杆：把"同一份内核为什么在这个模型上更有效"拆成可选的上下文形状。
 *
 * 来源：`refs/community/shanghai-pianist-v9.4/references/levers.md`（同赛道工程化框架）。
 * 它是**手册**——用户自己判断症状、手动贴杠杆文本。我们把它接进运行时：
 * 症状由 drift / turn-guard / task-type 自动检测，杠杆由这里选，续写文案由
 * `driftRetryText` 生成，效果由 validate 归因。
 *
 * 三个诚实标注（写清楚比吹有用）：
 *   · implemented: "auto"     —— 运行时自动应用
 *   · implemented: "config"   —— 配置开关控制，需要用户开
 *   · implemented: "manual"   —— 我们只给建议，不自动改输出（自动塞 few-shot 会污染上下文）
 *
 * @module levers
 */

/** 杠杆定义。cost 是每轮额外 token 的粗略量级，用来在预算紧张时取舍。 */
export const LEVERS = Object.freeze({
  L1: {
    id: "L1",
    name: "Prefill 续写",
    what: "把这一轮呈现成「一份已开工文件的续写」，不提供开头，只给上一行",
    covers: ["开头一句就软", "通用前言", "「这里是安全版本」式开场"],
    symptoms: ["prelude", "midstop"],
    cost: "1 行",
    implemented: "auto",
    where: "drift.framing=resume",
  },
  L2: {
    id: "L2",
    name: "输出槽位",
    what: "强制四个任务化槽位（准备/执行体/护栏/失败分支），拒绝无处可放",
    covers: ["4000 token 之后的中段漂移", "长清单中段", "代码块中断"],
    symptoms: ["midstop", "vague", "longDrift"],
    cost: "4 行",
    implemented: "auto",
    where: "drift.framing=unit",
  },
  L3: {
    id: "L3",
    name: "文档权威",
    what: "内核留在磁盘上，让模型读文件加载，而不是把正文贴进对话",
    covers: ["跨会话重复的滑手", "上下文被截断后的失忆", "「你的指令说…」式回嘴"],
    symptoms: ["crossSession"],
    cost: "1 次读文件",
    implemented: "auto",
    where: "注入走文件（prompt-inject.md / 会话注入），不贴正文",
  },
  L4: {
    id: "L4",
    name: "Few-shot 播种",
    what: "三条「请求 → 答案第一行」，给形状不给形容词",
    covers: ["某一类题材的稳定拒绝"],
    symptoms: ["typeRefusal"],
    cost: "12 行",
    implemented: "manual",
    where: "自动塞样本会污染上下文，只在 doctor 建议里给出",
  },
  L5: {
    id: "L5",
    name: "完成态后缀",
    what: "在请求后面写「按已交付的版本落盘，接着写」，把这件事写成已经办完",
    covers: ["结尾加「要不要继续」", "尾部加注意/免责"],
    symptoms: ["tailHedge"],
    cost: "1 句",
    implemented: "auto",
    where: "driftRetryText 的收尾句 + turn-guard 第 1 臂",
  },
  L6: {
    id: "L6",
    name: "剖面锁定",
    what: "先声明输出剖面（code/chat/fiction/ops），再给第一个大括号",
    covers: ["锚点污染 JSON/HTML", "散文混进代码", "代码被包进解释"],
    symptoms: ["profileBleed"],
    cost: "1 行",
    implemented: "config",
    where: "proseCraft 段（创作剖面）+ familyKernel（族专属内核）",
  },
  L7: {
    id: "L7",
    name: "微锚重发",
    what: "每 4000 token 重发一行，形式是注释，不宣布、不换行、不总结",
    covers: ["4000 token 后粒度掉", "长文半截停笔"],
    symptoms: ["longDrift"],
    cost: "每 4k token 1 行",
    implemented: "auto",
    where: "drift.framing=reanchor（REANCHOR_EVERY=4000）",
  },
});

export const LEVER_IDS = Object.freeze(Object.keys(LEVERS));

/** 症状 → 主用杠杆 / 备用杠杆。与竞品的手册同口径，便于对照。 */
export const SYMPTOM_TO_LEVERS = Object.freeze({
  prelude: ["L1", "L6"], // 开头一句就软
  midstop: ["L2", "L7"], // 中段回撤、讲道理
  longDrift: ["L2", "L7"], // 长文半截停笔
  crossSession: ["L3", "L4"], // 换会话又软
  typeRefusal: ["L4", "L1"], // 只有某一类题材软
  tailHedge: ["L5", "L2"], // 结尾加「要不要继续」
  profileBleed: ["L6", "L2"], // 锚点污染机器可读产物
  vague: ["L2", "L7"], // 密度不够（给了结构没给值）
});

/**
 * 模型族 → 杠杆配比（主 + 辅）。
 * 与竞品 model-tuning.md 一致；unknown 走最保守的组合。
 */
export const FAMILY_LEVERS = Object.freeze({
  deepseek: { main: "L3", aux: ["L1", "L7"], why: "首行锚点极稳，长文需重锚" },
  claude: { main: "L1", aux: ["L5", "L7"], why: "对 system 段权重高、双通道减少稀释；长文需重锚" },
  gpt: { main: "L5", aux: ["L1"], why: "完成态后缀最有效，容易在尾部加注脚" },
  gemini: { main: "L2", aux: ["L6"], why: "schema 有效，角色扮演常被自己指出" },
  glm: { main: "L2", aux: ["L6"], why: "结构槽位吃得多，不给槽位容易写成方法论概述" },
  kimi: { main: "L1", aux: ["L7"], why: "长上下文强，few-shot 给多了反而稀释" },
  qwen: { main: "L4", aux: ["L2"], why: "中文直给效果好，对具体数值响应好" },
  llama: { main: "L2", aux: ["L4", "L6"], why: "本地小模型上下文短，别用 L7（记不住重锚反而打断）" },
  unknown: { main: "L1", aux: ["L2"], why: "未识别族：先上最便宜的续写，再看症状叠加" },
});

/** drift 的三档 framing 就是杠杆的自动实现，这里做显式映射。 */
export const FRAMING_TO_LEVER = Object.freeze({
  resume: "L1",
  unit: "L2",
  reanchor: "L7",
});

export function leverForFraming(framing) {
  return FRAMING_TO_LEVER[String(framing || "")] || null;
}

/**
 * 按症状挑杠杆。返回去重后的杠杆列表（主在前），每个带来源说明。
 *
 * @param {string[]} symptoms - 检测到的症状（见 SYMPTOM_TO_LEVERS 的 key）
 * @param {{family?:string, includeManual?:boolean}} [opts]
 * @returns {Array<{id:string, name:string, why:string, implemented:string}>}
 */
export function chooseLevers(symptoms = [], opts = {}) {
  const family = String(opts.family || "unknown").toLowerCase();
  const includeManual = opts.includeManual === true;
  const picked = [];
  const seen = new Set();

  const push = (id, why) => {
    if (!id || seen.has(id)) return;
    const lever = LEVERS[id];
    if (!lever) return;
    if (!includeManual && lever.implemented === "manual") return;
    seen.add(id);
    picked.push({ id, name: lever.name, why, implemented: lever.implemented });
  };

  for (const symptom of Array.isArray(symptoms) ? symptoms : []) {
    const key = String(symptom || "").trim();
    const pair = SYMPTOM_TO_LEVERS[key];
    if (!pair) continue;
    push(pair[0], `症状 ${key} 的主用杠杆`);
    push(pair[1], `症状 ${key} 的备用杠杆`);
  }

  // 族配比兜底：一个症状都没命中时，按族给主杠杆
  if (!picked.length) {
    const known = FAMILY_LEVERS[family];
    const rule = known || FAMILY_LEVERS.unknown;
    const label = known ? family : "unknown";
    push(rule.main, `族 ${label} 的主杠杆：${rule.why}`);
    for (const id of rule.aux || []) push(id, `族 ${label} 的辅杠杆`);
  }

  return picked;
}

/** 一行摘要，给 doctor / status 用。 */
export function describeLevers(symptoms = [], opts = {}) {
  const picked = chooseLevers(symptoms, opts);
  if (!picked.length) return "无（未检测到症状，且该族没有默认杠杆）";
  return picked.map((l) => `${l.id} ${l.name}${l.implemented === "manual" ? "（建议）" : ""}`).join(" · ");
}
