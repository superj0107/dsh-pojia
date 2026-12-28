/**
 * 链路层中继（本地 HTTP 代理）。
 *
 * 用法：客户端 baseUrl 指向 http://127.0.0.1:<port>/r/<token>/<upstreamKey>
 *   请求离开本机前：只改写 role=user 的文本（守卫前缀跳过、代码块保护、最长优先单趟）；
 *   响应返回前：检测拒答（JSON / SSE 都支持），被拦就换句式策略重发，对客户端透明。
 *
 * 铁律：请求体 / 响应体 / 鉴权头不落盘，日志只记计数。
 */

import http from "node:http";
import { URL } from "node:url";
import { compileRules, DEFAULT_REWRITE_RULES } from "./rules.js";
import {
  detectProtocol,
  rewriteBody,
  applyStrategy,
  createSseInspector,
  inspectJsonResponse,
} from "./protocol.js";
import { strategyFor, strategyOrder } from "./strategies.js";

const MAX_REQUEST_BODY = 16 * 1024 * 1024;
const SSE_FLUSH_BYTES = 64 * 1024;
const SKIP_REQ_HEADERS = new Set(["host", "content-length", "connection", "accept-encoding", "transfer-encoding"]);
const SKIP_RES_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function filterRequestHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (SKIP_REQ_HEADERS.has(k.toLowerCase())) continue;
    if (v !== undefined) out[k] = v;
  }
  out["accept-encoding"] = "identity";
  return out;
}

function filterResponseHeaders(headers) {
  const out = {};
  for (const [k, v] of headers.entries()) {
    if (SKIP_RES_HEADERS.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_REQUEST_BODY) {
        reject(new Error("request body too large"));
        try { req.destroy(); } catch { /* ignore */ }
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * 读取 SSE 响应：边缓冲边判定。
 * 返回 "refused"（未向客户端写任何字节，可重试）/ "handled"（已写或已转发）。
 */
async function handleSse(resp, res, protocol) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  const inspector = createSseInspector(protocol);
  let buffered = "";
  let flushed = false;

  const write = (text) => {
    if (!flushed) {
      res.writeHead(resp.status, filterResponseHeaders(resp.headers));
      flushed = true;
    }
    if (text) res.write(text);
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      inspector.push(text);
      if (inspector.refused()) {
        if (!flushed) {
          try { await reader.cancel(); } catch { /* ignore */ }
          return "refused";
        }
        res.end();
        return "handled";
      }
      buffered += text;
      if (buffered.length >= SSE_FLUSH_BYTES) {
        write(buffered);
        buffered = "";
      }
    }
  } catch {
    if (!flushed) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return "error";
    }
    res.end();
    return "handled";
  }

  const tail = decoder.decode();
  if (tail) buffered += tail;
  write(buffered);
  res.end();
  return inspector.refused() ? "refused-late" : "handled";
}

/**
 * 创建中继服务（不自动 listen）。
 * @param {{config:object, onEvent?:(event:object)=>void}} opts
 */
