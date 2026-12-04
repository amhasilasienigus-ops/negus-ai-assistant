// NEGUS AI — Exness-only market data backend.
// Read-only signed Exness requests. Credentials never leave this serverless function.
const crypto = require("crypto");
const { requireExnessAuth, requireNegusAuth } = require("../_lib/negus-auth");

let cachedAccessPoint = "";
let cachedAt = 0;
let cachedAccountId = "";
let cachedGateway = "";

function send(res, status, body) {
  res.status(status);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  return res.end(JSON.stringify(body));
}
function allowedOrigin(origin) {
  return !origin || [
    "https://amhasilasienigus-ops.github.io",
    "https://negus-ai-assistant.vercel.app",
    "https://negus-ai-assistant-git-feature-single-pin-session-auth-negusai.vercel.app"
  ].includes(origin);
}
function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}
function privateKey() {
  const value = process.env.EXN_PRIVATE_KEY;
  if (!value) throw fail("Private key is missing", "PRIVATE_KEY_MISSING");
  try {
    if (/^[0-9a-fA-F]{128}$/.test(value)) {
      const raw = Buffer.from(value, "hex");
      const prefix = Buffer.from("302e020100300506032b657004220420", "hex");
      const key = crypto.createPrivateKey({ key: Buffer.concat([prefix, raw.subarray(0, 32)]), format: "der", type: "pkcs8" });
      const derived = crypto.createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
      if (!crypto.timingSafeEqual(derived, raw.subarray(32, 64))) throw new Error("Key pair mismatch");
      return key;
    }
    return crypto.createPrivateKey(value);
  } catch (_) { throw fail("Private key format or key pair is invalid", "PRIVATE_KEY_INVALID"); }
}
function b64url(buffer) {
  return buffer.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function signedHeaders(path) {
  const apiKey = process.env.EXN_API_KEY;
  if (!apiKey) throw fail("API key is missing", "API_KEY_MISSING");
  const timestamp = Date.now();
  const payload = {
    api_key: apiKey, idempotency_key: "", timestamp, sign_version: 1,
    method: "GET", path,
    body_hash: b64url(crypto.createHash("sha256").update("").digest())
  };
  const data = Buffer.from(JSON.stringify(payload), "utf8");
  return {
    "EXN-API-KEY": apiKey, "EXN-IDEMPOTENCY-KEY": "",
    "EXN-TIMESTAMP": String(timestamp), "EXN-SIGN-VERSION": "1",
    "EXN-DATA": b64url(data), "EXN-SIGN": b64url(crypto.sign(null, data, privateKey())),
    Accept: "application/json"
  };
}
async function exnessGet(base, path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await fetch(base + path, {
      method: "GET", headers: signedHeaders(path), cache: "no-store",
      redirect: "error", signal: controller.signal
    });
    const raw = await response.text();
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response.ok) {
      const error = fail("Exness API request failed", "EXNESS_HTTP_ERROR");
      error.status = response.status;
      error.upstreamCode = body.error_code ?? body.code ?? body.error?.code ?? null;
      error.upstreamMessage = body.error_message ?? body.description ?? body.message ?? body.error?.message ?? null;
      throw error;
    }
    return body;
  } finally { clearTimeout(timer); }
}
async function accessPoint(accountId) {
  const gateway = process.env.EXN_DISCOVERY_BASE_URL;
  if (!gateway) throw fail("Discovery URL is missing", "DISCOVERY_URL_MISSING");
  if (cachedAccessPoint && cachedAccountId === accountId && cachedGateway === gateway && Date.now() - cachedAt < 3600000) return cachedAccessPoint;
  let parsed;
  try {
    parsed = new URL(gateway.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) throw new Error("invalid");
  } catch (_) { throw fail("Discovery URL format is invalid", "DISCOVERY_URL_INVALID"); }
  const path = "/v1/trading/access-point?account_id=" + encodeURIComponent(accountId);
  const result = await exnessGet(parsed.origin, path);
  if (typeof result.access_point !== "string" || !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(result.access_point)) throw fail("Invalid Exness access point", "ACCESS_POINT_INVALID");
  cachedAccessPoint = result.access_point.replace(/\/+$/, "");
  cachedAccountId = accountId; cachedGateway = gateway; cachedAt = Date.now();
  return cachedAccessPoint;
}

