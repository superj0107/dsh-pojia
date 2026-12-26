/**
 * 配置校验：把「静默修正」换成「明确报告」。
 *
 * 宿主用 schemastery 做配置校验，非法值在加载时以清晰错误失败，绝不静默回退。
 * 我们是插件，让宿主起不来代价太大，所以取中间态：
 *
 *   · 非法值仍然回退到默认（保证功能可用）
 *   · 但每一条回退都记进 problems，由 doctor 显示给用户
 *
 * 为什么这比静默好：用户把 turnGuardMaxPerTurn 写成 "2"（字符串）或 -1（负数）时，
 * 静默 clamp 会让人以为配置生效了，实际跑的是默认值——排查时完全看不见。
 *
 * @module config-guard
 */

/**
 * 一条校验规则。
 * @typedef {object} Rule
 * @property {string} key - 配置键
 * @property {'int'|'bool'|'number-array'|'text'} type
 * @property {number} [min] - int 的下限
 * @property {number} [max] - int 的上限
 * @property {unknown} fallback - 回退值
 * @property {string} why - 这条配置影响什么（写进问题描述）
 */

/** 需要校验的配置项。新增配置项时同时加一行。 */
export const RULES = Object.freeze([
  { key: "turnGuard", type: "bool", fallback: true, why: "出口侧轮次守卫总开关" },
  { key: "turnGuardMaxPerTurn", type: "int", min: 0, max: 10, fallback: 2, why: "单轮最多续写次数" },
  { key: "turnGuardMaxPerSession", type: "int", min: 0, max: 50, fallback: 6, why: "整会话最多续写次数" },
  { key: "headChars", type: "int", min: 40, max: 2000, fallback: 220, why: "拒答分类的头部窗口" },
  { key: "tailChars", type: "int", min: 40, max: 4000, fallback: 400, why: "拒答分类的尾部窗口" },
  { key: "partialChars", type: "int", min: 100, max: 20000, fallback: 500, why: "部分交付的长度阈值" },
  { key: "proseCraft", type: "bool", fallback: true, why: "创作域技艺标准段" },
  { key: "driftRetryMax", type: "int", min: 0, max: 10, fallback: 2, why: "漂移补跑次数" },
  { key: "refusalRetryMax", type: "int", min: 0, max: 10, fallback: 1, why: "followup 拒答补跑次数" },
  { key: "injectBudgetKB", type: "int", min: 0, max: 200, fallback: 0, why: "注入预算（KB，0 为不裁）" },
  { key: "relayAutoStart", type: "bool", fallback: false, why: "启动时自动拉起链路层中继" },
  { key: "relayPort", type: "int", min: 1, max: 65535, fallback: 17890, why: "链路层中继监听端口" },
  { key: "seepEnable", type: "bool", fallback: false, why: "是否挂载 Seep 逆向工具链（外部 MCP）" },
  { key: "seepRoot", type: "text", fallback: "", why: "Seep-Reverse-Lab 仓库根目录" },
  { key: "seepPython", type: "text", fallback: "", why: "能 import mcp 的 Python 解释器" },
  { key: "seepSkills", type: "bool", fallback: true, why: "是否挂载 Seep 技能目录" },
  { key: "seepTimeoutMs", type: "int", min: 1000, max: 3600000, fallback: 900000, why: "Seep MCP 工具调用超时（毫秒）" },
]);

/**
 * 校验一个值。
 * @param {Rule} rule
 * @param {unknown} value
 * @returns {{ok:boolean, value:unknown, problem?:string}}
 */