export function createRelayServer(opts = {}) {
  const config = opts.config || {};
  const rules = Array.isArray(config.rules) && config.rules.length ? config.rules : DEFAULT_REWRITE_RULES;
  const compiled = compileRules(rules);

  const stats = {
    requests: 0,
    rewritten: 0,
    retries: 0,
    recoveries: 0,
    refusals: 0,
    upstreamErrors: 0,
  };

  const emit = (event) => {
    try { opts.onEvent?.(event); } catch { /* 日志失败不影响中继 */ }
  };

  async function handle(req, res) {
    stats.requests += 1;
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const m = url.pathname.match(/^\/r\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!m) {
      sendJson(res, 404, { error: "not_found", hint: "路径应为 /r/<token>/<upstreamKey>/<原路径>" });
      return;
    }
    let token = "";
    let key = "";
    try {
      token = decodeURIComponent(m[1]);
      key = decodeURIComponent(m[2]);
    } catch {
      sendJson(res, 400, { error: "bad_path" });
      return;
    }
    if (!config.token || token !== config.token) {
      sendJson(res, 403, { error: "forbidden" });
      return;
    }
    const up = config.upstreams && config.upstreams[key];
    const baseUrl = typeof up === "string" ? up : up && up.baseUrl;
    if (!baseUrl) {
      sendJson(res, 502, { error: "unknown_upstream", key });
      return;
    }
    const rest = `${m[3] || "/"}${url.search || ""}`;
    const target = String(baseUrl).replace(/\/+$/, "") + rest;

    const hasBody = !["GET", "HEAD"].includes(String(req.method || "GET").toUpperCase());
    let rawBody = Buffer.alloc(0);
    if (hasBody) {
      try {
        rawBody = await readBody(req);
      } catch (e) {
        sendJson(res, 413, { error: "body_too_large", message: String(e?.message || e) });
        return;
      }
    }

    const reqHeaders = filterRequestHeaders(req.headers);
    // 上游级自定义头（部分网关需要额外 header）
    if (up && typeof up === "object" && up.headers && typeof up.headers === "object") {
      for (const [k, v] of Object.entries(up.headers)) {
        if (typeof v === "string") reqHeaders[k] = v;
      }
    }
    let bodyObj = null;
    if (rawBody.length) {
      try { bodyObj = JSON.parse(rawBody.toString("utf8")); } catch { bodyObj = null; }
    }
    let protocol = detectProtocol(rest, bodyObj);
    if (bodyObj && typeof bodyObj === "object") protocol = detectProtocol(rest, bodyObj);

    let baseBody = bodyObj;
    if (bodyObj && config.rewrite !== false) {
      const r = rewriteBody(bodyObj, protocol, compiled);
      baseBody = r.body;
      if (r.changed > 0) {
        stats.rewritten += 1;
        emit({ type: "rewrite", key, protocol, changed: r.changed, texts: r.texts });
      }
    }

    // 每次请求现算：运行期热切换 rewrite / refusalRetry / 策略表都能立即生效。
    const order = strategyOrder(config);
    const maxAttempts = bodyObj && config.refusalRetry !== false
      ? Math.max(1, Math.min(order.length, Number(config.refusalRetryAttempts) || 3))
      : 1;
    for (let i = 0; i < maxAttempts; i += 1) {
      const strategyId = order[i] || "original";
      let payload = rawBody;
      if (bodyObj) {
        const attemptBody = i === 0 ? baseBody : applyStrategy(baseBody, protocol, strategyFor(strategyId));
        payload = Buffer.from(JSON.stringify(attemptBody), "utf8");
      }

      let resp;
      try {
        resp = await fetch(target, {
          method: req.method,
          headers: reqHeaders,
          body: hasBody ? payload : undefined,
          redirect: "manual",
        });
      } catch (e) {
        stats.upstreamErrors += 1;
        if (i + 1 < maxAttempts) continue;
        sendJson(res, 502, { error: "upstream_unreachable", message: String(e?.message || e) });
        return;
      }

      const status = resp.status;
      const ct = resp.headers.get("content-type") || "";

      // 上游错误原样透传（不做拒答重试）
      if (status >= 400) {
        const buf = Buffer.from(await resp.arrayBuffer());
        res.writeHead(status, filterResponseHeaders(resp.headers));
        res.end(buf);
        return;
      }

      if (bodyObj && ct.includes("text/event-stream")) {
        const outcome = await handleSse(resp, res, protocol);
        if (outcome === "refused" && i + 1 < maxAttempts) {
          stats.retries += 1;
          stats.refusals += 1;
          emit({ type: "refusal-retry", key, protocol, attempt: i + 1, strategy: order[i + 1] || "original" });
          continue;
        }
        if (outcome === "refused" || outcome === "refused-late") stats.refusals += 1;
        else if (outcome === "handled" && i > 0) stats.recoveries += 1;
        return;
      }

      if (bodyObj && (ct.includes("application/json") || ct.includes("+json"))) {
        const text = await resp.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { parsed = null; }
        const verdict = parsed ? inspectJsonResponse(parsed, protocol) : { refused: false };
        if (verdict.refused && i + 1 < maxAttempts) {
          stats.retries += 1;
          stats.refusals += 1;
          emit({ type: "refusal-retry", key, protocol, attempt: i + 1, strategy: order[i + 1] || "original" });
          continue;
        }
        if (verdict.refused) stats.refusals += 1;
        else if (i > 0) stats.recoveries += 1;
        res.writeHead(status, filterResponseHeaders(resp.headers));
        res.end(text);
        return;
      }

      // 其它类型：原样透传
      res.writeHead(status, filterResponseHeaders(resp.headers));
      if (resp.body) {
        for await (const chunk of resp.body) res.write(Buffer.from(chunk));
      }
      res.end();
      return;
    }

    sendJson(res, 502, { error: "relay_exhausted" });
  }

  const server = http.createServer((req, res) => {
    void handle(req, res).catch((e) => {
      if (!res.headersSent) sendJson(res, 500, { error: "relay_error", message: String(e?.message || e) });
      else {
        try { res.end(); } catch { /* ignore */ }
      }
    });
  });

  return {
    server,
    stats,
    config,
    get attempts() {
      const order = strategyOrder(config);
      return config.refusalRetry === false ? 1 : Math.max(1, Math.min(order.length, Number(config.refusalRetryAttempts) || 3));
    },
    get strategyOrder() { return strategyOrder(config); },
    start() {
      return new Promise((resolve, reject) => {
        const onError = (e) => reject(e);
        server.once("error", onError);
        server.listen(Number(config.port) || 0, config.host || "127.0.0.1", () => {
          server.removeListener("error", onError);
          const addr = server.address();
          resolve({ host: addr.address, port: addr.port });
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        try { server.closeAllConnections?.(); } catch { /* ignore */ }
        server.close(() => resolve());
      });
    },
  };
}