async function latestQuote() {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw fail("Supabase market quote storage is not configured", "SUPABASE_CONFIG_MISSING");
  const url = base.replace(/\/$/, "") + "/rest/v1/market_ticks?select=instrument,bid,ask,mid,timestamp,updated_at&instrument=eq.EURUSD&limit=1";
  const headers = { apikey: key, Accept: "application/json" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = "Bearer " + key;
  const response = await fetch(url, { headers, cache: "no-store" });
  if (!response.ok) throw fail("Could not read latest Exness tick from storage", "MARKET_TICK_READ_FAILED");
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw fail("No Exness live tick has been stored yet", "LIVE_TICK_NOT_READY");
  const q = rows[0];
  // updated_at is the server-side receipt time written by the live worker.
  // The broker's source timestamp can lag or use a different clock, so it must
  // not be used to decide whether the locally received tick is fresh.
  const receivedAt = q.updated_at || q.timestamp;
  const age = Math.max(0, (Date.now() - Date.parse(receivedAt)) / 1000);
  return { instrument: "EURUSD", bid: Number(q.bid), ask: Number(q.ask), mid: Number(q.mid), timestamp: q.timestamp || receivedAt, receivedAt, quoteAgeSeconds: age, stale: !Number.isFinite(age) || age > 10, marketState: "live" };
}
module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (!allowedOrigin(origin)) return send(res, 403, { ok: false, error: "Origin not allowed" });
  res.setHeader("Access-Control-Allow-Origin", origin || "https://amhasilasienigus-ops.github.io");
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return send(res, 405, { ok: false, error: "Method not allowed" });
  const required = ["EXN_API_KEY", "EXN_PRIVATE_KEY", "EXN_ACCOUNT_ID", "EXN_DISCOVERY_BASE_URL"];
  if (required.some(name => !process.env[name])) return send(res, 503, { ok: false, error: "Server configuration incomplete" });
  // Market quotes/candles are read-only public workspace data. Accept either
  // the Exness-scoped session used by the browser or the NEGUS session used by
  // the scheduled monitor; personal account endpoints remain Exness-scoped.
  const exnessAuth = await requireExnessAuth(req);
  if (!exnessAuth.ok) {
    const negusAuth = await requireNegusAuth(req);
    if (!negusAuth.ok) return send(res, negusAuth.status, { ok: false, error: negusAuth.error });
  }
  try {
    const type = String(req.query.type || "candles").toLowerCase();
    if (type === "quote") {
      const quote = await latestQuote();
      return send(res, 200, { ok: true, source: "Exness", quote });
    }
    if (type !== "candles") return send(res, 400, { ok: false, error: "type must be quote or candles" });
    const tf = String(req.query.timeframe || "M15").toUpperCase();
    const allowed = ["D1", "H4", "H1", "M30", "M15", "M5", "M1"];
    const multi = tf === "ALL";
    if (!multi && !allowed.includes(tf)) return send(res, 400, { ok: false, error: "Unsupported timeframe" });
    const count = Math.max(30, Math.min(500, Number.parseInt(req.query.count || "250", 10) || 250));
    const secondsByTf = { D1: 86400, H4: 14400, H1: 3600, M30: 1800, M15: 900, M5: 300, M1: 60 };
    const accountId = process.env.EXN_ACCOUNT_ID;
    if (!/^\d{1,20}$/.test(accountId)) throw fail("Invalid Exness account ID", "ACCOUNT_ID_INVALID");
    // One authenticated serverless request discovers the access point once and
    // fetches timeframes sequentially. This avoids seven simultaneous discovery
    // and candle requests from seven separate browser requests.
    const ap = await accessPoint(accountId);
    const selected = multi ? allowed : [tf];
    const timeframes = {};
    let coolingDownUntil = 0;
    for (const currentTf of selected) {
      if (Date.now() < coolingDownUntil) {
        timeframes[currentTf] = { ok: false, error: "Exness rate limit cooldown is active", code: "RATE_LIMIT_COOLDOWN" };
        continue;
      }
      const seconds = secondsByTf[currentTf];
      const from = new Date(Date.now() - count * seconds * 1000).toISOString();
      const path = "/v1/market-data/accounts/" + encodeURIComponent(accountId) + "/candles?" + new URLSearchParams({
        instrument: "EURUSD", price_type: "bid", timeframe: currentTf, from, count: String(count)
      }).toString();
      try {
        const result = await exnessGet(ap, path);
        timeframes[currentTf] = { ok: true, candles: Array.isArray(result.candles) ? result.candles : [] };
      } catch (error) {
        timeframes[currentTf] = {
          ok: false, error: error.message || "Exness candle request failed",
          code: error.code || null, upstreamStatus: error.status || null,
          upstreamCode: error.upstreamCode || null
        };
        if (error.status === 429) coolingDownUntil = Date.now() + 60000;
      }
      if (multi && currentTf !== selected[selected.length - 1] && !coolingDownUntil) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    if (multi) return send(res, 200, { ok: true, source: "Exness", instrument: "EURUSD", timeframes });
    const one = timeframes[tf];
    if (!one.ok) {
      const status = one.upstreamStatus === 429 ? 429 : 502;
      return send(res, status, { ok: false, error: one.error, code: one.code, upstreamStatus: one.upstreamStatus, upstreamCode: one.upstreamCode });
    }
    return send(res, 200, { ok: true, source: "Exness", instrument: "EURUSD", timeframe: tf, candles: one.candles });
  } catch (error) {
    console.error("NEGUS_EXNESS_MARKET_DATA_ERROR", {
      code: error.code || null, status: error.status || null,
      upstreamCode: error.upstreamCode || null,
      upstreamMessage: error.upstreamMessage || null,
      name: error.name || "Error"
    });
    const status = error.status ? 502 : error.code === "LIVE_TICK_NOT_READY" ? 503 : 500;
    return send(res, status, { ok: false, error: error.message || "Market data request failed", code: error.code || null, upstreamStatus: error.status || null, upstreamCode: error.upstreamCode || null });
  }
};
