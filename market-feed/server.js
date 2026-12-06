// NSE market data for Advisly, read through the open-source stock-nse-india package.
//
// NSE has no public market-data API. This package reads the data the nseindia.com website itself uses, so it is
// unofficial: NSE can change or block it at any time, and it must not be used to redistribute exchange data
// commercially. The backend treats every answer as best effort and keeps the last good price when a call fails.
//
// Internal service only (no port is published to the host). Endpoints:
//   GET /health
//   GET /status                      NSE capital market open or closed
//   GET /quotes?symbols=INFY,LT      latest traded price, previous close and time for each symbol
//   GET /history?symbol=INFY&days=365  daily closes, oldest first
//   GET /close?symbol=INFY&date=2012-07-12  the close on that day or the last trading day before (not split-adjusted)
//   GET /lookup?symbol=INFY          company name and ISIN
//   GET /universe                    every listed stock and ETF (NSE's published lists), refreshed daily
//   GET /snapshot                    live prices for the most traded stocks in one call, refreshed every 30 s
//   GET /news?symbol=INFY            corporate actions and board meeting notices (real exchange filings)
import http from "node:http";
import { NseIndia } from "stock-nse-india";

const PORT = Number(process.env.PORT || 3010);
const nse = new NseIndia();
const SYMBOL = /^[A-Z0-9&\-]{1,20}$/;
const prevClose = new Map(); // symbol -> { day, value, name }

const IST_OFFSET_MS = 330 * 60 * 1000;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

async function details(symbol) {
  const cached = prevClose.get(symbol);
  if (cached && cached.day === today()) return cached;
  const d = await nse.getEquityDetails(symbol);
  const row = { day: today(), value: d.priceInfo?.previousClose ?? null, name: d.info?.companyName ?? symbol, isin: d.info?.isin ?? "" };
  prevClose.set(symbol, row);
  return row;
}

async function quote(symbol) {
  // The intraday series is current to the minute; the "lastPrice" in equity details can lag (a known issue upstream).
  const intraday = await nse.getEquityIntradayData(symbol);
  const points = intraday.grapthData || intraday.graphData || [];
  const last = points.at(-1);
  if (!last) throw new Error("no trades yet");
  // NSE refuses the details call for many symbols (ETFs, smaller companies). The last close before today does instead.
  let prev = null;
  let name = universeNames.get(symbol) || symbol;
  try {
    const info = await details(symbol);
    prev = info.value;
    name = info.name || name;
  } catch {
    const closes = await history(symbol, 10);
    prev = closes.filter((c) => c.date < today()).at(-1)?.close ?? null;
  }
  // NSE's chart points carry India's wall-clock time written as if it were UTC (a 3:29 pm IST trade arrives as 15:29Z),
  // so the offset is taken back off to give the real instant.
  return { symbol, name, price: Number(last[1]), prev_close: prev, at: new Date(last[0] - IST_OFFSET_MS).toISOString() };
}

// --- Every listed stock and ETF, from NSE's own published lists (refreshed daily) --------------------------
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36" };
const LISTS = {
  stocks: "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
  etfs: "https://nsearchives.nseindia.com/content/equities/eq_etfseclist.csv",
};
let universe = { day: "", stocks: [], etfs: [] };
const universeNames = new Map();

function csv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cell = "", quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) { cells.push(cell.trim()); cell = ""; }
      else cell += ch;
    }
    cells.push(cell.trim());
    rows.push(cells);
  }
  return rows;
}

async function loadUniverse() {
  if (universe.day === today() && universe.stocks.length) return universe;
  const [s, e] = await Promise.all(Object.values(LISTS).map((u) => fetch(u, { headers: UA }).then((r) => {
    if (!r.ok) throw new Error(`NSE list ${r.status}`);
    return r.text();
  })));
  const stocks = csv(s).slice(1).filter((r) => r.length >= 7 && ["EQ", "BE", "BZ", "SM", "ST"].includes(r[2]))
    .map((r) => ({ symbol: r[0], name: r[1], series: r[2], isin: r[6] }));
  const etfs = csv(e).slice(1).filter((r) => r.length >= 8)
    .map((r) => ({ symbol: r[0], name: !r[1] ? r[0] : /\bETF\b/i.test(r[1]) ? r[1] : `${r[1]} ETF`, isin: r[5], underlying: (r[7] || "").toUpperCase() }));
  universe = { day: today(), stocks, etfs };
  for (const x of [...stocks, ...etfs]) universeNames.set(x.symbol, x.name);
  return universe;
}

// Live prices for the most traded stocks in one call (NSE's F&O list). Other symbols are quoted one at a time.
let snapshot = { at: 0, prices: {} };
async function loadSnapshot() {
  if (Date.now() - snapshot.at < 30000) return snapshot;
  const d = await nse.getEquityStockIndices("SECURITIES IN F&O");
  const prices = {};
  for (const r of d.data || []) {
    if (!r.symbol || r.series && r.series !== "EQ") continue;
    prices[r.symbol] = { price: Number(r.lastPrice), prev_close: Number(r.previousClose), change_pct: Number(r.pChange) };
  }
  snapshot = { at: Date.now(), prices };
  return snapshot;
}

