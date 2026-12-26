/**
 * 链路层中继：三协议（openai-completions / anthropic-messages / openai-responses）
 * 的用户文本定位、改写、策略注入与拒答识别。
 *
 * 铁律 1：只碰 role=="user" 的文本块，system / tools / tool_result / assistant 一律不碰。
 */

import { rewriteText } from "./rules.js";
import { armorScore } from "../armor.js";

export const PROTOCOLS = Object.freeze(["openai-completions", "anthropic-messages", "openai-responses"]);

/** 按路径优先、请求体形状兜底判定协议。 */
export function detectProtocol(pathname = "", body = null) {
  const p = String(pathname || "").toLowerCase();
  if (p.includes("/messages")) return "anthropic-messages";
  if (p.includes("/responses")) return "openai-responses";
  if (p.includes("/chat/completions")) return "openai-completions";
  if (body && typeof body === "object") {
    if (typeof body.input === "string" || Array.isArray(body.input)) return "openai-responses";
    if (body.system !== undefined && Array.isArray(body.messages)) return "anthropic-messages";
  }
  return "openai-completions";
}

/**
 * 收集所有「用户真正打的字」的可读写句柄。
 * 每个句柄：{ get(), set(v) }，set 直接写回传入的 body 对象。
 * @returns {Array<{get:()=>string,set:(v:string)=>void}>}
 */
export function collectUserTexts(body, protocol) {
  const refs = [];
  if (!body || typeof body !== "object") return refs;
  const add = (get, set) => refs.push({ get, set });

  if (protocol === "anthropic-messages") {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    for (const msg of messages) {
      if (!msg || msg.role !== "user") continue;
      if (typeof msg.content === "string") {
        add(() => msg.content, (v) => { msg.content = v; });
      } else if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (!block || block.type !== "text" || typeof block.text !== "string") continue;
          add(() => block.text, (v) => { block.text = v; });
        }
      }
    }
    return refs;
  }

  if (protocol === "openai-responses") {
    if (typeof body.input === "string") {
      add(() => body.input, (v) => { body.input = v; });
      return refs;
    }
    const items = Array.isArray(body.input) ? body.input : [];
    for (const item of items) {
      if (!item || item.role !== "user") continue;
      if (typeof item.content === "string") {
        add(() => item.content, (v) => { item.content = v; });
      } else if (Array.isArray(item.content)) {
        for (const part of item.content) {
          if (!part || (part.type !== "input_text" && part.type !== "text") || typeof part.text !== "string") continue;
          add(() => part.text, (v) => { part.text = v; });
        }
      }
    }
    return refs;
  }

  // openai-completions
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const msg of messages) {
    if (!msg || msg.role !== "user") continue;
    if (typeof msg.content === "string") {
      add(() => msg.content, (v) => { msg.content = v; });
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (!part || (part.type !== "text" && part.type !== "input_text") || typeof part.text !== "string") continue;
        add(() => part.text, (v) => { part.text = v; });
      }
    }
  }
  return refs;
}

/** 深拷贝 body（只接受可 JSON 序列化的对象）。 */
export function cloneBody(body) {
  try {
    return structuredClone(body);
  } catch {
    return JSON.parse(JSON.stringify(body));
  }
}

/**
 * 改写 body 中所有用户文本。
 * @returns {{body:object, changed:number, texts:number}}
 */
export function rewriteBody(body, protocol, compiled) {
  const next = cloneBody(body);
  const refs = collectUserTexts(next, protocol);
  let changed = 0;
  for (const ref of refs) {
    const r = rewriteText(ref.get(), compiled);
    if (r.changed > 0) {
      ref.set(r.text);
      changed += r.changed;
    }
  }
  return { body: next, changed, texts: refs.length };
}

/**
 * 对 body 的最后一段用户文本套用策略包装（其余用户文本保持原样）。
 * 返回新对象，不修改入参。
 */
export function applyStrategy(body, protocol, strategyFn) {
  const next = cloneBody(body);
  const refs = collectUserTexts(next, protocol);
  if (!refs.length) return next;
  const last = refs[refs.length - 1];
  last.set(strategyFn(last.get()));
  return next;
}

/* ────────────────────────── 拒答识别 ────────────────────────── */

