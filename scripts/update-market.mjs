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

// which share codes to fetch
const codes = new Map(); // ticker -> name
for (const [name, v] of Object.entries(inst)) if (v.ticker && !v.unitTrust) codes.set(v.ticker.toUpperCase(), name);
for (const b of bench) codes.set(b.ticker.toUpperCase(), b.label);
try {
  for (const line of (await readFile(TICKERS, 'utf8')).split('\n')) {
    const t = line.replace(/#.*/, '').trim().toUpperCase();
    if (t && !codes.has(t)) codes.set(t, t);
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

// prices are quoted in cents (ZAc) on the JSE: convert to rand
function toSeries(res) {
  const cur = (res.meta && res.meta.currency) || 'ZAc';
  const div = cur === 'ZAc' || cur === 'ZAC' ? 100 : 1;
  const t = res.timestamp || [], c = (res.indicators && res.indicators.quote && res.indicators.quote[0] && res.indicators.quote[0].close) || [];
  const out = {};
  for (let i = 0; i < t.length; i++) if (c[i] != null && c[i] > 0) out[sast(t[i])] = Math.round(c[i] / div * 10000) / 10000;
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
for (const [ticker, name] of codes) {
  const key = 'px_' + ticker, old = market[key];
  const range = old && old.series && Object.keys(old.series).length > 200 ? '3mo' : '2y';
  const res = await chart(ticker + '.JO', range);
  if (!res) { report.push(`${ticker}: skipped (no data)`); continue; }
  const fresh = toSeries(res);
  const merged = clean({ ...(old && old.series || {}), ...fresh });
  const n = Object.keys(fresh).length;
  market[key] = { ticker, name: (old && old.name) || name, unit: 'ZAR', series: merged, updated: today, src: 'Yahoo Finance daily closes' };
  const last = Object.keys(merged).sort().pop();
  report.push(`${ticker}: ${n} days fetched, latest ${last} R${merged[last]}`);
  await new Promise(ok => setTimeout(ok, 800));
}

// dollar rate
const fx = await chart('ZAR=X', '5d');
if (fx && fx.meta && fx.meta.regularMarketPrice) { market.fx = { USDZAR: Math.round(fx.meta.regularMarketPrice * 10000) / 10000, at: today }; report.push(`USD/ZAR ${market.fx.USDZAR}`); }
else report.push('USD/ZAR: skipped');

market.updated = today;
await writeFile(FILE, JSON.stringify(market));
console.log(report.join('\n'));
