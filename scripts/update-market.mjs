// Weekday-evening price update for Portfolio companion.
// Reads market.json, fetches daily closes for every share code it knows (plus tickers.txt),
// and the USD/ZAR rate, then writes market.json back. No packages needed (Node 20+).
import { readFile, writeFile } from 'node:fs/promises';

const FILE = new URL('../market.json', import.meta.url);
const TICKERS = new URL('../tickers.txt', import.meta.url);
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36';
const today = new Date().toISOString().slice(0, 10);

const market = JSON.parse(await readFile(FILE, 'utf8'));
const inst = (market.instruments && market.instruments.map) || {};
const bench = (market.bench && market.bench.list) || [];

// which share codes to fetch: ticker -> { name, yahoo symbol, currency the app wants it in }
const codes = new Map();
const EX = { JSE: ['.JO', 'ZAR'], US: ['', 'USD'], L: ['.L', 'GBP'], LSE: ['.L', 'GBP'] };
for (const [name, v] of Object.entries(inst)) if (v.ticker && !v.unitTrust) codes.set(v.ticker.toUpperCase(), { name, yahoo: v.yahoo || v.ticker.toUpperCase() + '.JO', ccy: v.ccy || 'ZAR' });
for (const b of bench) codes.set(b.ticker.toUpperCase(), { name: b.label, yahoo: b.yahoo || b.ticker.toUpperCase() + '.JO', ccy: b.ccy || 'ZAR' });
try {
  // tickers.txt lines: "STXNDQ" (JSE), "SCHG US" (US, dollars) or "CUKX L" (London, pounds)
  for (const line of (await readFile(TICKERS, 'utf8')).split('\n')) {
    const [t, ex = 'JSE'] = line.replace(/#.*/, '').trim().toUpperCase().split(/\s+/);
    if (!t || codes.has(t)) continue;
    const [suffix, ccy] = EX[ex] || EX.JSE;
    codes.set(t, { name: t, yahoo: t + suffix, ccy });
  }
} catch { /* no tickers.txt is fine */ }

async function chart(symbol, range) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includeAdjustedClose=false`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (r.ok) { const j = await r.json(); const res = j.chart && j.chart.result && j.chart.result[0]; if (res) return res; }
      else console.log(`  ${symbol}: HTTP ${r.status} (try ${attempt})`);
    } catch (e) { console.log(`  ${symbol}: ${e.message} (try ${attempt})`); }
    await new Promise(ok => setTimeout(ok, 2000 * attempt));
  }
  return null;
}
const sast = ts => new Date((ts + 2 * 3600) * 1000).toISOString().slice(0, 10); // trading day in SA time

// JSE prices come in cents (ZAc) and London ones often in pence (GBp): turn them into rand / pounds,
// then into the currency the account holds them in, using that day's exchange rate if they differ.
const fxCache = {};
async function fxSeries(from, to) {
  const key = from + to;
  if (!(key in fxCache)) { const r = await chart(`${from}${to}=X`, '2y'); fxCache[key] = r ? rawSeries(r) : null; }
  return fxCache[key];
}
function rawSeries(res) {
  const t = res.timestamp || [], c = (res.indicators && res.indicators.quote && res.indicators.quote[0] && res.indicators.quote[0].close) || [];
  const out = {};
  for (let i = 0; i < t.length; i++) if (c[i] != null && c[i] > 0) out[sast(t[i])] = c[i];
  return out;
}
const rateOn = (s, d) => { let best = null; for (const k of Object.keys(s).sort()) { if (k <= d) best = s[k]; else break; } return best || s[Object.keys(s).sort()[0]]; };
async function toSeries(res, want) {
  let cur = (res.meta && res.meta.currency) || 'ZAc', div = 1;
  if (cur === 'ZAc' || cur === 'ZAC') { cur = 'ZAR'; div = 100; }
  if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; div = 100; }
  const raw = rawSeries(res), out = {};
  let conv = null;
  if (want && cur !== want) { conv = await fxSeries(cur, want); if (!conv) { console.log(`  no ${cur}${want} rate: skipped`); return null; } }
  for (const [d, v] of Object.entries(raw)) out[d] = Math.round(v / div * (conv ? rateOn(conv, d) : 1) * 10000) / 10000;
  return out;
}
// drop single-day spikes (bad ticks): a close more than 25% away from both neighbours
function clean(series) {
  const k = Object.keys(series).sort(), out = {};
  for (let i = 0; i < k.length; i++) {
    const v = series[k[i]], a = series[k[i - 1]], b = series[k[i + 1]];
    const off = x => x && Math.abs(v / x - 1) > 0.25;
    if (a && b && off(a) && off(b)) { console.log(`  dropped spike ${k[i]} ${v}`); continue; }
    out[k[i]] = v;
  }
  return out;
}

const report = [];
for (const [ticker, { name, yahoo, ccy }] of codes) {
  const key = 'px_' + ticker, old = market[key];
  const range = old && old.series && Object.keys(old.series).length > 200 ? '3mo' : '2y';
  const res = await chart(yahoo, range);
  if (!res) { report.push(`${ticker}: skipped (no data)`); continue; }
  const fresh = await toSeries(res, ccy);
  if (!fresh) { report.push(`${ticker}: skipped (currency)`); continue; }
  const merged = clean({ ...(old && old.series || {}), ...fresh });
  const n = Object.keys(fresh).length;
  market[key] = { ticker, name: (old && old.name) || name, unit: ccy, series: merged, updated: today, src: `Yahoo Finance daily closes (${yahoo})` };
  const last = Object.keys(merged).sort().pop();
  report.push(`${ticker}: ${n} days fetched, latest ${last} ${ccy} ${merged[last]}`);
  await new Promise(ok => setTimeout(ok, 800));
}

// exchange rates to rand for USD, GBP and EUR accounts
market.fx = market.fx || {};
for (const [k, sym] of [['USDZAR', 'ZAR=X'], ['GBPZAR', 'GBPZAR=X'], ['EURZAR', 'EURZAR=X']]) {
  const r = await chart(sym, '5d');
  if (r && r.meta && r.meta.regularMarketPrice) { market.fx[k] = Math.round(r.meta.regularMarketPrice * 10000) / 10000; report.push(`${k} ${market.fx[k]}`); }
  else report.push(`${k}: skipped`);
}
market.fx.at = today;

market.updated = today;
await writeFile(FILE, JSON.stringify(market));
console.log(report.join('\n'));