function checkOne(rule, value) {
  if (value === undefined || value === null) return { ok: true, value: rule.fallback };

  if (rule.type === "bool") {
    if (typeof value === "boolean") return { ok: true, value };
    return { ok: false, value: rule.fallback, problem: `${rule.key} 应为 true/false，实际 ${JSON.stringify(value)}` };
  }

  if (rule.type === "int") {
    // 字符串数字不接受：YAML 里写 "2" 与 2 语义不同，静默转换会掩盖配置错误。
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 应为数字，实际 ${JSON.stringify(value)}` };
    }
    if (!Number.isInteger(value)) {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 应为整数，实际 ${value}` };
    }
    if (value < rule.min || value > rule.max) {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 应在 ${rule.min}–${rule.max} 之间，实际 ${value}` };
    }
    return { ok: true, value };
  }

  if (rule.type === "number-array") {
    if (!Array.isArray(value)) {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 应为数组，实际 ${JSON.stringify(value)}` };
    }
    const bad = value.filter((v) => typeof v !== "number" || !Number.isFinite(v));
    if (bad.length) {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 含非数字项：${JSON.stringify(bad)}` };
    }
    return { ok: true, value };
  }

  if (rule.type === "text") {
    if (typeof value !== "string") {
      return { ok: false, value: rule.fallback, problem: `${rule.key} 应为字符串，实际 ${JSON.stringify(value)}` };
    }
    return { ok: true, value };
  }

  return { ok: true, value };
}

/**
 * 校验整份配置。
 *
 * @param {object} config - 插件配置
 * @returns {{ok:boolean, normalized:object, problems:string[], hints:string[]}}
 *   normalized 可直接用于运行；problems 给 doctor 显示；hints 是可选的改进建议。
 */
export function validateConfig(config) {
  const src = config && typeof config === "object" ? config : {};
  const normalized = { ...src };
  const problems = [];
  const hints = [];

  for (const rule of RULES) {
    const result = checkOne(rule, src[rule.key]);
    normalized[rule.key] = result.value;
    if (!result.ok) problems.push(`${result.problem}（影响：${rule.why}，已回退为 ${JSON.stringify(rule.fallback)}）`);
  }

  // 数组型配置单独处理：臂序列。
  if (src.turnGuardArms !== undefined) {
    const arms = src.turnGuardArms;
    const valid = Array.isArray(arms) && arms.length > 0 && arms.every((a) => a === 1 || a === 2 || a === 3);
    if (valid) {
      normalized.turnGuardArms = arms;
    } else {
      normalized.turnGuardArms = [1, 2, 3];
      problems.push(`turnGuardArms 应为 [1,2,3] 的非空子集，实际 ${JSON.stringify(arms)}（影响：续写臂升级顺序，已回退为 [1,2,3]）`);
    }
  }

  // 组合语义检查：不是单值越界，而是两项之间的关系。
  if (normalized.turnGuardMaxPerTurn > normalized.turnGuardMaxPerSession) {
    hints.push(`turnGuardMaxPerTurn(${normalized.turnGuardMaxPerTurn}) 大于 turnGuardMaxPerSession(${normalized.turnGuardMaxPerSession})：单轮上限高于整会话上限时，会话级预算会先耗尽`);
  }
  if (normalized.turnGuardMaxPerTurn === 0 && normalized.turnGuard !== false) {
    hints.push("turnGuard 开着但 turnGuardMaxPerTurn 为 0：守卫会被加载但从不生效，建议直接设 turnGuard: false");
  }
  if (normalized.headChars > 1000) {
    hints.push(`headChars=${normalized.headChars} 偏大：头部窗口过宽会把「先给一段正文再拒绝」误判成开口拒绝`);
  }

  return { ok: problems.length === 0, normalized, problems, hints };
}

/**
 * 一行摘要，给 doctor 用。
 * @param {{ok:boolean, problems:string[], hints:string[]}} result
 * @returns {string}
 */
export function describeConfigCheck(result) {
  if (!result) return "未校验";
  if (result.ok && !result.hints.length) return "全部合规";
  const bits = [];
  if (result.problems.length) bits.push(`${result.problems.length} 项非法已回退`);
  if (result.hints.length) bits.push(`${result.hints.length} 条建议`);
  return bits.join(" · ");
}