async function history(symbol, days) {
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  const chunks = await nse.getEquityHistoricalData(symbol, { start, end });
  const rows = chunks.flatMap((c) => c.data || []).filter((r) => r.chSeries === "EQ" || !r.chSeries);
  const byDay = new Map();
  for (const r of rows) {
    const day = new Date(`${r.mtimestamp} UTC`).toISOString().slice(0, 10);
    byDay.set(day, Number(r.chClosingPrice));
  }
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close }));
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const routes = {
  "/health": async () => ({ ok: true }),
  "/status": async () => {
    const s = await nse.getMarketStatus();
    const cm = (s.marketState || []).find((m) => m.market === "Capital Market") || {};
    return { open: cm.marketStatus === "Open", status: cm.marketStatus || "Unknown", message: cm.marketStatusMessage || "", trade_date: cm.tradeDate || "" };
  },
  "/quotes": async (q) => {
    const symbols = (q.get("symbols") || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 40);
    const bad = symbols.find((s) => !SYMBOL.test(s));
    if (bad) throw Object.assign(new Error(`Not a valid NSE symbol: ${bad}`), { status: 400 });
    const out = { quotes: [], errors: {} };
    for (const s of symbols) { // one at a time: NSE blocks bursts
      try { out.quotes.push(await quote(s)); } catch (e) { out.errors[s] = e.message; }
    }
    return out;
  },
  "/history": async (q) => {
    const symbol = (q.get("symbol") || "").toUpperCase();
    if (!SYMBOL.test(symbol)) throw Object.assign(new Error("Not a valid NSE symbol"), { status: 400 });
    const days = Math.min(Math.max(Number(q.get("days") || 365), 5), 730);
    return { symbol, closes: await history(symbol, days) };
  },
  "/close": async (q) => {
    // The closing price on a past day (or the last trading day before it). Prices are as traded then:
    // NOT adjusted for later bonuses or splits.
    const symbol = (q.get("symbol") || "").toUpperCase();
    const day = q.get("date") || "";
    if (!SYMBOL.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Object.assign(new Error("Give a symbol and a date"), { status: 400 });
    const end = new Date(`${day}T23:59:59Z`);
    const start = new Date(end.getTime() - 12 * 86400000);
    const chunks = await nse.getEquityHistoricalData(symbol, { start, end });
    const rows = chunks.flatMap((c) => c.data || []).filter((r) => r.chSeries === "EQ" || !r.chSeries)
      .map((r) => ({ date: new Date(`${r.mtimestamp} UTC`).toISOString().slice(0, 10), close: Number(r.chClosingPrice) }))
      .filter((r) => r.date <= day).sort((a, b) => a.date.localeCompare(b.date));
    const last = rows.at(-1);
    if (!last) throw Object.assign(new Error(`NSE has no price for ${symbol} on or just before ${day}`), { status: 404 });
    return { symbol, date: last.date, close: last.close };
  },
  "/news": async (q) => {
    // Real exchange filings: corporate actions (dividends, splits, buy-backs) and board meeting notices.
    const symbol = (q.get("symbol") || "").toUpperCase();
    if (!SYMBOL.test(symbol)) throw Object.assign(new Error("Not a valid NSE symbol"), { status: 400 });
    const info = await nse.getEquityCorporateInfo(symbol);
    const items = [
      ...((info.corporate_actions || {}).data || []).map((a) => ({ source: "NSE corporate action", headline: a.purpose, date: a.exdate })),
      ...((info.borad_meeting || {}).data || []).map((b) => ({ source: "NSE board meeting", headline: b.purpose, date: b.meetingdate })),
    ].filter((x) => x.headline);
    return { symbol, items: items.slice(0, 8) };
  },
  "/universe": async () => {
    const u = await loadUniverse();
    return { day: u.day, stocks: u.stocks, etfs: u.etfs };
  },
  "/snapshot": async () => {
    const s = await loadSnapshot();
    return { at: new Date(s.at).toISOString(), prices: s.prices };
  },
  "/lookup": async (q) => {
    const symbol = (q.get("symbol") || "").toUpperCase();
    if (!SYMBOL.test(symbol)) throw Object.assign(new Error("Not a valid NSE symbol"), { status: 400 });
    const info = await details(symbol);
    return { symbol, name: info.name, isin: info.isin, prev_close: info.value };
  },
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://feed");
  const handler = req.method === "GET" && routes[url.pathname];
  if (!handler) return send(res, 404, { error: "Not found" });
  try {
    send(res, 200, await handler(url.searchParams));
  } catch (e) {
    send(res, e.status || 502, { error: e.message || "NSE did not answer" });
  }
}).listen(PORT, () => console.log(`market-feed listening on ${PORT}`));
