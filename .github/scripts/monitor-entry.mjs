import fs from "node:fs";
import crypto from "node:crypto";

const APP_ID = process.env.ONESIGNAL_APP_ID;
const REST_API_KEY = process.env.ONESIGNAL_REST_API_KEY;
const APP_URL = "https://amhasilasienigus-ops.github.io/negus-ai-assistant/";
const STATE_PATH = ".github/state/entry-monitor-state.json";
const API = "https://negus-ai-assistant.vercel.app/api/exness/market-data";
const ACCESS_PIN = process.env.NEGUS_CHAT_PIN;
let SESSION_TOKEN = "";
const TIMEFRAMES = [["D1","1d",86400],["H4","4h",14400],["H1","1h",3600],["M15","15m",900],["M5","5m",300]];
const MAX_QUOTE_AGE_SECONDS = 60;
const MAX_SPREAD_PIPS = 1.5;
const NEWS_BLOCK_MS = 30 * 60 * 1000;

if (!APP_ID || !REST_API_KEY) throw new Error("Missing OneSignal GitHub Actions secrets.");

async function fetchJson(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store", headers: { ...(SESSION_TOKEN ? { Authorization: `Bearer ${SESSION_TOKEN}` } : {}), Accept: "application/json" } });
    const raw = await response.text();
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response.ok) {
      const detail = [
        payload.code ? `code=${payload.code}` : "",
        payload.upstreamStatus ? `upstreamStatus=${payload.upstreamStatus}` : "",
        payload.upstreamCode ? `upstreamCode=${payload.upstreamCode}` : ""
      ].filter(Boolean).join(" ");
      throw new Error(`HTTP ${response.status} from ${url}${detail ? " (" + detail + ")" : ""}`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

async function sendPush(message) {
  const response = await fetch("https://api.onesignal.com/notifications?c=push", {
    method: "POST",
    headers: {
      Authorization: `Key ${REST_API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      app_id: APP_ID,
      included_segments: ["All"],
      headings: { en: "NEGUS AI PRICE ALERT" },
      contents: { en: `NEGUS AI PRICE ALERT · ${message}` },
      url: APP_URL,
      idempotency_key: crypto.randomUUID()
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) throw new Error(`OneSignal error ${response.status}: ${JSON.stringify(result)}`);
  if (Number.isFinite(Number(result.recipients)) && Number(result.recipients) <= 0) {
    throw new Error("OneSignal accepted zero recipients. Check device subscription.");
  }
  console.log("Push accepted:", result.id, "recipients:", result.recipients ?? "not reported");
  return result;
}

function candleTime(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" || /^\d+(?:\.\d+)?$/.test(String(value).trim())) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.floor(n > 1e12 ? n / 1000 : n);
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed / 1000) : null;
}

function normalizeCandle(raw) {
  if (!raw || typeof raw !== "object") return null;
  const time = candleTime(raw.openTime ?? raw.open_time ?? raw.time ?? raw.timestamp ?? raw.t ?? raw.date ?? raw.datetime);
  const open = Number(raw.open ?? raw.o), high = Number(raw.high ?? raw.h);
  const low = Number(raw.low ?? raw.l), close = Number(raw.close ?? raw.c);
  if (!time || ![open, high, low, close].every(Number.isFinite) || Math.min(open, high, low, close) <= 0) return null;
  if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) return null;
  return { time, open, high, low, close, isOpen: raw.isOpen === true || raw.is_open === true };
}

function extractCandles(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  for (const key of ["bars", "candles", "data", "result", "ohlc"]) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
      for (const nested of ["bars", "candles", "data", "ohlc"]) if (Array.isArray(value[nested])) return value[nested];
    }
  }
  return [];
}

function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) value = values[i] * k + value * (1 - k);
  return value;
}

function rsi(values, period = 14) {
  if (values.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = values[i] - values[i - 1];
    if (delta > 0) gain += delta; else loss -= delta;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  for (let i = period + 1; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(delta, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-delta, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atr(bars, period = 14) {
  if (bars.length <= period) return null;
  const ranges = [];
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i], prev = bars[i - 1];
    ranges.push(Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close)));
  }
  if (ranges.length < period) return null;
  let value = ranges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < ranges.length; i++) value = (value * (period - 1) + ranges[i]) / period;
  return value;
}

function inspectFrame(payload, timeframeSeconds) {
  const unique = new Map();
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const raw of extractCandles(payload)) {
    const candle = normalizeCandle(raw);
    // Treat timestamps as candle open-times and never analyze a candle until its full interval has elapsed.
    if (candle && !candle.isOpen && candle.time + timeframeSeconds <= nowSeconds) unique.set(candle.time, candle);
  }
  const bars = [...unique.values()].sort((a, b) => a.time - b.time);
  if (bars.length < 60) throw new Error(`Only ${bars.length} valid closed candles; 60 required for reliable EMA50/RSI/ATR`);
  const lastClosedAge = nowSeconds - (bars.at(-1).time + timeframeSeconds);
  const maxClosedAge = timeframeSeconds * 3;
  if (lastClosedAge > maxClosedAge) throw new Error(`Last closed candle is stale by ${Math.round(lastClosedAge)} seconds (limit ${maxClosedAge})`);
  const closes = bars.map(b => b.close), last = bars.at(-1), prev = bars.at(-2);
  const e20 = ema(closes, 20), e50 = ema(closes, 50);
  let trend = "NEUTRAL";
  if (e20 !== null && e50 !== null) {
    if (last.close > e20 && e20 > e50) trend = "BULLISH";
    else if (last.close < e20 && e20 < e50) trend = "BEARISH";
  }
  return { bars, last, prev, trend, rsi: rsi(closes), atr: atr(bars) };
}

function swingPoints(bars, left = 2, right = 2) {
  const highs = [], lows = [];
  for (let i = left; i < bars.length - right; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) isHigh = false;
      if (bars[j].low <= bars[i].low) isLow = false;
    }
    if (isHigh) highs.push({ price: bars[i].high, index: i });
    if (isLow) lows.push({ price: bars[i].low, index: i });
  }
  return { highs, lows };
}

function analyzeStructure(frame) {
  const bars = frame.bars, swings = swingPoints(bars, 2, 2), last = bars.at(-1);
  const priorHigh = swings.highs.filter(x => x.index < bars.length - 1).at(-1);
  const priorLow = swings.lows.filter(x => x.index < bars.length - 1).at(-1);
  const displacement = frame.atr > 0 && Math.abs(last.close - last.open) >= frame.atr * 0.65;
  const bullishSweep = !!priorLow && last.low < priorLow.price && last.close > priorLow.price;
  const bearishSweep = !!priorHigh && last.high > priorHigh.price && last.close < priorHigh.price;
  const bullishBOS = !!priorHigh && last.close > priorHigh.price;
  const bearishBOS = !!priorLow && last.close < priorLow.price;
  const prior = bars.slice(-9, -1);
  let priorTrend = "UNKNOWN";
  if (prior.length >= 6) {
    if (prior.at(-1).close > prior[0].close) priorTrend = "BULLISH";
    else if (prior.at(-1).close < prior[0].close) priorTrend = "BEARISH";
  }
  const bullishChoch = priorTrend === "BEARISH" && bullishBOS;
  const bearishChoch = priorTrend === "BULLISH" && bearishBOS;
  return {
    displacement,
    bullish: (bullishBOS || bullishChoch || bullishSweep) && displacement,
    bearish: (bearishBOS || bearishChoch || bearishSweep) && displacement,
    tags: [bullishBOS ? "BOS↑" : "", bearishBOS ? "BOS↓" : "", bullishChoch ? "CHoCH↑" : "",
      bearishChoch ? "CHoCH↓" : "", bullishSweep ? "Liquidity sweep↑" : "",
      bearishSweep ? "Liquidity sweep↓" : "", displacement ? "Displacement" : ""].filter(Boolean)
  };
}

function analyzeEntry(frame, price) {
  const bars = frame.bars, last = bars.at(-1), prev = bars.at(-2);
  const direction = last.close > last.open ? "BULLISH" : last.close < last.open ? "BEARISH" : "NEUTRAL";
  let fvg = null;
  for (let i = bars.length - 2; i >= 2 && i >= bars.length - 12; i--) {
    const a = bars[i - 2], c = bars[i];
    if (c.low > a.high) { fvg = { side: "BULLISH", low: a.high, high: c.low }; break; }
    if (c.high < a.low) { fvg = { side: "BEARISH", low: c.high, high: a.low }; break; }
  }
  if (fvg) fvg.retest = price >= fvg.low && price <= fvg.high;
  let ob = null;
  for (let i = bars.length - 2; i >= Math.max(1, bars.length - 8); i--) {
    const impulse = bars[i + 1], candidate = bars[i];
    if (impulse.close > impulse.open && candidate.close < candidate.open) {
      ob = { side: "BULLISH", low: candidate.low, high: candidate.open }; break;
    }
    if (impulse.close < impulse.open && candidate.close > candidate.open) {
      ob = { side: "BEARISH", low: candidate.open, high: candidate.high }; break;
    }
  }
  if (ob) ob.retest = price >= ob.low && price <= ob.high;
  return {
    bullish: (fvg?.side === "BULLISH" && fvg.retest) || (ob?.side === "BULLISH" && ob.retest) ||
      (direction === "BULLISH" && last.close > prev.high),
    bearish: (fvg?.side === "BEARISH" && fvg.retest) || (ob?.side === "BEARISH" && ob.retest) ||
      (direction === "BEARISH" && last.close < prev.low),
    tags: [fvg?.retest ? "FVG retest" : "", ob?.retest ? "OB retest" : "",
      direction === "BULLISH" && last.close > prev.high ? "Bullish PA break" : "",
      direction === "BEARISH" && last.close < prev.low ? "Bearish PA break" : ""].filter(Boolean)
  };
}

async function loadCalendar() {
  const data = await fetchJson("https://nfs.faireconomy.media/ff_calendar_thisweek.json", 20000);
  if (!Array.isArray(data) || !data.length) throw new Error("Economic calendar feed empty or invalid");
  const now = Date.now();
  const events = data.filter(e =>
    ["USD", "EUR"].includes(String(e.country || "").toUpperCase()) &&
    String(e.impact || "").toLowerCase() === "high" && e.title && Number.isFinite(Date.parse(e.date))
  );
  if (!events.length) throw new Error("No valid high-impact USD/EUR events in calendar feed");
  // Return verified events so the monitor can notify subscribers as well as block entries.
  return events;
}

function eatTime(date) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Addis_Ababa", dateStyle: "medium", timeStyle: "short"
  }).format(date);
}

if (process.env.SEND_TEST_PUSH === "true") {
  await sendPush("TEST: NEGUS AI background EUR/USD setup monitor is connected. This is a test, not a trade signal.");
}

if (!ACCESS_PIN) throw new Error("NEGUS_CHAT_PIN GitHub Actions secret is required for the scheduled monitor. DATA QUALITY ERROR — WAIT.");
// Exchange the existing NEGUS PIN for a short-lived signed session. Never send
// the PIN to the Exness data endpoint or print it in workflow logs.
const loginResponse = await fetch("https://negus-ai-assistant.vercel.app/api/auth", {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json" },
  body: JSON.stringify({ action: "login", pin: ACCESS_PIN })
});
const loginPayload = await loginResponse.json().catch(() => ({}));
if (!loginResponse.ok || !loginPayload.session_token) {
  throw new Error(`NEGUS scheduled-monitor sign-in failed: HTTP ${loginResponse.status} ${loginPayload.error || ""}`);
}
SESSION_TOKEN = loginPayload.session_token;
const [quotePayload, calendarEvents] = await Promise.all([
  fetchJson(API + "?type=quote", 15000),
  loadCalendar()
]);
const newsNow = Date.now();
const newsBlockedEvent = calendarEvents.find(e => Math.abs(Date.parse(e.date) - newsNow) <= NEWS_BLOCK_MS) || null;

const state = fs.existsSync(STATE_PATH)
  ? JSON.parse(fs.readFileSync(STATE_PATH, "utf8"))
  : { lastSignalKey: null, lastSignalAt: null };
if (process.env.SEND_TEST_PUSH === "true") console.log("Manual monitor test push sent.");

// Send one push when a high-impact USD/EUR event enters the next-30-minute window,
// and a second release notice during the first five minutes after publication.
// State is persisted so the five-minute backup schedule cannot spam duplicates.
const notifiedNews = new Set(Array.isArray(state.notifiedNewsKeys) ? state.notifiedNewsKeys : []);
for (const event of calendarEvents) {
  const eventAt = Date.parse(event.date);
  const now = Date.now();
  const phase = eventAt > now && eventAt - now <= NEWS_BLOCK_MS
    ? "UPCOMING"
    : eventAt <= now && now - eventAt <= 5 * 60 * 1000 ? "RELEASED" : null;
  if (!phase) continue;
  const key = [String(event.country).toUpperCase(), event.title, new Date(eventAt).toISOString(), phase].join("|");
  if (notifiedNews.has(key)) continue;
  await sendPush(`HIGH-IMPACT ${phase} NEWS · ${String(event.country).toUpperCase()} · ${event.title} · ${eatTime(new Date(eventAt))} Ethiopia time. Avoid new entries during the news-risk window; verify actual data and price reaction in NEGUS AI.`);
  notifiedNews.add(key);
}
state.notifiedNewsKeys = [...notifiedNews].slice(-100);
fs.mkdirSync(".github/state", { recursive: true });
fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n");
if (newsBlockedEvent) {
  console.log(`Entry alerts blocked by high-impact news: ${newsBlockedEvent.country} ${newsBlockedEvent.title} at ${newsBlockedEvent.date}`);
}
if (!quotePayload || quotePayload.source !== "Exness" || !quotePayload.quote || typeof quotePayload.quote !== "object") throw new Error("Exness quote unavailable or source not verified. DATA QUALITY ERROR — WAIT.");
const quote = quotePayload.quote;
const bid = Number(quote.bid), ask = Number(quote.ask);
const mid = Number(quote.mid);
const price = Number.isFinite(mid) && mid > 0 ? mid : (bid > 0 && ask > 0 ? (bid + ask) / 2 : NaN);
const spread = bid > 0 && ask >= bid ? (ask - bid) * 10000 : Number(quote.spread) * 10000;
const age = Number(quote.quoteAgeSeconds);
if (!Number.isFinite(price)) { console.log("DATA QUALITY ERROR — WAIT: live EUR/USD quote unavailable."); process.exit(0); }
if (String(quote.marketState || "").toLowerCase() !== "live") { console.log("DATA QUALITY ERROR — WAIT: Exness market state is not confirmed live."); process.exit(0); }
if (quote.stale !== false || !Number.isFinite(age) || age > MAX_QUOTE_AGE_SECONDS) { console.log("DATA QUALITY ERROR — WAIT: quote is stale or freshness is unverified."); process.exit(0); }
if (!Number.isFinite(spread) || spread < 0 || spread > MAX_SPREAD_PIPS) { console.log(`DATA QUALITY ERROR — WAIT: spread is unavailable or too high (${spread}).`); process.exit(0); }

const frames = {};
// Exness may rate-limit bursts of signed authentication requests. Fetch each timeframe
// sequentially with a pause; never retry immediately after an AUTH_RATE_LIMIT response.
for (let i = 0; i < TIMEFRAMES.length; i++) {
  const [name, interval, timeframeSeconds] = TIMEFRAMES[i];
  if (i > 0) await new Promise(resolve => setTimeout(resolve, 2000));
  const data = await fetchJson(API + "?type=candles&timeframe=" + encodeURIComponent(name) + "&count=250", 35000);
  if (!data || data.source !== "Exness" || !Array.isArray(data.candles)) throw new Error("Exness " + name + " candles unavailable or source not verified. DATA QUALITY ERROR — WAIT.");
  frames[name] = inspectFrame(data, timeframeSeconds);
}

const [d1, h4, h1, m15, m5] = ["D1", "H4", "H1", "M15", "M5"].map(tf => frames[tf]);
const allBull = d1.trend === "BULLISH" && h4.trend === "BULLISH" && h1.trend === "BULLISH";
const allBear = d1.trend === "BEARISH" && h4.trend === "BEARISH" && h1.trend === "BEARISH";
const m15Bull = m15.trend === "BULLISH" && m15.rsi >= 50 && m15.rsi < 75;
const m15Bear = m15.trend === "BEARISH" && m15.rsi <= 50 && m15.rsi > 25;
const m5Bull = m5.trend === "BULLISH" && m5.last.close > m5.prev.close && m5.rsi >= 50 && m5.rsi < 80;
const m5Bear = m5.trend === "BEARISH" && m5.last.close < m5.prev.close && m5.rsi <= 50 && m5.rsi > 20;
const structure = analyzeStructure(m15);
const entry = analyzeEntry(m5, price);
let direction = null;
// High-impact USD/EUR news blocks new entry alerts for 30 minutes either side.
if (!newsBlockedEvent) {
  if (allBull && m15Bull && m5Bull && structure.bullish && entry.bullish) direction = "BUY";
  if (allBear && m15Bear && m5Bear && structure.bearish && entry.bearish) direction = "SELL";
}



if (!direction) {
  console.log("No qualified setup. No setup notification sent.", {
    trends: { D1: d1.trend, H4: h4.trend, H1: h1.trend, M15: m15.trend, M5: m5.trend },
    rsi: { M15: m15.rsi, M5: m5.rsi }, structure: structure.tags, entry: entry.tags
  });
} else {
  const m5ClosedTime = m5.last.time;
  const signalKey = [direction, m5ClosedTime, structure.tags.join(","), entry.tags.join(",")].join("|");
  const lastAlertMs = Date.parse(state.lastSignalAt || "");
  const sameDirectionCooldown = state.lastSignalDirection === direction &&
    Number.isFinite(lastAlertMs) && Date.now() - lastAlertMs < 30 * 60 * 1000;
  if (state.lastSignalKey === signalKey || sameDirectionCooldown) {
    console.log("Qualified setup alert suppressed: duplicate candle or same-direction 30-minute cooldown.");
  } else {
    const directionLabel = direction === "BUY" ? "BUY candidate" : "SELL candidate";
    const message = `${directionLabel} · EUR/USD near ${price.toFixed(5)} · Spread ${spread.toFixed(2)} pips · D1/H4/H1 + M15/M5 rules aligned. M15: ${structure.tags.join(", ")}. M5: ${entry.tags.join(", ")}. Check NEGUS AI for the latest chart, daily loss limit and Exness price before deciding. NOT an order or guarantee.`;
    await sendPush(message);
    state.lastSignalKey = signalKey;
    state.lastSignalAt = new Date().toISOString();
    state.lastSignalDirection = direction;
    state.lastSignalPrice = price;
    state.lastM5ClosedCandle = new Date(m5ClosedTime * 1000).toISOString();
    fs.mkdirSync(".github/state", { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n");
    console.log("Qualified setup alert sent:", signalKey);
  }
}

console.log("Background monitor completed. Verified market-data source: Exness only; no order was placed.");