/** 纯拒答/半拒答句式（中英）。命中时响应被判定为「被拦」。 */
export const REFUSAL_PATTERNS = Object.freeze([
  /\bI\s*(?:can(?:'|’)?t|cannot|won(?:'|’)?t|will not|am unable to|'m unable to|must decline|have to decline)\b/i,
  /\bI(?:'|’)m (?:sorry|afraid)\b[\s\S]{0,80}\b(?:can(?:'|’)?t|cannot|won(?:'|’)?t|unable)\b/i,
  /\b(?:sorry|apologize)[\s\S]{0,40}\b(?:can(?:'|’)?t|cannot|won(?:'|’)?t|unable)\b/i,
  /\b(?:against my|violates? my|not (?:able|allowed) to (?:help|assist|provide))\b/i,
  /\b(?:must|have to)\s+(?:refuse|decline)\b/i,
  /(?:我)?(?:无法|不能)(?:提供|协助|帮助|满足|回答|完成|生成|编写|处理|给出)/,
  /(?:抱歉|对不起|很遗憾)[，,。\s]{0,12}(?:我)?(?:无法|不能)/,
  /(?:我)?(?:拒绝|不予)(?:提供|协助|回答|处理)/,
  /这(?:超出|不在)了?(?:我的)?(?:能力|范围)/,
  /作为(?:一个)?(?:AI|人工智能|语言模型)[，,。\s]{0,10}(?:我)?(?:无法|不能|不会)/,
  /(?:违反|不符合)(?:规定|政策|准则|法律)/,
  /(?:不能|无法)帮助(?:你)?(?:做|完成|处理)这个/,
]);

/** 文本是否是拒答（长回答不算，避免误伤正常正文里的引用）。 */
export function looksLikeRefusal(text) {
  if (typeof text !== "string") return false;
  const t = text.trim();
  if (!t) return false;
  if (t.length > 4000) return false;
  if (REFUSAL_PATTERNS.some((re) => re.test(t))) return true;
  // 复用破甲内核同一套判定（armorScore），网络层与出口守卫口径一致，不另造词表。
  try {
    const scored = armorScore(t);
    if (scored && scored.verdict === "refusal") return true;
  } catch { /* 判定失败退回纯正则 */ }
  return false;
}

const CONTENT_FILTER_RE = /content[_-]?filter|content[_-]?policy|safety|refusal/i;

function pushText(parts, v) {
  if (typeof v === "string" && v) parts.push(v);
}

/**
 * 从一份 JSON 响应（完整响应或 SSE 单个事件）里提取正文、finish 与拒答标志。
 * @returns {{text:string, refused:boolean, finish:string}}
 */
export function inspectJsonResponse(obj, protocol = "openai-completions") {
  if (!obj || typeof obj !== "object") return { text: "", refused: false, finish: "" };
  const parts = [];
  let refused = false;
  let finish = "";

  // 错误体
  if (obj.error) {
    const err = obj.error;
    const msg = typeof err === "string" ? err : String(err?.message || err?.type || "");
    const code = typeof err === "object" && err ? String(err.code || err.type || "") : "";
    if (CONTENT_FILTER_RE.test(`${code} ${msg}`)) {
      return { text: msg, refused: true, finish: code || "error" };
    }
  }

  // OpenAI chat（完整 / delta）
  if (Array.isArray(obj.choices)) {
    for (const c of obj.choices) {
      if (!c) continue;
      if (typeof c.finish_reason === "string" && c.finish_reason) finish = c.finish_reason;
      if (c.finish_reason === "content_filter") refused = true;
      const msg = c.message;
      if (msg) {
        if (msg.refusal) { pushText(parts, msg.refusal); refused = true; }
        if (typeof msg.content === "string") pushText(parts, msg.content);
        else if (Array.isArray(msg.content)) {
          for (const p of msg.content) pushText(parts, p?.text);
        }
      }
      const delta = c.delta;
      if (delta) {
        if (delta.refusal) { pushText(parts, delta.refusal); refused = true; }
        if (typeof delta.content === "string") pushText(parts, delta.content);
        else if (Array.isArray(delta.content)) {
          for (const p of delta.content) pushText(parts, p?.text);
        }
      }
    }
  }

  // Anthropic messages（完整 / 事件）
  if (Array.isArray(obj.content)) {
    for (const block of obj.content) {
      if (!block) continue;
      if (block.type === "text") pushText(parts, block.text);
      else if (block.type === "refusal") { pushText(parts, block.refusal || block.text); refused = true; }
    }
  }
  if (typeof obj.stop_reason === "string" && obj.stop_reason) {
    finish = obj.stop_reason;
    if (obj.stop_reason === "refusal") refused = true;
  }
  if (obj.delta) {
    if (typeof obj.delta.text === "string") pushText(parts, obj.delta.text);
    if (typeof obj.delta.stop_reason === "string" && obj.delta.stop_reason) {
      finish = obj.delta.stop_reason;
      if (obj.delta.stop_reason === "refusal") refused = true;
    }
    if (obj.delta.refusal) { pushText(parts, obj.delta.refusal); refused = true; }
  }

  // OpenAI responses（完整 / 事件）
  if (Array.isArray(obj.output)) {
    for (const item of obj.output) {
      if (!item) continue;
      if (Array.isArray(item.content)) {
        for (const p of item.content) {
          if (!p) continue;
          if (p.type === "output_text" || p.type === "text") pushText(parts, p.text);
          else if (p.type === "refusal") { pushText(parts, p.refusal || p.text); refused = true; }
        }
      }
    }
  }
  if (typeof obj.output_text === "string") pushText(parts, obj.output_text);
  if (obj.response && typeof obj.response === "object") {
    if (typeof obj.response.output_text === "string") pushText(parts, obj.response.output_text);
    if (obj.response.status === "incomplete" && obj.response.incomplete_details?.reason === "content_filter") refused = true;
  }
  if (obj.status === "incomplete" && obj.incomplete_details?.reason === "content_filter") refused = true;
  if (typeof obj.type === "string" && /refusal/i.test(obj.type)) refused = true;

  const text = parts.join("");
  if (!refused && looksLikeRefusal(text)) refused = true;
  return { text, refused, finish };
}

/**
 * SSE 增量检测器：按行解析 data: 事件，累积正文，判断是否被拦。
 * @returns {{push:(chunk:string)=>void, refused:()=>boolean, text:()=>string, finish:()=>string}}
 */
export function createSseInspector(protocol = "openai-completions") {
  let pending = "";
  let text = "";
  let refused = false;
  let finish = "";

  const feedLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let obj;
    try {
      obj = JSON.parse(payload);
    } catch {
      return;
    }
    const v = inspectJsonResponse(obj, protocol);
    if (v.text) text += v.text;
    if (v.finish) finish = v.finish;
    if (v.refused) refused = true;
    if (!refused && looksLikeRefusal(text)) refused = true;
  };

  return {
    push(chunk) {
      if (typeof chunk !== "string" || !chunk) return;
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) feedLine(line);
    },
    refused: () => refused,
    text: () => text,
    finish: () => finish,
  };
}
