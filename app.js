{
/* ======================= helpers ======================= */
const $ = s => document.querySelector(s);
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let CUR = 'R';
const SYM = { ZAR: 'R', USD: '$', GBP: '£', EUR: '€', AUD: 'A$' };
const symOf = acct => SYM[(S.accounts[acct] || {}).ccy] || 'R';
const setCur = acct => (CUR = symOf(acct), '');
const R = (v, dp = 2, s = CUR) => (v < 0 ? '-' : '') + s + Math.abs(+v || 0).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const R0 = v => R(v, Math.abs(v) >= 100 ? 0 : 2);
const Rp = v => v == null ? '–' : R(v, v < 10 ? 4 : 2); // unit prices
const pct = (v, dp = 1) => v == null || !isFinite(v) ? '–' : (v * 100).toFixed(dp) + '%';
const sgn = v => (v > 0 ? '+' : '');
const fmtDate = ts => { if (!ts) return ''; const d = new Date(ts.slice(0, 10) + 'T12:00:00'); return d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }); };
const short = s => String(s).replace(/ Exchange Traded Fund/i, ' ETF');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayStr = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
const slug = s => String(s).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 120);
const fx = id => { const a = S.accounts[id] || {}; if (a.ccy && a.ccy !== 'ZAR') { const live = S.fx && S.fx[a.ccy + 'ZAR']; return +a.fx > 1 ? +a.fx : live || 1; } return 1; };;

const S = { accounts: {}, months: {}, imports: {}, prices: {}, cpi: {}, cpiMeta: null, px: {}, pxMeta: {}, inst: {}, bench: [], ee: [], fx: null, plans: {}, alerts: {}, notes: {}, settings: {}, db: null, ready: false, A: null };
let preview = null;

/* ======================= storage ======================= */
async function loadAll() {
  const timer = setTimeout(() => { if (!S.ready) $('#status').textContent = 'Still loading…'; }, 10000);
  try {
    const db = await claude.use('db');
    S.db = db;
    if (!db) $('#status').textContent = 'Storage unavailable: changes won\'t be kept';
    else {
      const get = async name => { const snap = await db.collection(name).get(); return snap.docs.map(d => ({ id: d.id, ...d.data() })); };
      const [acc, mon, imp, pr, mk, pl, al, no, se] = await Promise.all(['accounts', 'months', 'imports', 'prices', 'market', 'plans', 'alerts', 'notes', 'settings'].map(n => get(n).catch(() => [])));
      for (const a of acc) S.accounts[a.id] = a;
      for (const m of mon) S.months[m.id] = m;
      for (const i of imp) S.imports[i.id] = i;
      for (const p of pr) S.prices[p.acct + '|' + p.inst] = p;
      for (const p of pl) S.plans[p.id] = p;
      for (const a of al) S.alerts[a.id] = a;
      for (const n of no) S.notes[n.id] = n;
      S.settings = se.find(x => x.id === 'main') || {};
      for (const d of mk) {
        if (d.id === 'cpi') { S.cpi = d.series || {}; S.cpiMeta = d; }
        else if (d.id === 'instruments') S.inst = d.map || {};
        else if (d.id === 'bench') S.bench = d.list || [];
        else if (d.id === 'ee') S.ee = d.items || [];
        else if (d.id === 'fx') S.fx = d;
        else if (d.id.startsWith('px_')) { S.px[d.ticker] = EQ.seriesArr(d.series); S.pxMeta[d.ticker] = d; }
      }
      $('#status').textContent = window.PC_LOCAL ? 'Saved on this phone' : 'Saved privately';
    }
  } catch (e) { $('#status').textContent = 'Couldn\'t load saved data'; console.error(e); }
  clearTimeout(timer);
  S.ready = true;
  refresh();
  if (!initialView) show(allTx().length ? 'overview' : 'import');
  initExtras();
}
async function put(path, data) { if (S.db) await S.db.doc(path).set(JSON.parse(JSON.stringify(data))); }
async function del(path) { if (S.db) await S.db.doc(path).delete(); }
const saveSettings = () => put('settings/main', S.settings);
const allTx = () => Object.values(S.months).flatMap(m => m.txns.map(t => ({ ...t, acct: m.acct })));
// starting positions become a buy plus matching money-in on their date
function txForAnalysis() {
  const tx = allTx();
  for (const a of Object.values(S.accounts)) for (const o of a.open || []) {
    const ts = o.ts + 'T00:00:00';
    tx.push({ acct: a.id, ts, d: 'Starting position', a: +o.cost, src: 'open' });
    tx.push({ acct: a.id, ts, d: `Bought ${o.inst} ${o.qty} @ ${(o.cost / o.qty * 100).toFixed(2)}`, a: -o.cost, src: 'open' });
  }
  return tx;
}
// instrument → price data
const tickerOf = inst => (S.inst[inst] && S.inst[inst].ticker) || null;
const seriesOf = inst => { const t = tickerOf(inst); return (t && S.px[t]) || []; };
const terOf = inst => S.inst[inst] && S.inst[inst].ter != null ? +S.inst[inst].ter : null;
const mkt = inst => { const a = seriesOf(inst); return a.length ? { p: a[a.length - 1][1], at: a[a.length - 1][0] } : null; };
const costRate = () => { const A = S.A; if (!A) return 0.0032; const tr = A.rows.filter(r => r.c.t === 'buy' || r.c.t === 'sell'); const c = tr.reduce((s, t) => s - (t.costs || []).reduce((a, x) => a + x.a, 0), 0), v = tr.reduce((s, t) => s + Math.abs(t.a), 0); return v > 0 ? c / v : 0.0032; };

/* ======================= views ======================= */
const VIEWS = ['overview', 'holdings', 'charts', 'plans', 'scorecard', 'fees', 'tax', 'import', 'history', 'health', 'settings'];
function show(v) {
  if (!VIEWS.includes(v)) v = 'overview';
  for (const x of VIEWS) $('#v-' + x).classList.toggle('on', x === v);
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('on', a.getAttribute('href') === '#' + v);
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  requestAnimationFrame(() => { if (v === 'overview') drawChart(); if (v === 'charts') drawPrice(); });
  window.scrollTo(0, 0);
}
addEventListener('hashchange', () => show(location.hash.slice(1)));
const accName = id => (S.accounts[id] && S.accounts[id].name) || id;

function refresh() {
  const accts = Object.fromEntries(Object.entries(S.accounts).map(([k, a]) => [k, { ...a, fx: fx(k) }]));
  S.A = EQ.analyse(txForAnalysis(), accts, S.prices, S.cpi, new Date(), { mkt });
  // accounts in USD get rand rates
  S.A.fxOf = fx;
  syncAlerts();
  for (const f of [renderAcctSelects, renderOverview, renderHoldings, renderChartsSel, renderPlans, renderScorecard, renderFees, renderTax, renderHistory, renderHealth, renderSettings]) { CUR = 'R'; try { f(); } catch (e) { console.error(f.name, e); } }
  CUR = 'R';
  if ($('#v-charts').classList.contains('on')) drawPrice();
}

/* ======================= attention items ======================= */
function syncAlerts() { // profit-alert levels reset when the gain falls back below a level
  for (const h of S.A.holdings) {
    const id = 'a_' + slug(h.acct + '_' + h.inst), L = EQ.alertLevel(h.gainPct), st = S.alerts[id];
    if (st && st.ack > L) { st.ack = L; put('alerts/' + id, st); }
  }
}
function attention() {
  const A = S.A, out = [];
  for (const h of A.holdings) {
    const id = 'a_' + slug(h.acct + '_' + h.inst), L = EQ.alertLevel(h.gainPct), ack = (S.alerts[id] || {}).ack || 0;
    if (L >= 10 && L > ack) out.push({ k: 'profit', h, id, L, text: `${short(h.inst)} is up ${pct(h.gainPct)}: passed +${L}%.`, btns: [['Trim', 'trim'], ['Dismiss', 'dismiss']] });
  }
  for (const p of Object.values(S.plans)) {
    const st = EQ.planState(p, seriesOf(p.inst), todayStr());
    if (st.status === 'reached') out.push({ k: 'plan', p, text: `Buy 2 target reached for ${short(p.inst)}: closed at ${Rp(st.reached.close)} on ${fmtDate(st.reached.day)} (target ${Rp(st.reached.target)}).`, btns: [['Open plans', 'plans']] });
    if (st.status === 'review') out.push({ k: 'plan', p, text: `Review needed: ${short(p.inst)} plan has run 6 weeks without reaching its target.`, btns: [['Open plans', 'plans']] });
    const b2 = planBuy2Found(p); if (b2 && !(p.buy2 && p.buy2.done)) out.push({ k: 'plan', p, text: `A buy of ${short(p.inst)} on ${fmtDate(b2.ts)} looks like Buy 2 of your plan.`, btns: [['Open plans', 'plans']] });
  }
  const th = +S.settings.idle || 200, days = +S.settings.idleDays || 14;
  for (const c of EQ.idleCash(A.rows, A.opening, th)) if (c.since && EQ.daysBetween(c.since, todayStr()) > days) out.push({ k: 'cash', text: `${R0(c.cash)} cash has sat in ${accName(c.acct)} for ${EQ.daysBetween(c.since, todayStr())} days.`, btns: [['Plans', 'plans']] });
  const m = new Date().getMonth() + 1;
  if (m === 1 || m === 2) out.push({ k: 'tax', text: 'The tax year ends on 28 February. Check your tax-year-end list.', btns: [['Tax', 'tax']] });
  if (A.rows.length && (!S.settings.lastBackup || EQ.daysBetween(S.settings.lastBackup, todayStr()) > 30)) out.push({ k: 'backup', text: S.settings.lastBackup ? `Last backup was ${fmtDate(S.settings.lastBackup)}. Download a fresh one.` : 'Your data lives only on this phone. Download a backup.', btns: [['Settings', 'settings']] });
  { const ks = Object.keys(S.cpi).sort(), last = ks[ks.length - 1], t = new Date(); const back = t.getDate() >= 25 ? 1 : 2; const e = new Date(t.getFullYear(), t.getMonth() - back, 1); const want = `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}`;
    if (window.PC_LOCAL && last && last < want) out.push({ k: 'cpi', text: `New inflation figure due: add CPI for ${new Date(want + '-15').toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}.`, btns: [['Settings', 'settings']] }); }
  const hc = healthIssues().filter(x => x.level === 'fix').length;
  if (hc) out.push({ k: 'health', text: `${hc} data issue${hc > 1 ? 's' : ''} affect your numbers.`, btns: [['Data health', 'health']] });
  return out;
}

/* ======================= overview ======================= */
function renderOverview() {
  const A = S.A, T = A.total, has = A.rows.length > 0;
  $('#ov-empty').hidden = has; $('#ov-main').hidden = !has;
  if (!has) return;
  $('#ov-period').textContent = `Since ${fmtDate(T.start)} · ${A.rows.filter(r => r.src !== 'open').length} transactions`;
  $('#ov-title').textContent = `You're ${R0(Math.abs(T.gain))} ${T.gain >= 0 ? 'ahead of' : 'behind'} the ${R0(T.net)} you put in`;
  const realTxt = T.realIrr != null ? `, or ${pct(T.realIrr)} after inflation` : '';
  $('#ov-sub').textContent = T.irr != null ? `That's a return of ${pct(T.irr)} a year${realTxt}, counting when each rand went in.` : 'Add more history to work out a yearly return.';
  $('#ov-value').textContent = R(T.value);
  $('#ov-net').textContent = R0(T.net); $('#ov-gain').textContent = sgn(T.gain) + R0(T.gain);
  $('#ov-cash').textContent = R0(Object.keys(A.summary).reduce((s, id) => s + A.summary[id].cash * fx(id), 0));
  const att = attention();
  $('#att-h').hidden = !att.length;
  $('#att').innerHTML = att.map((a, i) => `<div><span>${esc(a.text)}</span>${a.btns.map(b => `<button class="sm ${b[1] === 'dismiss' ? 'ghost' : ''}" data-att="${i}" data-act="${b[1]}">${esc(b[0])}</button>`).join('')}</div>`).join('');
  $('#att').onclick = async e => {
    const b = e.target.closest('[data-att]'); if (!b) return; const a = att[+b.dataset.att];
    if (b.dataset.act === 'trim') openTrim(a.h, a.id, a.L);
    else if (b.dataset.act === 'dismiss') { S.alerts[a.id] = { id: a.id, ack: a.L }; await put('alerts/' + a.id, S.alerts[a.id]); refresh(); }
    else location.hash = '#' + b.dataset.act;
  };
  let warn = '';
  if (T.incomplete) warn += `<div class="note"><b>Some history is missing,</b> so returns and capital gains are overstated. <a href="#health">See Data health</a>.</div>`;
  if (A.holdings.some(h => h.estimated)) warn += `<div class="note">Some holdings have no current price yet, so their value uses your last trade price. <a href="#holdings">Holdings</a></div>`;
  $('#ov-warn').innerHTML = warn;
  const terYr = A.holdings.reduce((s, h) => s + (terOf(h.inst) || 0) * h.value * fx(h.acct), 0);
  $('#ov-figs').innerHTML = [
    ['Return a year', pct(T.irr), 'by date of each deposit'],
    ['After inflation', pct(T.realIrr), T.cpiLast ? 'real return a year' : 'needs inflation data'],
    ['Fees paid', R(A.feeTotal), `+ about ${R0(terYr)}/yr inside funds`],
    ['Tax withheld', R(A.taxTotal), 'dividend and foreign tax'],
    ['Income received', R(A.incomeTotal), 'dividends, distributions, interest'],
  ].map(f => `<div class="card fig"><span>${esc(f[0])}</span><b>${esc(f[1])}</b><span>${esc(f[2])}</span></div>`).join('');
  // benchmarks
  const rows = [['You', T.value, T.irr, 'var(--y)']];
  let note = [];
  for (const b of S.bench) {
    const r = EQ.benchmark(A.flows, S.px[b.ticker] || [], A.todayTs);
    if (r) { rows.push([b.label, r.value, r.irr, 'var(--ink)']); if (r.approx) note.push(`${b.label} prices start ${fmtDate(r.from)}, so earlier deposits are placed at that first price.`); if (EQ.daysBetween(r.to, todayStr()) > 10) note.push(`${b.label} prices end ${fmtDate(r.to)}, so its value is as of then.`); }
  }
  const mx = Math.max(...rows.map(r => r[1]), 1);
  if (rows.length > 1) {
    const best = rows.slice(1).sort((a, b) => b[1] - a[1])[0];
    const d = T.value - best[1];
    $('#ov-bench-text').textContent = `If every rand you put in had gone into the same ETF on the same day, you'd have: ${rows.slice(1).map(r => `${r[0]} ${R0(r[1])}`).join(', ')}. You are ${d >= 0 ? 'ahead of' : 'behind'} the best of these by ${R0(Math.abs(d))}.`;
    $('#ov-bench').innerHTML = rows.map(r => `<div><span>${esc(r[0])}</span><div class="bar"><i style="width:${(Math.max(0, r[1]) / mx * 100).toFixed(1)}%;background:${r[3]}"></i></div><b class="n">${R0(r[1])} <span class="mute small">${pct(r[2])}/yr</span></b></div>`).join('');
  } else { $('#ov-bench-text').textContent = 'Benchmark prices haven\'t been loaded yet.'; $('#ov-bench').innerHTML = ''; }
  const ee = S.ee[0];
  if (ee) note.unshift(`The average EasyEquities client earned ${pct(ee.ret)} after fees in the ${ee.label.charAt(0).toLowerCase() + ee.label.slice(1)} (${ee.src || 'Purple Group results'}). Your return a year: ${pct(T.irr)}.`);
  $('#ov-bench-note').textContent = note.join(' ');
  // inflation
  if (T.realNet != null) {
    const beat = T.value - T.realNet;
    $('#ov-infl-text').textContent = `Prices rose ${pct(T.inflationTotal)} since ${fmtDate(T.start)}. To keep the buying power of what you put in, your portfolio needs to be worth ${R0(T.realNet)}. It is worth ${R0(T.value)}, so you are ${beat >= 0 ? 'ahead of' : 'behind'} inflation by ${R0(Math.abs(beat))}.`;
    const m2 = Math.max(T.net, T.realNet, T.value, 1);
    $('#ov-cmp').innerHTML = [['Money in (net)', T.net, 'var(--mute)'], ['Money in, grown by inflation', T.realNet, 'var(--ink)'], ['Value today', T.value, beat >= 0 ? 'var(--up)' : 'var(--down)']].map(r => `<div><span>${esc(r[0])}</span><div class="bar"><i style="width:${(Math.max(r[1], 0) / m2 * 100).toFixed(1)}%;background:${r[2]}"></i></div><b class="n">${R0(r[1])}</b></div>`).join('');
    $('#ov-cpi-src').textContent = `Inflation: Stats SA headline CPI, latest month ${S.cpiMeta && S.cpiMeta.label ? S.cpiMeta.label : T.cpiLast}.`;
  } else { $('#ov-infl-text').textContent = 'Inflation figures haven\'t been loaded yet.'; $('#ov-cmp').innerHTML = ''; }
  const ids = Object.keys(A.summary);
  $('#ov-acc').innerHTML = `<thead><tr><th>Account</th><th class="n">Value</th><th class="n">Money in (net)</th><th class="n">Growth</th><th class="n">Return a year</th><th class="n">After inflation</th></tr></thead><tbody>` +
    ids.map(id => { const s = A.summary[id], c = symOf(id); const f = v => c === 'R' ? R0(v) : R(v, 2, c);
      return `<tr><td>${esc(accName(id))}${s.incomplete ? ' <span class="tag y">history incomplete</span>' : ''}</td><td class="n">${f(s.value)}</td><td class="n">${f(s.net)}</td><td class="n ${s.gain >= 0 ? 'up' : 'down'}">${sgn(s.gain)}${f(s.gain)}</td><td class="n">${pct(s.irr)}</td><td class="n">${pct(s.realIrr)}</td></tr>`; }).join('') + '</tbody>';
}

function drawChart() {
  CUR = 'R';
  const svg = $('#chart'); if (!svg || !S.A || !S.A.rows.length || !$('#v-overview').classList.contains('on')) return;
  const W = svg.clientWidth || 600, H = 300, pl = 8, pr = 130, pt = 16, pb = 28;
  const A = S.A, flows = A.flows.map(f => ({ ts: f.ts, v: -f.v })).sort((a, b) => a.ts < b.ts ? -1 : 1);
  if (!flows.length) { svg.innerHTML = ''; return; }
  const keys = Object.keys(S.cpi).sort(), last = keys[keys.length - 1];
  const cpiAt = m => S.cpi[m] || (m > last ? S.cpi[last] : S.cpi[keys.filter(k => k <= m).pop()]) || null;
  const months = []; let d = new Date(flows[0].ts.slice(0, 7) + '-01T12:00:00'); const end = new Date();
  while (d <= end) { months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12); }
  const nom = [], real = [];
  for (const m of months) { let n = 0, r = 0; for (const f of flows) if (f.ts.slice(0, 7) <= m) { n += f.v; const a = cpiAt(f.ts.slice(0, 7)), b = cpiAt(m); r += f.v * (a && b ? b / a : 1); } nom.push(n); real.push(r); }
  const val = A.total.value, mx = Math.max(...nom, ...real, val) * 1.08, mn = Math.min(0, ...nom);
  const x = i => pl + (months.length < 2 ? 0 : i / (months.length - 1)) * (W - pl - pr), y = v => pt + (1 - (v - mn) / (mx - mn)) * (H - pt - pb);
  const path = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ink = getComputedStyle(document.body).color, mute = getComputedStyle($('.mute')).color;
  let g = '';
  for (const t of [0.25, 0.5, 0.75, 1]) { const v = mn + (mx - mn) * t; g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${mute}" stroke-opacity=".2"/><text x="${W - pr + 6}" y="${y(v) + 4}" font-size="12" fill="${mute}">${esc(R0(v))}</text>`; }
  const step = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor((W - pr) / 70))));
  months.forEach((m, i) => { if (i % step === 0) g += `<text x="${x(i)}" y="${H - 8}" font-size="12" fill="${mute}" text-anchor="${i === 0 ? 'start' : 'middle'}">${new Date(m + '-15').toLocaleDateString('en-ZA', { month: 'short', year: '2-digit' })}</text>`; });
  const li = months.length - 1;
  g += `<path d="${path(nom)}" fill="none" stroke="${mute}" stroke-width="2.5"/>`;
  if (keys.length) g += `<path d="${path(real)}" fill="none" stroke="${ink}" stroke-width="2.5" stroke-dasharray="6 4"/>`;
  g += `<circle cx="${x(li)}" cy="${y(val)}" r="7" fill="#ffd84a" stroke="${ink}" stroke-width="2"/>`;
  const labels = [[y(val), 'Value today', ink], [y(nom[li]), 'Money in', mute]]; if (keys.length) labels.push([y(real[li]), 'Grown by inflation', ink]);
  labels.sort((a, b) => a[0] - b[0]); for (let i = 1; i < labels.length; i++) if (labels[i][0] - labels[i - 1][0] < 16) labels[i][0] = labels[i - 1][0] + 16;
  for (const l of labels) g += `<text x="${x(li) + 12}" y="${l[0] + 4}" font-size="12" font-weight="700" fill="${l[2]}">${esc(l[1])}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
}
const ro1 = new ResizeObserver(() => drawChart()); ro1.observe($('#chart'));

/* ======================= holdings ======================= */
function renderHoldings() {
  const A = S.A, rows = A.holdings;
  const totV = rows.reduce((s, h) => s + h.value * fx(h.acct), 0);
  $('#h-table').innerHTML = rows.length ? `<thead><tr><th>Holding</th><th class="n">Units</th><th class="n">Cost</th><th class="n">Price today</th><th class="n">Value</th><th class="n">Gain</th><th class="n">Income</th><th class="n">Share</th><th></th></tr></thead><tbody>` +
    rows.map((h, i) => {
      const L = EQ.alertLevel(h.gainPct);
      const srcTxt = h.src === 'market' ? `close ${fmtDate(h.priceAt)}` : h.src === 'manual' ? `entered ${fmtDate(h.priceAt)}` : `<span class="tag">est.</span> last trade ${fmtDate(h.priceAt)}`;
      return `${setCur(h.acct)}<tr><td><b>${esc(short(h.inst))}</b><br><span class="mute small">${esc(accName(h.acct))}${tickerOf(h.inst) ? ' · ' + esc(tickerOf(h.inst)) : ''}</span>${h.incomplete ? ' <span class="tag y">history incomplete</span>' : ''}${L >= 10 ? ` <span class="tag g">+${L}%</span>` : ''}</td>
      <td class="n">${h.qty.toFixed(4)}</td><td class="n">${R(h.cost)}<br><span class="mute small">${Rp(h.avg)}/unit</span></td>
      <td class="n"><input class="pin" inputmode="decimal" data-k="${esc(h.acct + '|' + h.inst)}" value="${h.src === 'manual' ? h.price : ''}" placeholder="${h.price ? h.price.toFixed(h.price < 10 ? 4 : 2) : ''}" aria-label="Price today for ${esc(h.inst)}"><br><span class="mute small">${srcTxt}</span></td>
      <td class="n"><b>${R(h.value)}</b></td><td class="n ${h.gain >= 0 ? 'up' : 'down'}">${sgn(h.gain)}${R(h.gain)}<br><span class="small">${h.gainPct != null ? sgn(h.gain) + pct(h.gainPct) : ''}</span></td><td class="n">${R(h.income)}</td><td class="n">${totV ? pct(h.value * fx(h.acct) / totV, 0) : ''}</td>
      <td><div class="acts">${h.gain > 0 ? `<button class="sm y" data-trim="${i}">Trim</button>` : ''}<button class="sm ghost" data-plan="${i}">Plan</button><button class="sm ghost" data-chart="${i}">Chart</button></div></td></tr>`;
    }).join('') + '</tbody>' : '<tbody><tr><td class="mute">No holdings yet.</td></tr></tbody>';
  const closed = A.realised.slice().reverse();
  $('#h-closed').innerHTML = closed.length ? `<thead><tr><th>Date</th><th>Holding</th><th class="n">Units sold</th><th class="n">Proceeds after costs</th><th class="n">Cost</th><th class="n">Gain</th></tr></thead><tbody>` +
    closed.map(g => `${setCur(g.acct)}<tr><td>${esc(fmtDate(g.ts))}</td><td>${esc(short(g.inst))}</td><td class="n">${g.qty.toFixed(4)}</td><td class="n">${R(g.proceeds)}</td><td class="n">${g.known ? R(g.base) : '<span class="tag y">unknown</span>'}</td><td class="n ${g.gain >= 0 ? 'up' : 'down'}">${g.known ? sgn(g.gain) + R(g.gain) : '<span class="mute small">bought before your history starts</span>'}</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="mute">Nothing sold yet.</td></tr></tbody>';
}
$('#h-table').addEventListener('change', async e => {
  const inp = e.target.closest('.pin'); if (!inp) return;
  const k = inp.dataset.k, [acct, ...rest] = k.split('|'), inst = rest.join('|');
  const v = EQ.parseNum(inp.value), id = 'p_' + slug(acct + '_' + inst);
  if (!inp.value.trim() || isNaN(v) || v <= 0) { delete S.prices[k]; await del('prices/' + id); }
  else { S.prices[k] = { acct, inst, p: v, at: todayStr() }; await put('prices/' + id, S.prices[k]); }
  refresh();
});
$('#h-table').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const h = S.A.holdings[+(b.dataset.trim || b.dataset.plan || b.dataset.chart)];
  if (b.dataset.trim != null) openTrim(h);
  else if (b.dataset.plan != null) { location.hash = '#plans'; $('#pl-inst').value = h.inst; $('#pl-acct').value = h.acct; $('#pl-p1').value = h.price ? h.price.toFixed(h.price < 10 ? 4 : 2) : ''; planPreview(); $('#pl-funds').focus(); }
  else { chartInst = h.acct + '|' + h.inst; location.hash = '#charts'; }
});

/* ======================= overlay: trim calculator ======================= */
function openOverlay(html) { $('#ovb').innerHTML = html; $('#ov').classList.add('on'); const f = $('#ovb input, #ovb button'); if (f) f.focus(); }
function closeOverlay() { $('#ov').classList.remove('on'); $('#ovb').innerHTML = ''; }
$('#ov').addEventListener('click', e => { if (e.target.id === 'ov' || e.target.closest('[data-close]')) closeOverlay(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && $('#ov').classList.contains('on')) closeOverlay(); });
function openTrim(h, alertId, level) {
  setCur(h.acct);
  const tfsa = (S.accounts[h.acct] || {}).kind === 'tfsa';
  const pctDef = S.settings.trimPct != null ? S.settings.trimPct : 80;
  openOverlay(`<h2 style="margin:0 0 4px">Trim ${esc(short(h.inst))}</h2><p class="mute small" style="margin:0">${esc(accName(h.acct))} · ${h.qty.toFixed(4)} units · cost ${R(h.cost)}</p>
    <div class="row2" style="margin:16px 0 4px"><label>Trim % of profit<input id="tr-p" inputmode="decimal" value="${pctDef}" style="width:6em"></label><label>Price today (R)<input id="tr-px" inputmode="decimal" value="${h.price ? h.price.toFixed(h.price < 10 ? 4 : 2) : ''}" style="width:8em"></label></div>
    <div id="tr-out"></div>
    <div class="row2" style="margin-top:14px">${alertId ? `<button class="y" id="tr-done">I've trimmed / decided</button>` : ''}<button class="ghost" data-close>Close</button></div>`);
  const calc = () => {
    setCur(h.acct);
    const p = EQ.parseNum($('#tr-p').value) / 100, px = EQ.parseNum($('#tr-px').value);
    const r = EQ.trimCalc({ qty: h.qty, cost: h.cost, price: px, pct: p, costRate: costRate(), tfsa });
    if (r.none) { $('#tr-out').innerHTML = '<p class="mute">No profit to trim at this price.</p>'; return; }
    $('#tr-out').innerHTML = `<div class="kv"><span>Profit now</span><b>${R(r.profit)}</b><span>Amount to sell</span><b>${R(r.sellAmt)}</b><span>Units to sell</span><b style="font-size:20px">${r.units.toFixed(4)}</b><span>Estimated costs (${pct(costRate(), 2)})</span><b>${R(r.costs)}</b><span>Cash you'd receive</span><b>${R(r.cash)}</b><span>Taxable gain realised</span><b>${tfsa ? 'none (TFSA)' : R(r.gain)}</b></div>
      <p class="small" style="margin:4px 0 0"><b>Left after the trim:</b> ${r.after.qty.toFixed(4)} units worth ${R(r.after.value)}, cost ${R(r.after.cost)}, profit ${R(r.after.profit)}.</p>
      ${!tfsa ? `<p class="mute small">Capital gains realised so far this tax year: ${R(gainsThisYear(), 2, 'R')} of the ${R0(EQ.cgtExclusion(EQ.taxYear(todayStr())))} annual exclusion.</p>` : ''}
      ${r.warn ? `<div class="note small">Small trade: costs take ${pct(r.costPct, 2)} of it${r.gross < 50 ? ', and under R50 it may not be worth doing' : ''}.</div>` : ''}`;
  };
  $('#tr-p').addEventListener('input', calc); $('#tr-px').addEventListener('input', calc); calc();
  $('#tr-p').addEventListener('change', () => { S.settings.trimPct = EQ.parseNum($('#tr-p').value); saveSettings(); });
  if (alertId) $('#tr-done').addEventListener('click', async () => { S.alerts[alertId] = { id: alertId, ack: level }; await put('alerts/' + alertId, S.alerts[alertId]); closeOverlay(); refresh(); });
}
const gainsThisYear = () => { const ty = S.A.byTy[EQ.taxYear(todayStr())]; return ty ? ty.gains : 0; };

/* ======================= charts ======================= */
let chartInst = null, chartMarks = [];
function chartItems() {
  const set = new Map();
  for (const h of S.A.holdings) set.set(h.acct + '|' + h.inst, { acct: h.acct, inst: h.inst, open: true });
  for (const r of S.A.rows) if (r.c.t === 'buy' || r.c.t === 'sell') { const k = r.acct + '|' + r.c.inst; if (!set.has(k)) set.set(k, { acct: r.acct, inst: r.c.inst, open: false }); }
  return [...set.entries()];
}
function renderChartsSel() {
  const items = chartItems();
  if (!chartInst || !items.some(i => i[0] === chartInst)) chartInst = items[0] ? items[0][0] : null;
  $('#c-inst').innerHTML = items.map(([k, v]) => `<option value="${esc(k)}" ${k === chartInst ? 'selected' : ''}>${esc(short(v.inst))}${v.open ? '' : ' (sold)'} · ${esc(accName(v.acct))}</option>`).join('');
}
$('#c-inst').addEventListener('change', () => { chartInst = $('#c-inst').value; drawPrice(); });
function drawPrice() {
  const svg = $('#pchart'); if (!svg || !chartInst || !S.A) { if (svg) svg.innerHTML = ''; return; }
  const [acct, ...rest] = chartInst.split('|'), inst = rest.join('|');
  setCur(acct);
  const trades = S.A.rows.filter(r => r.acct === acct && (r.c.t === 'buy' || r.c.t === 'sell') && r.c.inst === inst);
  const arr = seriesOf(inst), h = S.A.holdings.find(x => x.acct === acct && x.inst === inst);
  const tk = tickerOf(inst), meta = tk ? S.pxMeta[tk] : null;
  $('#c-src').textContent = arr.length ? `Daily closes ${fmtDate(arr[0][0])} to ${fmtDate(arr[arr.length - 1][0])}${meta && meta.src ? ' · ' + meta.src : ''}` : 'No price history for this holding yet: only your own trade prices are shown.';
  // points: closes + own trade prices
  const pts = arr.map(x => ({ d: x[0], p: x[1] }));
  const tp = trades.map(t => ({ d: t.ts.slice(0, 10), p: Math.abs(t.a) / t.c.qty, t }));
  const allD = pts.map(p => p.d).concat(tp.map(p => p.d)).sort();
  if (!allD.length) { svg.innerHTML = ''; return; }
  const d0 = allD[0], d1 = allD[allD.length - 1] < todayStr() ? todayStr() : allD[allD.length - 1];
  const span = Math.max(1, EQ.daysBetween(d0, d1));
  const vals = pts.map(p => p.p).concat(tp.map(p => p.p)); if (h) vals.push(h.avg);
  let mn = Math.min(...vals), mx = Math.max(...vals); const pad = (mx - mn) * 0.12 || mx * 0.05; mn -= pad; mx += pad;
  const W = svg.clientWidth || 700, H = 380, pl = 8, pr = 64, pt = 14, pb = 28;
  const x = d => pl + EQ.daysBetween(d0, d) / span * (W - pl - pr), y = v => pt + (1 - (v - mn) / (mx - mn)) * (H - pt - pb);
  const ink = getComputedStyle(document.body).color, mute = getComputedStyle($('.mute')).color, up = getComputedStyle($('.up')).color, down = getComputedStyle($('.down')).color;
  let g = '';
  for (const t of [0, 0.25, 0.5, 0.75, 1]) { const v = mn + (mx - mn) * t; g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${mute}" stroke-opacity=".18"/><text x="${W - pr + 6}" y="${y(v) + 4}" font-size="12" fill="${mute}">${esc(Rp(v))}</text>`; }
  const nT = Math.max(2, Math.floor((W - pr) / 90));
  for (let i = 0; i <= nT; i++) { const d = EQ.addDays(d0, Math.round(span * i / nT)); g += `<text x="${x(d)}" y="${H - 8}" font-size="12" fill="${mute}" text-anchor="${i === 0 ? 'start' : i === nT ? 'end' : 'middle'}">${new Date(d + 'T12:00:00').toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })}</text>`; }
  if (pts.length > 1) g += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.p).toFixed(1)}`).join('')}" fill="none" stroke="${ink}" stroke-width="2"/>`;
  if (h) g += `<line x1="${pl}" x2="${W - pr}" y1="${y(h.avg)}" y2="${y(h.avg)}" stroke="#d4a300" stroke-width="2" stroke-dasharray="6 4"/><text x="${pl + 4}" y="${y(h.avg) - 6}" font-size="12" font-weight="700" fill="${ink}">Your average cost ${esc(Rp(h.avg))}</text>`;
  chartMarks = tp;
  tp.forEach((m, i) => { const buy = m.t.c.t === 'buy', cx = x(m.d), cy = y(m.p); g += buy ? `<circle data-m="${i}" cx="${cx}" cy="${cy}" r="8" fill="${up}" stroke="var(--bg)" stroke-width="2" style="cursor:pointer"/>` : `<rect data-m="${i}" x="${cx - 8}" y="${cy - 8}" width="16" height="16" rx="3" fill="${down}" stroke="var(--bg)" stroke-width="2" style="cursor:pointer"/>`; });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
  // figures + buys table
  const buys = trades.filter(t => t.c.t === 'buy'), sells = trades.filter(t => t.c.t === 'sell');
  const vs = EQ.avgVsMarket(buys, arr), sc = EQ.buyScores(buys, arr), withPos = sc.filter(s => s.pos != null);
  $('#c-figs').innerHTML = [
    ['Buys / sells', `${buys.length} / ${sells.length}`, `${R0(buys.reduce((s, b) => s - b.a, 0))} invested`],
    ['Your average buy price', buys.length ? Rp(buys.reduce((s, b) => s - b.a, 0) / buys.reduce((s, b) => s + b.c.qty, 0)) : '–', 'including every buy'],
    ['vs average market price', vs ? sgn(vs.diff) + pct(vs.diff) : '–', vs ? (vs.diff <= 0 ? 'you paid less than average' : 'you paid more than average') : 'needs price history'],
    ['Average month position', withPos.length ? pct(withPos.reduce((s, x) => s + x.pos, 0) / withPos.length, 0) : '–', '0% = bought at the month\'s low'],
  ].map(f => `<div class="card fig"><span>${esc(f[0])}</span><b>${esc(f[1])}</b><span>${esc(f[2])}</span></div>`).join('');
  $('#c-buys').innerHTML = sc.length ? `<thead><tr><th>Date</th><th class="n">Amount</th><th class="n">Units</th><th class="n">Price</th><th class="n">Month low – high</th><th class="n">Month position</th><th class="n">vs 30-day average</th></tr></thead><tbody>` +
    sc.slice().reverse().map(s => `<tr><td>${esc(fmtDate(s.ts))}${noteFor(acct, buys.find(b => b.ts === s.ts)) ? ' <span class="tag">note</span>' : ''}</td><td class="n">${R(s.amount)}</td><td class="n">${s.qty.toFixed(4)}</td><td class="n">${Rp(s.px)}</td><td class="n">${s.lo != null ? Rp(s.lo) + ' – ' + Rp(s.hi) : '–'}</td><td class="n">${s.pos != null ? `<b class="${s.pos <= 0.33 ? 'up' : s.pos >= 0.67 ? 'down' : ''}">${pct(s.pos, 0)}</b>` : '–'}</td><td class="n">${s.vsAvg != null ? sgn(s.vsAvg) + pct(s.vsAvg) : '–'}</td></tr>`).join('') + '</tbody>' : '<tbody><tr><td class="mute">No buys.</td></tr></tbody>';
}
$('#pchart').addEventListener('click', e => {
  const m = e.target.closest('[data-m]'); if (!m) return; const t = chartMarks[+m.dataset.m].t; setCur(t.acct);
  const nt = noteFor(t.acct, t);
  $('#c-tip').innerHTML = `<b>${t.c.t === 'buy' ? 'Bought' : 'Sold'}</b> ${esc(fmtDate(t.ts))}: ${t.c.qty.toFixed(4)} units at ${esc(Rp(Math.abs(t.a) / t.c.qty))} = <b>${esc(R(Math.abs(t.a)))}</b>${nt ? `<br><span class="mute">Note: ${esc(nt)}</span>` : ''}`;
});
const ro2 = new ResizeObserver(() => { if ($('#v-charts').classList.contains('on')) drawPrice(); }); ro2.observe($('#pchart'));

/* ======================= notes (trade journal) ======================= */
const noteId = (acct, t) => 'n_' + hash(acct + '|' + t.ts + '|' + t.d + '|' + t.a);
const noteFor = (acct, t) => { if (!t) return ''; const n = S.notes[noteId(acct, t)]; return n ? n.text : ''; };

/* ======================= plans ======================= */
function planBuys(p) { return S.A.rows.filter(r => r.c.t === 'buy' && r.c.inst === p.inst && (!p.acct || r.acct === p.acct) && r.ts.slice(0, 10) >= EQ.addDays(p.created.slice(0, 10), -3)); }
function planBuy2Found(p) { const b = planBuys(p); const b1ts = p.buy1 && p.buy1.ts; return b.find(x => !b1ts || x.ts.slice(0, 10) > b1ts.slice(0, 10)) || null; }
function renderPlans() {
  const names = [...new Set(S.A.rows.filter(r => r.c.inst && (r.c.t === 'buy' || r.c.t === 'sell')).map(r => r.c.inst).concat(Object.keys(S.inst)))].sort();
  $('#pl-list').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
  const ids = Object.keys(S.accounts);
  const keep = $('#pl-acct').value; $('#pl-acct').innerHTML = ids.map(id => `<option value="${esc(id)}">${esc(accName(id))}</option>`).join(''); if (keep) $('#pl-acct').value = keep;
  const plans = Object.values(S.plans).sort((a, b) => a.created < b.created ? 1 : -1);
  $('#pl-list-out').innerHTML = plans.length ? plans.map(p => {
    const st = EQ.planState(p, seriesOf(p.inst), todayStr());
    const b2 = planBuy2Found(p);
    const tag = { done: '<span class="tag g">Done</span>', reached: '<span class="tag g">Target reached</span>', review: '<span class="tag r">Review needed</span>', waiting: '<span class="tag">Waiting</span>' }[st.status];
    const last = mkt(p.inst);
    return `${setCur(p.acct)}<div class="plan"><div class="row2" style="justify-content:space-between;align-items:center"><div><h3>${esc(short(p.inst))} ${tag}</h3><span class="mute small">${esc(accName(p.acct))} · started ${esc(fmtDate(st.start))} · ${R0(+p.funds)} split ${Math.round(st.amt1 / +p.funds * 100)}/${Math.round(st.amt2 / +p.funds * 100)}</span></div><button class="sm ghost" data-del="${esc(p.id)}">Delete plan</button></div>
      <div class="kv"><span>Buy 1 ${p.buy1 && p.buy1.src === 'import' ? '(from your import)' : '(planned)'}</span><b>${R(st.amt1)} at ${Rp(st.p1)}${p.buy1 && p.buy1.units ? ' · ' + (+p.buy1.units).toFixed(4) + ' units' : ' · about ' + (st.amt1 / st.p1).toFixed(4) + ' units'}</b>
      <span>Buy 2 target now</span><b style="font-size:20px">${Rp(st.status === 'reached' ? st.reached.target : st.target)}</b>
      <span>Buy 2</span><b>${R(st.amt2)} → about ${st.units2 ? st.units2.toFixed(4) : '–'} units</b>
      <span>Average price if both happen</span><b>${st.units2 ? Rp(+p.funds / (st.amt1 / st.p1 + st.units2)) : '–'}</b>
      ${last ? `<span>Latest close</span><b>${Rp(last.p)} <span class="mute small">${esc(fmtDate(last.at))} · ${sgn(last.p / st.p1 - 1)}${pct(last.p / st.p1 - 1)} vs Buy 1</span></b>` : ''}</div>
      <div class="steps3">${st.stages.map((s, i) => `<div class="${i === Math.min(st.cur, 2) && st.status !== 'done' ? 'on' : ''}"><b>${esc(s.label)}</b><br>${Rp(s.target)}<br><span class="small">${esc(fmtDate(s.from))} – ${esc(fmtDate(s.to))}</span></div>`).join('')}</div>
      ${st.status === 'reached' ? `<div class="note small">Closed at ${Rp(st.reached.close)} on ${esc(fmtDate(st.reached.day))}, at or below the ${Rp(st.reached.target)} target.</div>` : ''}
      ${st.status === 'review' ? `<div class="note small">Six weeks without reaching the target. Delete this plan and set a new one if you still want to buy.</div>` : st.next && st.status === 'waiting' ? `<p class="mute small">If not reached, the target changes on ${esc(fmtDate(st.next))}${st.cur < 2 ? ` to ${Rp(st.stages[st.cur + 1].target)}: update your Yahoo alert then.` : ': the plan will need review.'}</p>` : ''}
      ${b2 && !(p.buy2 && p.buy2.done) ? `<div class="note small">Bought ${(b2.c.qty).toFixed(4)} units on ${esc(fmtDate(b2.ts))} at ${Rp(-b2.a / b2.c.qty)} (${-b2.a / b2.c.qty <= (st.status === 'reached' ? st.reached.target : st.target) + 1e-9 ? 'on or under target' : 'above target: rule broken'}). <button class="sm" data-b2="${esc(p.id)}">That was Buy 2: complete plan</button></div>` : ''}
    </div>`;
  }).join('') : '<p class="mute">No plans yet.</p>';
}
function planPreview() {
  setCur($('#pl-acct').value);
  const f = EQ.parseNum($('#pl-funds').value), sp = +$('#pl-split').value, p1 = EQ.parseNum($('#pl-p1').value), t = EQ.parseNum($('#pl-target').value);
  if (!(f > 0 && p1 > 0 && t > 0)) { $('#pl-preview').textContent = 'Enter funds, today\'s price and your target to see the split.'; return; }
  const u1 = f * sp / p1, u2 = f * (1 - sp) / t;
  $('#pl-preview').textContent = `Buy 1: ${R(f * sp)} → ${u1.toFixed(4)} units now. Buy 2: ${R(f * (1 - sp))} → ${u2.toFixed(4)} units at ${Rp(t)}. Average price ${Rp(f / (u1 + u2))} if both happen. Costs of about ${pct(costRate(), 2)} come off each buy.`;
}
for (const id of ['#pl-funds', '#pl-split', '#pl-p1', '#pl-target']) $(id).addEventListener('input', planPreview);
$('#pl-inst').addEventListener('change', () => { const m = mkt($('#pl-inst').value) || (S.A.holdings.find(h => h.inst === $('#pl-inst').value) || {}); const p = m.p || m.price; if (p && !$('#pl-p1').value) $('#pl-p1').value = p.toFixed(p < 10 ? 4 : 2); planPreview(); });
$('#pl-add').addEventListener('click', async () => {
  const inst = $('#pl-inst').value.trim(), f = EQ.parseNum($('#pl-funds').value), p1 = EQ.parseNum($('#pl-p1').value), t = EQ.parseNum($('#pl-target').value);
  if (!inst || !(f > 0 && p1 > 0 && t > 0)) { planPreview(); return; }
  const id = 'pl_' + uid();
  S.plans[id] = { id, inst, acct: $('#pl-acct').value, funds: f, split: +$('#pl-split').value, target: t, price1: p1, created: new Date().toISOString(), buy1: { ts: todayStr(), price: p1, src: 'plan' } };
  await put('plans/' + id, S.plans[id]);
  for (const x of ['#pl-inst', '#pl-funds', '#pl-p1', '#pl-target']) $(x).value = ''; planPreview();
  refresh();
});
$('#pl-list-out').addEventListener('click', async e => {
  const d = e.target.closest('[data-del]'), b = e.target.closest('[data-b2]');
  if (d) { if (d.dataset.armed !== '1') { d.dataset.armed = '1'; d.textContent = 'Tap again to delete'; return; } const p = S.plans[d.dataset.del]; await logPlan(p); delete S.plans[p.id]; await del('plans/' + p.id); refresh(); }
  if (b) { const p = S.plans[b.dataset.b2], x = planBuy2Found(p); p.buy2 = { done: true, ts: x.ts, price: -x.a / x.c.qty, units: x.c.qty }; await put('plans/' + p.id, p); refresh(); }
});
// keep a record of finished plans for the scorecard
async function logPlan(p) {
  const st = EQ.planState(p, seriesOf(p.inst), todayStr());
  const rec = { id: p.id, inst: p.inst, created: p.created, p1: st.p1, target: +p.target, finalTarget: st.status === 'reached' ? st.reached.target : st.target, status: st.status, buy2: p.buy2 || null, closed: todayStr() };
  S.settings.planLog = (S.settings.planLog || []).concat([rec]).slice(-200); await saveSettings();
}
// fill Buy 1 from an import when it matches
async function matchPlanBuys() {
  for (const p of Object.values(S.plans)) {
    if (p.buy1 && p.buy1.src === 'import') continue;
    const b = planBuys(p)[0];
    if (b && EQ.daysBetween(p.created.slice(0, 10), b.ts.slice(0, 10)) <= 3) { p.buy1 = { ts: b.ts.slice(0, 10), price: -b.a / b.c.qty, units: b.c.qty, src: 'import' }; await put('plans/' + p.id, p); }
  }
}

/* ======================= scorecard ======================= */
function renderScorecard() {
  const A = S.A;
  const groups = {};
  for (const r of A.rows) if (r.c.t === 'buy' && r.src !== 'open') (groups[r.acct + '|' + r.c.inst] = groups[r.acct + '|' + r.c.inst] || []).push(r);
  let all = [], vsList = [];
  const rows = Object.entries(groups).map(([k, buys]) => {
    const inst = k.split('|').slice(1).join('|'), arr = seriesOf(inst);
    const sc = EQ.buyScores(buys, arr).filter(s => s.pos != null); all = all.concat(sc);
    const vs = EQ.avgVsMarket(buys, arr); if (vs) vsList.push({ vs, w: buys.reduce((s, b) => s - b.a, 0) });
    return { inst, acct: k.split('|')[0], n: buys.length, amt: buys.reduce((s, b) => s - b.a, 0), vs, pos: sc.length ? sc.reduce((s, x) => s + x.pos, 0) / sc.length : null, low: sc.filter(s => s.pos <= 0.33).length, nsc: sc.length };
  }).sort((a, b) => b.amt - a.amt);
  const wv = vsList.reduce((s, x) => s + x.w, 0), avgVs = wv ? vsList.reduce((s, x) => s + x.vs.diff * x.w, 0) / wv : null;
  const avgPos = all.length ? all.reduce((s, x) => s + x.pos, 0) / all.length : null;
  $('#sc-figs').innerHTML = [
    ['You vs average price', avgVs == null ? '–' : sgn(avgVs) + pct(avgVs), avgVs == null ? 'needs price history' : avgVs <= 0 ? 'paid less than the average close' : 'paid more than the average close'],
    ['Average month position', pct(avgPos, 0), '0% = every buy at the month\'s low; 50% = no better than chance'],
    ['Buys in the cheapest third', all.length ? `${all.filter(s => s.pos <= 0.33).length} of ${all.length}` : '–', 'of buys with price history'],
  ].map(f => `<div class="card fig"><span>${esc(f[0])}</span><b>${esc(f[1])}</b><span>${esc(f[2])}</span></div>`).join('');
  $('#sc-buy').innerHTML = `<thead><tr><th>Holding</th><th class="n">Buys</th><th class="n">Invested</th><th class="n">vs average price</th><th class="n">Month position</th><th class="n">Cheapest third</th></tr></thead><tbody>` +
    rows.map(r => `${setCur(r.acct)}<tr><td>${esc(short(r.inst))}</td><td class="n">${r.n}</td><td class="n">${R0(r.amt)}</td><td class="n ${r.vs ? (r.vs.diff <= 0 ? 'up' : 'down') : ''}">${r.vs ? sgn(r.vs.diff) + pct(r.vs.diff) : '–'}</td><td class="n">${pct(r.pos, 0)}</td><td class="n">${r.nsc ? `${r.low} of ${r.nsc}` : '–'}</td></tr>`).join('') + '</tbody>';
  // sales: what the sold units are worth now and later
  const sells = A.rows.filter(r => r.c.t === 'sell');
  $('#sc-sell').innerHTML = sells.length ? `<thead><tr><th>Date</th><th>Holding</th><th class="n">You received</th><th class="n">Worth 3 months later</th><th class="n">Worth today</th><th>Verdict</th></tr></thead><tbody>` +
    sells.slice().reverse().map(s => {
      setCur(s.acct);
      const arr = seriesOf(s.c.inst), d = s.ts.slice(0, 10), later = EQ.closeOn(arr, EQ.addDays(d, 91)), now = arr.length ? arr[arr.length - 1] : null;
      const got = s.a + (s.costs || []).reduce((a, c) => a + c.a, 0);
      const v3 = later && later[0] > d && EQ.daysBetween(d, todayStr()) >= 91 ? later[1] * s.c.qty : null, vN = now && now[0] > d ? now[1] * s.c.qty : null;
      const ref = vN != null ? vN : v3;
      const verdict = ref == null ? '<span class="mute small">needs price history</span>' : ref > got ? `<span class="down">Holding would have been ${R(ref - got)} better</span>` : `<span class="up">Selling saved ${R(got - ref)}</span>`;
      return `<tr><td>${esc(fmtDate(s.ts))}</td><td>${esc(short(s.c.inst))}</td><td class="n">${R(got)}</td><td class="n">${v3 != null ? R(v3) : '–'}</td><td class="n">${vN != null ? R(vN) : '–'}</td><td>${verdict}</td></tr>`;
    }).join('') + '</tbody>' : '<tbody><tr><td class="mute">No sales yet.</td></tr></tbody>';
  CUR = 'R';
  const log = (S.settings.planLog || []).slice().reverse();
  const done = Object.values(S.plans).filter(p => p.buy2 && p.buy2.done).map(p => ({ inst: p.inst, p1: (p.buy1 || {}).price || p.price1, target: +p.target, finalTarget: EQ.planState(p, seriesOf(p.inst), todayStr()).target, buy2: p.buy2, status: 'done' }));
  const list = done.concat(log);
  $('#sc-plans').innerHTML = list.length ? `<thead><tr><th>Holding</th><th class="n">Buy 1</th><th class="n">Buy 2</th><th class="n">Saved vs Buy 1</th><th>Rule</th></tr></thead><tbody>` +
    list.map(p => { const b2 = p.buy2 && p.buy2.done ? p.buy2.price : null; return `<tr><td>${esc(short(p.inst))}</td><td class="n">${Rp(p.p1)}</td><td class="n">${b2 ? Rp(b2) : '<span class="mute">not bought</span>'}</td><td class="n ${b2 && b2 < p.p1 ? 'up' : 'down'}">${b2 ? sgn(p.p1 - b2) + pct((p.p1 - b2) / p.p1) : '–'}</td><td>${b2 ? (b2 <= p.finalTarget + 1e-9 ? 'Kept' : '<span class="tag y">Broken</span>') : esc(p.status === 'review' ? 'Expired' : 'Deleted')}</td></tr>`; }).join('') + '</tbody>'
    : '<tbody><tr><td class="mute">Complete a split-buy plan to see how the rule works for you.</td></tr></tbody>';
}

/* ======================= fees ======================= */
function renderFees() {
  const A = S.A, order = ['brokerage', 'settlement', 'vat', 'ipl', 'stt', 'platform', 'cash', 'fx', 'other', 'discount'];
  $('#f-title').textContent = A.feeTotal ? `You've paid ${R(A.feeTotal)} in fees` : 'Fees';
  const trades = A.rows.filter(r => (r.c.t === 'buy' || r.c.t === 'sell') && r.src !== 'open');
  const tradeCost = trades.reduce((s, t) => s - (t.costs || []).reduce((a, c) => a + c.a, 0), 0);
  $('#f-sub').textContent = A.feeTotal ? `That's ${R((A.bought + A.sold) ? tradeCost / (A.bought + A.sold) * 100 : 0)} for every R100 you traded, across ${trades.length} trades, plus ${R(A.feeTotal - tradeCost)} in platform and cash fees.` : '';
  const terRows = A.holdings.map(h => ({ h, ter: terOf(h.inst), yr: terOf(h.inst) != null ? terOf(h.inst) * h.value * fx(h.acct) : null }));
  const terYr = terRows.reduce((s, r) => s + (r.yr || 0), 0), totV = A.holdings.reduce((s, h) => s + h.value * fx(h.acct), 0);
  $('#f-figs').innerHTML = [
    ['Trading costs', R(tradeCost), `${trades.length} trades`],
    ['Average per trade', R(trades.length ? tradeCost / trades.length : 0), 'all costs of a buy or sell'],
    ['Platform & cash fees', R((A.fees.platform || 0) + (A.fees.cash || 0) + (A.fees.other || 0)), 'charged monthly'],
    ['Fund fees (TER) a year', R(terYr), totV ? `${pct(terYr / totV, 2)} of your holdings` : ''],
  ].map(f => `<div class="card fig"><span>${esc(f[0])}</span><b>${esc(f[1])}</b><span>${esc(f[2])}</span></div>`).join('');
  const items = order.filter(k => A.fees[k]).map(k => [EQ.LABEL[k], A.fees[k]]);
  const mx = Math.max(...items.map(i => Math.abs(i[1])), 0.01);
  $('#f-bars').innerHTML = items.map(i => `<div><span>${esc(i[0])}</span><div class="bar"><i style="width:${(Math.abs(i[1]) / mx * 100).toFixed(1)}%;${i[1] < 0 ? 'background:var(--up)' : ''}"></i></div><b class="n">${R(i[1])}</b></div>`).join('') || '<p class="mute">No fees yet.</p>';
  $('#f-ter').innerHTML = `<thead><tr><th>Holding</th><th class="n">Value</th><th class="n">TER</th><th class="n">Cost a year</th></tr></thead><tbody>` + terRows.map(r => `<tr><td>${esc(short(r.h.inst))}</td><td class="n">${R0(r.h.value * fx(r.h.acct))}</td><td class="n">${r.ter != null ? pct(r.ter, 2) : '<span class="mute">unknown</span>'}</td><td class="n">${r.yr != null ? R(r.yr) : '–'}</td></tr>`).join('') + '</tbody>';
  // forecast
  const months = Object.values(A.byMonth).sort((a, b) => a.m < b.m ? -1 : 1).slice(-12);
  const avgIn = months.length ? months.reduce((s, m) => s + m.in - m.out, 0) / Math.max(months.length, 1) : 0;
  if (!$('#ff-m').value) $('#ff-m').value = Math.max(0, Math.round(avgIn));
  const g = EQ.parseNum($('#ff-g').value) / 100 || 0.1, mo = EQ.parseNum($('#ff-m').value) || 0;
  const turnover = A.bought && A.total.value ? (A.feeTotal / Math.max(A.total.value, 1)) : 0; // yearly-ish drag from your own trading and platform fees
  const other = Math.min(0.03, turnover * (365 / Math.max(30, EQ.daysBetween(A.total.start || todayStr(), todayStr()))));
  const terP = totV ? terYr / totV : 0;
  $('#f-fc').innerHTML = [10, 20].map(y => { const r = EQ.feeForecast({ value: A.total.value, monthly: mo, years: y, growth: g, ter: terP, otherPct: other }); return `<div class="card fig"><span>In ${y} years</span><b>${R0(r.lost)}</b><span>lost to costs: ${R0(r.net)} instead of ${R0(r.gross)}</span></div>`; }).join('') + `<div class="card fig"><span>Costs a year</span><b>${pct(terP + other, 2)}</b><span>fund fees ${pct(terP, 2)} + your trading and platform fees ${pct(other, 2)}</span></div>`;
  const t2 = trades.map(t => { const c = -(t.costs || []).reduce((a, x) => a + x.a, 0); return { t, c, p: c / Math.abs(t.a || 1) }; }).filter(x => x.c > 0).sort((a, b) => b.p - a.p).slice(0, 10);
  $('#f-trades').innerHTML = t2.length ? `<thead><tr><th>Date</th><th>Trade</th><th class="n">Trade size</th><th class="n">Costs</th><th class="n">Cost %</th></tr></thead><tbody>` +
    t2.map(x => `${setCur(x.t.acct)}<tr><td>${esc(fmtDate(x.t.ts))}</td><td>${x.t.c.t === 'buy' ? 'Bought' : 'Sold'} ${esc(short(x.t.c.inst))}</td><td class="n">${R(Math.abs(x.t.a))}</td><td class="n">${R(x.c)}</td><td class="n"><b>${pct(x.p, 2)}</b></td></tr>`).join('') + '</tbody>' : '';
  CUR = 'R';
  const tys = Object.values(A.byTy).filter(t => t.fees).sort((a, b) => b.ty - a.ty), ks = order.filter(k => A.fees[k]);
  $('#f-years').innerHTML = `<thead><tr><th>Tax year</th>${ks.map(k => `<th class="n">${esc(EQ.LABEL[k].replace(/ \(incl\. VAT\)/, ''))}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>` +
    tys.map(t => `<tr><td style="white-space:nowrap">${t.ty - 1}/${String(t.ty).slice(2)}</td>${ks.map(k => `<td class="n">${R(t.feeBy[k] || 0)}</td>`).join('')}<td class="n"><b>${R(t.fees)}</b></td></tr>`).join('') + '</tbody>';
}
$('#ff-m').addEventListener('input', () => renderFees()); $('#ff-g').addEventListener('input', () => renderFees());

/* ======================= tax ======================= */
function taxRows(t) {
  const excl = EQ.cgtExclusion(t.ty), ie = EQ.INTEREST_EXEMPT_UNDER65;
  return [
    ['Dividend withholding tax deducted', R(t.taxBy.dwt || 0), 'Already paid for you: local dividends need no further tax.'],
    ['Foreign withholding tax deducted', R(t.taxBy.fwht || 0), 'Can usually be offset against SA tax on the foreign dividend.'],
    ['Securities transfer tax', R(t.feeBy.stt || 0), 'Charged on share purchases; included under fees.'],
    ['Local dividends received', R(t.localDiv), 'Tax-exempt in your hands (tax withheld at source).'],
    ['Interest (fund/ETF distributions + cash)', R(t.interestTaxable), `Taxable, but the first ${R0(ie)} of SA interest a year is exempt (under 65), across all your accounts and banks.`],
    ['Foreign dividends received', R(t.foreignDiv), 'Generally taxable, at an effective rate of up to 20%.'],
    ['REIT distributions received', R(t.reit), 'Taxable as income (no dividend tax withheld).'],
    ['Capital gains realised (standard accounts)', t.gainsUnknown ? `${R(t.gains)} + ${t.gainsUnknown} unknown` : R(t.gains), `The first ${R0(excl)} of net gains a year is excluded; 40% of the rest is added to taxable income.${t.gainsUnknown ? ' Unknown sales need older statements.' : ''}`],
  ];
}
function renderTax() {
  const A = S.A, ty = EQ.taxYear(todayStr()), cur = A.byTy[ty] || { gains: 0, interestTaxable: 0 };
  const tf = A.tfsa.years[ty] || { contrib: 0, limit: EQ.tfsaLimit(ty) };
  const tfsaOut = A.rows.filter(r => (S.accounts[r.acct] || {}).kind === 'tfsa' && r.c.t === 'out' && r.c.sub !== 'inter');
  const daysLeft = EQ.daysBetween(todayStr(), `${ty}-02-${ty % 4 === 0 ? 29 : 28}`);
  const items = [
    [`Capital gains exclusion: ${R0(Math.max(0, EQ.cgtExclusion(ty) - cur.gains))} unused`, `You've realised ${R(cur.gains)} of gains in standard accounts this tax year. Gains up to ${R0(EQ.cgtExclusion(ty))} are tax-free each year and unused exclusion doesn't carry over, so trims in a standard account before 28 February use it.`],
    [`TFSA room this year: ${R0(Math.max(0, tf.limit - tf.contrib))}`, `${R0(tf.contrib)} of ${R0(tf.limit)} contributed${A.tfsa.fromAccount ? '' : ' (worked out from transfers; import your TFSA for exact figures)'}. Unused room doesn't carry over.`],
    [tfsaOut.length ? `TFSA withdrawals found: ${tfsaOut.length}` : 'No TFSA withdrawals', 'Money taken out of a TFSA does not give back contribution room. Keep trimmed cash inside the TFSA and reinvest it there.'],
    [`Interest: ${R(cur.interestTaxable)} this year`, `Below the ${R0(EQ.INTEREST_EXEMPT_UNDER65)} exemption on its own; add interest from your bank accounts to check.`],
  ];
  $('#t-check').innerHTML = `<div class="card" style="margin:18px 0"><h3>Tax-year-end checklist · ${ty - 1}/${String(ty).slice(2)} · ${daysLeft} days left</h3>${items.map(i => `<p style="margin:12px 0 0"><b>${esc(i[0])}</b><br><span class="mute small">${esc(i[1])}</span></p>`).join('')}</div>`;
  const tys = Object.values(A.byTy).filter(t => t.income || t.taxes || t.gains || t.gainsUnknown || t.fees).sort((a, b) => b.ty - a.ty);
  $('#t-years').innerHTML = tys.map(t => {
    const rows = taxRows(t).filter((r, i) => i === 7 || !/^R0\.00$/.test(r[1]));
    return `<div class="card" style="margin:18px 0"><div class="row2" style="justify-content:space-between;align-items:center"><h3>${esc(EQ.tyLabel(t.ty))}</h3><button class="sm ghost" data-pack="${t.ty}">Download tax pack</button></div><div class="scroll"><table class="stack" style="margin-top:8px"><thead><tr><th>Item</th><th class="n">Amount</th><th>What it means</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r[0])}</td><td class="n"><b>${esc(r[1])}</b></td><td class="mute small">${esc(r[2])}</td></tr>`).join('')}</tbody></table></div></div>`;
  }).join('') || '<p class="mute">No tax-relevant transactions yet.</p>';
  const y = Object.values(A.tfsa.years).sort((a, b) => b.ty - a.ty), life = A.tfsa.lifetime;
  $('#t-tfsa').innerHTML = (A.tfsa.fromAccount ? '' : y.length ? `<p class="mute small">Worked out from transfers into your TFSA from other accounts. Import your TFSA account's history for exact figures.</p>` : '<p class="mute">No TFSA contributions found yet.</p>') +
    y.map(t => `<div class="cmp" style="margin:10px 0"><div><span>${esc(EQ.tyLabel(t.ty))}</span><div class="bar"><i style="width:${Math.min(100, t.contrib / t.limit * 100).toFixed(1)}%;${t.contrib > t.limit ? 'background:var(--down)' : ''}"></i></div><b class="n">${R0(t.contrib)} of ${R0(t.limit)}</b></div></div>`).join('') +
    (y.length ? `<div class="cmp" style="margin:10px 0"><div><span>Lifetime</span><div class="bar"><i style="width:${Math.min(100, life / EQ.TFSA_LIFETIME * 100).toFixed(2)}%"></i></div><b class="n">${R0(life)} of ${R0(EQ.TFSA_LIFETIME)}</b></div></div><p class="mute small">Contributions above the yearly limit are taxed at 40%. Only contributions in accounts you've imported are counted.</p>` : '');
}
$('#t-years').addEventListener('click', async e => {
  const b = e.target.closest('[data-pack]'); if (!b) return;
  CUR = 'R';
  const ty = +b.dataset.pack, t = S.A.byTy[ty], dl = await claude.use('downloads');
  const gains = S.A.realised.filter(g => g.ty === ty && (S.accounts[g.acct] || {}).kind !== 'tfsa');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Tax pack ${ty - 1}-${ty}</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:820px;margin:32px auto;padding:0 20px;color:#111}h1{font-size:24px}table{border-collapse:collapse;width:100%;margin:12px 0 24px}td,th{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
<h1>Investment tax pack: ${esc(EQ.tyLabel(ty))}</h1><p>Prepared ${esc(fmtDate(todayStr()))} from EasyEquities transactions in Portfolio companion. Estimates to check against your IT3(b) and IT3(c); not tax advice.</p>
<table><tr><th>Item</th><th class="n">Amount</th><th>Note</th></tr>${taxRows(t).map(r => `<tr><td>${esc(r[0])}</td><td class="n">${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('')}</table>
<h2>Disposals (standard accounts)</h2><table><tr><th>Date</th><th>Holding</th><th class="n">Units</th><th class="n">Proceeds</th><th class="n">Base cost</th><th class="n">Gain</th></tr>${gains.map(g => `${setCur(g.acct)}<tr><td>${esc(g.ts.slice(0, 10))}</td><td>${esc(g.inst)}</td><td class="n">${g.qty.toFixed(4)}</td><td class="n">${R(g.proceeds)}</td><td class="n">${g.known ? R(g.base) : 'unknown'}</td><td class="n">${g.known ? R(g.gain) : 'unknown'}</td></tr>`).join('') || '<tr><td colspan="6">None</td></tr>'}</table>
<h2>Fees</h2><table>${Object.entries(t.feeBy).map(([k, v]) => `<tr><td>${esc(EQ.LABEL[k])}</td><td class="n">${R(v, 2, 'R')}</td></tr>`).join('')}<tr><th>Total</th><th class="n">${R(t.fees, 2, 'R')}</th></tr></table></body></html>`;
  if (!dl) { b.textContent = 'Downloads unavailable here'; return; }
  try { await dl.save({ filename: `Tax pack ${ty - 1}-${ty}.html`, data: new Blob([html], { type: 'text/html' }) }); } catch (err) { b.textContent = 'Download cancelled'; }
});

/* ======================= history ======================= */
let hiLimit = 200;
function renderHistory() {
  const A = S.A, acct = $('#hi-acct').value, type = $('#hi-type').value, q = $('#hi-q').value.trim().toLowerCase();
  const rows = A.rows.filter(r => r.src !== 'open').slice().reverse().filter(r => (!acct || r.acct === acct) && (!type || r.c.t === type) && (!q || (r.d + ' ' + r.ts + ' ' + noteFor(r.acct, r)).toLowerCase().includes(q)));
  $('#hi-count').textContent = `${rows.length} transaction${rows.length === 1 ? '' : 's'}`;
  $('#hi-table').innerHTML = `<thead><tr><th>Date</th><th>Description</th><th>Type</th><th>Account</th><th class="n">Amount</th><th></th></tr></thead><tbody>` +
    rows.slice(0, hiLimit).map(r => { setCur(r.acct); const nt = noteFor(r.acct, r), trade = r.c.t === 'buy' || r.c.t === 'sell';
      return `<tr><td style="white-space:nowrap">${esc(r.ts.replace('T', ' ').slice(0, 16))}</td><td>${esc(r.d)}${nt ? `<br><span class="mute small">Note: ${esc(nt)}</span>` : ''}</td><td>${typeTag(r.c)}</td><td>${esc(accName(r.acct))}</td><td class="n ${r.a >= 0 ? 'up' : ''}">${R(r.a)}</td><td>${trade ? `<button class="sm ghost" data-note="${esc(noteId(r.acct, r))}">${nt ? 'Edit note' : 'Add note'}</button>` : ''}</td></tr>`; }).join('') + '</tbody>';
  CUR = 'R';
  $('#hi-more').hidden = rows.length <= hiLimit;
  const imps = Object.values(S.imports).sort((a, b) => b.at < a.at ? -1 : 1);
  $('#hi-imports').innerHTML = imps.length ? `<thead><tr><th>Imported</th><th>Account</th><th>Source</th><th class="n">Added</th><th></th></tr></thead><tbody>` +
    imps.map(i => `<tr><td>${esc(new Date(i.at).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }))}</td><td>${esc(accName(i.acct))}</td><td>${esc(i.label || i.src)}</td><td class="n">${i.n}</td><td class="n"><button class="sm ghost" data-rm="${esc(i.id)}">Remove</button></td></tr>`).join('') + '</tbody>' : '<tbody><tr><td class="mute">No imports yet.</td></tr></tbody>';
}
function typeTag(c) {
  const lab = c.t === 'fee' || c.t === 'inc' || c.t === 'tax' ? EQ.LABEL[c.sub] || EQ.LABEL[c.t] : c.t === 'in' ? (c.sub === 'deposit' ? 'Deposit' : 'Transfer in') : c.t === 'out' ? (c.sub === 'withdrawal' ? 'Withdrawal' : 'Transfer out') : EQ.LABEL[c.t];
  return `<span class="tag ${c.t === 'other' ? 'r' : c.t === 'inc' ? 'g' : ''}">${esc(lab)}</span>`;
}
for (const id of ['#hi-acct', '#hi-type']) $(id).addEventListener('change', () => { hiLimit = 200; renderHistory(); });
$('#hi-q').addEventListener('input', () => { hiLimit = 200; renderHistory(); });
$('#hi-more').addEventListener('click', () => { hiLimit += 400; renderHistory(); });
$('#hi-table').addEventListener('click', e => {
  const b = e.target.closest('[data-note]'); if (!b) return; const id = b.dataset.note, cur = (S.notes[id] || {}).text || '';
  openOverlay(`<h2 style="margin:0 0 10px">Trade note</h2><p class="mute small">Why did you make this trade? Notes show on charts and help you review your rules.</p><textarea id="nt-t" style="min-height:120px">${esc(cur)}</textarea><div class="row2" style="margin-top:12px"><button id="nt-s">Save note</button><button class="ghost" data-close>Cancel</button></div>`);
  $('#nt-s').addEventListener('click', async () => { const t = $('#nt-t').value.trim(); if (t) { S.notes[id] = { id, text: t }; await put('notes/' + id, S.notes[id]); } else { delete S.notes[id]; await del('notes/' + id); } closeOverlay(); refresh(); });
});
$('#hi-imports').addEventListener('click', async e => {
  const b = e.target.closest('[data-rm]'); if (!b) return;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to remove'; return; }
  b.disabled = true; b.textContent = 'Removing…'; await removeImport(b.dataset.rm); refresh();
});
async function removeImport(id) {
  const imp = S.imports[id]; if (!imp) return;
  for (const mid of imp.months || []) { const m = S.months[mid]; if (!m) continue; m.txns = m.txns.filter(t => t.imp !== id); if (m.txns.length) await put('months/' + mid, m); else { delete S.months[mid]; await del('months/' + mid); } }
  const acc = S.accounts[imp.acct]; if (acc && acc.bal) { acc.bal = acc.bal.filter(b => b.imp !== id); await put('accounts/' + acc.id, acc); }
  delete S.imports[id]; await del('imports/' + id);
}

/* ======================= data health ======================= */
function healthIssues() {
  const A = S.A, out = [];
  const acctIds = Object.keys(S.accounts);
  for (const id of acctIds) if (!A.rows.some(r => r.acct === id)) out.push({ level: 'fix', title: `${accName(id)}: no history imported`, text: 'Import this account\'s export or paste its history.', link: '#import' });
  for (const g of A.total.gaps || []) { const [acct, ...r] = g.split('|'); out.push({ level: 'fix', title: `${short(r.join('|'))}: bought before your history starts`, text: `Sold in ${accName(acct)} without a recorded buy, so its gain is unknown. Import older PDF statements, or add a starting position in Settings.`, link: '#settings' }); }
  // months with no transactions between first and last
  for (const id of acctIds) {
    const ms = new Set(A.rows.filter(r => r.acct === id && r.src !== 'open').map(r => r.ts.slice(0, 7))); if (!ms.size) continue;
    const sorted = [...ms].sort(), miss = []; let d = new Date(sorted[0] + '-01T12:00:00'); const end = todayStr().slice(0, 7);
    while (true) { const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; if (k > end) break; if (!ms.has(k)) miss.push(k); d = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12); }
    if (miss.length) out.push({ level: 'check', title: `${accName(id)}: ${miss.length} month${miss.length > 1 ? 's' : ''} with no transactions`, text: `${miss.map(m => new Date(m + '-15').toLocaleDateString('en-ZA', { month: 'short', year: 'numeric' })).join(', ')}. Normal if nothing happened; otherwise import those statements.`, link: '#import' });
  }
  // transfers to accounts we don't know
  const refs = new Set(Object.values(S.accounts).map(a => String(a.ref || '').replace(/\D/g, '')).filter(Boolean));
  const unk = {};
  for (const r of A.rows) if ((r.c.t === 'out' || r.c.t === 'in') && r.c.to) { const n = r.c.to.replace(/\D/g, ''); if (n && !refs.has(n)) { unk[r.c.to] = unk[r.c.to] || { n: 0, sum: 0 }; unk[r.c.to].n++; unk[r.c.to].sum += r.a; } }
  for (const [to, v] of Object.entries(unk)) { const lab = (S.settings.xfer || {})[to]; out.push({ level: lab ? 'ok' : 'fix', title: `Transfers to ${to}: ${R(Math.abs(v.sum))} (${v.n})`, text: lab ? `Marked as ${lab}.` : 'Counted as money taken out. If this is another EasyEquities account of yours, add it and import its history so your total is complete.', xfer: to }); }
  const unr = A.rows.filter(r => r.c.t === 'other');
  if (unr.length) out.push({ level: 'fix', title: `${unr.length} unrecognised transaction${unr.length > 1 ? 's' : ''}`, text: unr.slice(0, 5).map(r => r.d).join(' · ') + '. Left out of fees, income and tax.', link: '#history' });
  for (const h of A.holdings) { if (!tickerOf(h.inst)) out.push({ level: 'check', title: `${short(h.inst)}: no share code`, text: 'Add its share code in Settings to get prices and charts.', link: '#settings' }); else if (!seriesOf(h.inst).length) out.push({ level: 'check', title: `${short(h.inst)}: no price history yet`, text: window.PC_LOCAL ? `Add ${tickerOf(h.inst)} on its own line to tickers.txt in your GitHub repository; prices arrive with the next evening update.` : 'It will fill in with the next weekly price update.' }); else { const l = seriesOf(h.inst).slice(-1)[0][0]; if (EQ.daysBetween(l, todayStr()) > 10) out.push({ level: 'check', title: `${short(h.inst)}: latest price is from ${fmtDate(l)}`, text: 'Prices are more than 10 days old. Type today\'s price on Holdings, or check the Update prices run in your repository\'s Actions tab.' }); } }
  for (const h of A.holdings) { // does the price feed agree with what you actually paid?
    const a = seriesOf(h.inst); if (!a.length || !h.lastTs) continue;
    const c = EQ.closeOn(a, h.lastTs.slice(0, 10)); if (!c || EQ.daysBetween(c[0], h.lastTs.slice(0, 10)) > 5) continue;
    const r = h.lastPx / c[1]; if (r > 1.15 || r < 0.87) out.push({ level: 'fix', title: `${short(h.inst)}: price feed doesn't match your trades`, text: `You traded at ${R(h.lastPx, 2, symOf(h.acct))} on ${fmtDate(h.lastTs)}, but the feed shows ${R(c[1], 2, symOf(h.acct))}. The share code or its currency may be wrong; check Settings > Instruments.` });
  }
  for (const i of Object.values(S.imports)) if (i.check && !i.check.ok) out.push({ level: 'fix', title: `Import "${i.label}" didn't add up`, text: `Off by ${R(i.check.diff)} against its closing balance. Some lines may not have been read.`, link: '#history' });
  return out;
}
function renderHealth() {
  const iss = healthIssues();
  const dot = iss.some(i => i.level === 'fix'); const a = document.querySelector('#nav a[href="#health"]'); a.innerHTML = 'Data health' + (dot ? '<span class="dot"></span>' : '');
  $('#dh').innerHTML = iss.length ? iss.map((i, n) => `<div class="card" style="margin:12px 0"><div class="row2" style="justify-content:space-between;align-items:center"><h3>${i.level === 'fix' ? '<span class="tag r">Fix</span>' : i.level === 'ok' ? '<span class="tag g">OK</span>' : '<span class="tag">Check</span>'} ${esc(i.title)}</h3>${i.link ? `<a href="${i.link}"><button class="sm ghost">Go</button></a>` : ''}</div><p class="mute small" style="margin:8px 0 0">${esc(i.text)}</p>${i.xfer ? `<div class="row2" style="margin-top:8px"><button class="sm ghost" data-x="${esc(i.xfer)}" data-v="my other EasyEquities account">My other EE account</button><button class="sm ghost" data-x="${esc(i.xfer)}" data-v="my bank account">My bank</button></div>` : ''}</div>`).join('') : '<p>Everything looks complete.</p>';
}
$('#dh').addEventListener('click', async e => { const b = e.target.closest('[data-x]'); if (!b) return; S.settings.xfer = { ...(S.settings.xfer || {}), [b.dataset.x]: b.dataset.v }; await saveSettings(); refresh(); });

/* ======================= accounts & settings ======================= */
function renderAcctSelects() {
  const ids = Object.keys(S.accounts), opts = ids.map(id => `<option value="${esc(id)}">${esc(S.accounts[id].name)}</option>`).join('');
  for (const sel of ['#im-acct', '#op-acct']) { const cur = $(sel).value; $(sel).innerHTML = opts || '<option value="">Add an account first</option>'; if (cur && S.accounts[cur]) $(sel).value = cur; }
  const hc = $('#hi-acct').value; $('#hi-acct').innerHTML = '<option value="">All accounts</option>' + opts; $('#hi-acct').value = hc;
  const ht = $('#hi-type').value;
  $('#hi-type').innerHTML = '<option value="">All types</option>' + [['buy', 'Buys'], ['sell', 'Sells'], ['fee', 'Fees'], ['inc', 'Income'], ['tax', 'Tax'], ['in', 'Money in'], ['out', 'Money out'], ['hold', 'Cash reserved/released'], ['other', 'Unrecognised']].map(o => `<option value="${o[0]}">${o[1]}</option>`).join('');
  $('#hi-type').value = ht;
  if (!ids.length) { $('#im-acctform').hidden = false; autoForm = true; } else if (autoForm) { $('#im-acctform').hidden = true; autoForm = false; }
}
let autoForm = false;
$('#im-newacct').addEventListener('click', () => { $('#im-acctform').hidden = !$('#im-acctform').hidden; $('#na-name').focus(); });
$('#na-save').addEventListener('click', async () => {
  const kind = $('#na-kind').value, name = $('#na-name').value.trim() || ({ standard: 'ZAR account', tfsa: 'Tax-free (TFSA)', usd: 'USD account', gbp: 'GBP account', eur: 'EUR account' })[kind];
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) + '-' + uid().slice(-4);
  const ccy = ({ usd: 'USD', gbp: 'GBP', eur: 'EUR' })[kind] || 'ZAR';
  S.accounts[id] = { id, name, kind: kind === 'tfsa' ? 'tfsa' : 'standard', ccy, fx: 1, ref: $('#na-ref').value.trim(), bal: [] };
  await put('accounts/' + id, S.accounts[id]);
  $('#na-name').value = ''; $('#na-ref').value = ''; $('#im-acctform').hidden = true;
  refresh(); $('#im-acct').value = id; if (preview) buildPreview();
});
$('#im-acct').addEventListener('change', () => { if (preview) buildPreview(); });
function renderSettings() {
  const ids = Object.keys(S.accounts);
  $('#s-acc').innerHTML = ids.length ? `<thead><tr><th>Name</th><th>Type</th><th>Currency</th><th class="n">Own rate to rand</th><th>EasyEquities number</th></tr></thead><tbody>` +
    ids.map(id => { const a = S.accounts[id]; return `<tr data-id="${esc(id)}"><td><input data-f="name" value="${esc(a.name)}"></td><td><select data-f="kind"><option value="standard" ${a.kind === 'standard' ? 'selected' : ''}>Standard</option><option value="tfsa" ${a.kind === 'tfsa' ? 'selected' : ''}>Tax-free (TFSA)</option></select></td><td><select data-f="ccy">${['ZAR', 'USD', 'GBP', 'EUR'].map(c => `<option ${a.ccy === c ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td class="n"><input data-f="fx" inputmode="decimal" value="${a.ccy && a.ccy !== 'ZAR' && !(+a.fx > 1) ? '' : esc(a.fx || 1)}" placeholder="${(S.fx && S.fx[(a.ccy || 'ZAR') + 'ZAR']) || ''}" style="width:6em;text-align:end"></td><td><input data-f="ref" value="${esc(a.ref || '')}" placeholder="EE-…"></td></tr>`; }).join('') + '</tbody>' : '<tbody><tr><td class="mute">No accounts yet. Add one on the Import page.</td></tr></tbody>';
  const opens = ids.flatMap(id => (S.accounts[id].open || []).map((o, i) => ({ id, i, o })));
  $('#s-open').innerHTML = opens.length ? `<thead><tr><th>Account</th><th>Holding</th><th>Date</th><th class="n">Units</th><th class="n">Cost</th><th></th></tr></thead><tbody>` + opens.map(x => `<tr><td>${esc(accName(x.id))}</td><td>${esc(short(x.o.inst))}</td><td>${esc(fmtDate(x.o.ts))}</td><td class="n">${(+x.o.qty).toFixed(4)}</td><td class="n">${R(x.o.cost)}</td><td class="n"><button class="sm ghost" data-op="${esc(x.id)}|${x.i}">Remove</button></td></tr>`).join('') + '</tbody>' : '';
  const names = [...new Set(S.A.rows.filter(r => r.c.inst && (r.c.t === 'buy' || r.c.t === 'sell')).map(r => r.c.inst).concat(Object.keys(S.inst)))].sort();
  $('#s-inst').innerHTML = `<thead><tr><th>Instrument</th><th>Share code</th><th class="n">TER %</th><th>Prices</th></tr></thead><tbody>` + names.map(n => { const m = S.inst[n] || {}, a = seriesOf(n); return `<tr data-n="${esc(n)}"><td>${esc(short(n))}</td><td><input data-f="ticker" value="${esc(m.ticker || '')}" style="width:8em"></td><td class="n"><input data-f="ter" inputmode="decimal" value="${m.ter != null ? (m.ter * 100).toFixed(2) : ''}" style="width:5em;text-align:end"></td><td class="mute small">${a.length ? `${a.length} days to ${esc(fmtDate(a[a.length - 1][0]))}` : 'none yet'}</td></tr>`; }).join('') + '</tbody>';
  if (document.activeElement !== $('#s-idle')) $('#s-idle').value = S.settings.idle || 200;
  if (document.activeElement !== $('#s-idled')) $('#s-idled').value = S.settings.idleDays || 14;
  const k = Object.keys(S.cpi).sort();
  const latestPx = Object.values(S.pxMeta).map(m => m.updated).filter(Boolean).sort().pop();
  $('#s-cpi').textContent = `${k.length ? `Stats SA CPI to ${k[k.length - 1]}.` : 'No inflation data yet.'} ${Object.keys(S.px).length} price series loaded${latestPx ? `, last updated ${fmtDate(latestPx)}` : ''}${S.fx ? `; exchange rates ${['USD', 'GBP', 'EUR'].filter(c => S.fx[c + 'ZAR']).map(c => `${c} R${S.fx[c + 'ZAR']}`).join(', ')} (${fmtDate(S.fx.at)})` : ''}. ${window.PC_LOCAL ? 'Prices and the dollar rate update every weekday evening from your GitHub repository.' : 'Prices, inflation and the dollar rate are updated weekly.'}`;
  $('#s-cpiadd').hidden = !window.PC_LOCAL;
}
$('#s-acc').addEventListener('change', async e => {
  const tr = e.target.closest('tr[data-id]'), f = e.target.dataset.f; if (!tr || !f) return;
  const a = S.accounts[tr.dataset.id]; let v = e.target.value;
  if (f === 'fx') { v = EQ.parseNum(v); if (!(v > 0)) v = 1; }
  a[f] = v; await put('accounts/' + a.id, a); refresh();
});
$('#s-inst').addEventListener('change', async e => {
  const tr = e.target.closest('tr[data-n]'), f = e.target.dataset.f; if (!tr || !f) return;
  const n = tr.dataset.n, m = S.inst[n] = { ...(S.inst[n] || {}) };
  if (f === 'ticker') m.ticker = e.target.value.trim().toUpperCase(); else { const v = EQ.parseNum(e.target.value); m.ter = isNaN(v) ? null : v / 100; }
  m.user = true;
  await put('market/instruments', { map: S.inst }); refresh();
});
$('#op-add').addEventListener('click', async () => {
  const id = $('#op-acct').value, inst = $('#op-inst').value.trim(), ts = $('#op-date').value, qty = EQ.parseNum($('#op-qty').value), cost = EQ.parseNum($('#op-cost').value);
  if (!S.accounts[id] || !inst || !ts || !(qty > 0) || !(cost > 0)) return;
  const a = S.accounts[id]; a.open = (a.open || []).concat([{ inst, ts, qty, cost }]); await put('accounts/' + id, a);
  for (const x of ['#op-inst', '#op-qty', '#op-cost']) $(x).value = ''; refresh();
});
$('#s-open').addEventListener('click', async e => { const b = e.target.closest('[data-op]'); if (!b) return; const [id, i] = b.dataset.op.split('|'); const a = S.accounts[id]; a.open.splice(+i, 1); await put('accounts/' + id, a); refresh(); });
for (const [sel, key] of [['#s-idle', 'idle'], ['#s-idled', 'idleDays']]) $(sel).addEventListener('change', async () => { S.settings[key] = EQ.parseNum($(sel).value); await saveSettings(); refresh(); });
$('#s-dl').addEventListener('click', async () => {
  const dl = await claude.use('downloads'); if (!dl) { $('#s-msg').textContent = 'Downloads aren\'t available here.'; return; }
  const data = JSON.stringify({ exported: new Date().toISOString(), accounts: S.accounts, months: S.months, imports: S.imports, prices: S.prices, plans: S.plans, alerts: S.alerts, notes: S.notes, settings: S.settings, instruments: S.inst }, null, 1);
  try { await dl.save({ filename: `Portfolio companion backup ${todayStr()}.json`, data: new Blob([data], { type: 'application/json' }) }); S.settings.lastBackup = todayStr(); saveSettings(); $('#s-msg').textContent = 'Backup saved.'; } catch { $('#s-msg').textContent = 'Download cancelled.'; }
});
$('#cpi-add').addEventListener('click', async () => {
  const m = $('#cpi-m').value, v = EQ.parseNum($('#cpi-v').value);
  if (!/^\d{4}-\d{2}$/.test(m) || !(v > 50 && v < 500)) { $('#s-msg').textContent = 'Enter a month and an index like 109.2.'; return; }
  const db = await claude.use('db'), cur = await db.doc('market/cpi').get();
  const doc = cur.exists ? { ...cur.data() } : { series: {} };
  doc.series = { ...(doc.series || {}), [m]: v }; doc.label = new Date(m + '-15').toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }); doc.updated = todayStr();
  await put('market/cpi', doc); S.cpi = { ...S.cpi, [m]: v }; S.cpiMeta = { ...(S.cpiMeta || {}), label: doc.label };
  $('#cpi-v').value = ''; refresh();
});
$('#s-restore').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const b = JSON.parse(await f.text()); const docs = {};
    for (const [col, obj] of [['accounts', b.accounts], ['months', b.months], ['imports', b.imports], ['plans', b.plans], ['alerts', b.alerts], ['notes', b.notes]]) for (const [id, v] of Object.entries(obj || {})) docs[col + '/' + id] = v;
    for (const p of Object.values(b.prices || {})) docs['prices/p_' + slug(p.acct + '_' + p.inst)] = p;
    if (b.settings) docs['settings/main'] = b.settings;
    if (b.instruments && Object.values(b.instruments).some(x => x.user)) docs['market/instruments'] = { map: Object.fromEntries(Object.entries(b.instruments).filter(([, x]) => x.user)) };
    const n = Object.keys(b.months || {}).reduce((s, k) => s + ((b.months[k].txns || []).length), 0);
    if (!Object.keys(docs).length) throw new Error('empty');
    const db = await claude.use('db'); if (db.importAll) await db.importAll(docs); else for (const [k, v] of Object.entries(docs)) await put(k, v);
    $('#s-msg').textContent = `Restored ${n} transactions. Reloading…`; setTimeout(() => location.reload(), 800);
  } catch (err) { $('#s-msg').textContent = 'That file isn\'t a Portfolio companion backup.'; }
});
$('#s-wipe').addEventListener('click', () => { $('#s-confirm').hidden = false; });
$('#s-wipe-no').addEventListener('click', () => { $('#s-confirm').hidden = true; });
$('#s-wipe-yes').addEventListener('click', async () => {
  $('#s-wipe-yes').disabled = true;
  for (const [col, obj] of [['months', S.months], ['imports', S.imports], ['accounts', S.accounts], ['plans', S.plans], ['alerts', S.alerts], ['notes', S.notes]]) for (const id of Object.keys(obj)) await del(col + '/' + id);
  for (const p of Object.values(S.prices)) await del('prices/p_' + slug(p.acct + '_' + p.inst));
  await del('settings/main');
  Object.assign(S, { months: {}, imports: {}, accounts: {}, prices: {}, plans: {}, alerts: {}, notes: {}, settings: {} });
  $('#s-confirm').hidden = true; $('#s-wipe-yes').disabled = false; refresh(); show('import');
});
async function initExtras() {
  await matchPlanBuys(); refresh();
  const showInstall = () => { if (!window.PC_INSTALL) return; $('#s-install').innerHTML = '<div class="card"><b>Add to your home screen</b><p class="mute small">Opens full-screen like an app and works offline.</p><button id="s-inst-b" class="y">Install app</button></div>'; $('#s-inst-b').addEventListener('click', async () => { const e = window.PC_INSTALL; window.PC_INSTALL = null; e.prompt(); await e.userChoice; $('#s-install').innerHTML = ''; }); };
  if (window.PC_LOCAL) { showInstall(); document.addEventListener('pc-install', showInstall); return; }
  try {
    const d = await claude.use('desktop');
    const st = d && d.install ? await d.install.state() : null;
    if (st === 'available') { $('#s-install').innerHTML = '<div class="card"><b>Install as a desktop app</b><p class="mute small">Opens in its own window from your dock or Start menu.</p><button id="s-inst-b">Install</button></div>'; $('#s-inst-b').addEventListener('click', () => d.install.request()); }
    else if (st === 'installed') $('#s-install').innerHTML = '<p class="mute small">Installed as a desktop app.</p>';
  } catch (e) { }
}

/* ======================= import ======================= */
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(s); });
let xlsxP = null, pdfP = null;
const needXlsx = () => xlsxP || (xlsxP = loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'));
const needPdf = () => pdfP || (pdfP = loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js').then(() => loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js')).then(() => { pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; }));
function csvToAoa(text) {
  const out = []; let row = [], cell = '', q = false; const l0 = text.split('\n')[0];
  const delim = (l0.match(/;/g) || []).length > (l0.match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true; else if (ch === delim) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); out.push(row); row = []; cell = ''; } else if (ch !== '\r') cell += ch; }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
async function readFile(f) {
  const name = f.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    await needPdf();
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), password: $('#pdfpw').value || undefined }).promise; }
    catch (e) { if (e && e.name === 'PasswordException') throw new Error($('#pdfpw').value ? 'wrong PDF password' : 'this PDF needs its password: type it in the PDF password box and choose the file again'); throw e; }
    const pages = []; for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items);
    return { ...EQ.rowsFromText(EQ.textFromPdfItems(pages)), kind: 'pdf' };
  }
  if (name.endsWith('.csv') || name.endsWith('.txt')) { const text = await f.text(); const t = EQ.rowsFromTable(csvToAoa(text)); return t.rows.length ? { ...t, kind: 'csv' } : { ...EQ.rowsFromText(text), kind: 'text' }; }
  await needXlsx();
  const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' });
  return { ...EQ.rowsFromTable(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null })), kind: 'xlsx' };
}
async function handleFiles(files) {
  if (!files.length) return; $('#pv-msg').textContent = '';
  const parts = [];
  for (const f of files) { try { parts.push({ name: f.name, ...(await readFile(f)) }); } catch (e) { parts.push({ name: f.name, rows: [], bad: [], error: String(e.message || e) }); } }
  startPreview(parts, files.length === 1 ? files[0].name : files.length + ' files');
}
$('#files').addEventListener('change', e => { handleFiles([...e.target.files]); e.target.value = ''; });
const dz = $('#drop');
dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
dz.addEventListener('dragleave', () => dz.classList.remove('over'));
dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); handleFiles([...e.dataTransfer.files]); });
$('#readpaste').addEventListener('click', () => { const text = $('#paste').value; if (!text.trim()) return; startPreview([{ name: 'Pasted text', kind: 'paste', ...EQ.rowsFromText(text) }], 'Pasted text'); });
function startPreview(parts, label) {
  const refs = new Set(parts.flatMap(p => p.rows.map(r => (r.d.match(/^EE-\d+/) || [])[0]).filter(Boolean)));
  const dig = x => String(x || '').replace(/\D/g, ''), refD = new Set([...refs].map(dig));
  const match = Object.values(S.accounts).find(a => a.ref && refD.has(dig(a.ref)));
  if (match) $('#im-acct').value = match.id;
  preview = { parts, label, refs: [...refs] };
  buildPreview(); $('#pv').hidden = false; $('#pv').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function buildPreview() {
  const p = preview; if (!p) return;
  p.acct = $('#im-acct').value;
  setCur(p.acct);
  const existing = allTx().filter(t => t.acct === p.acct);
  let rows = [], bal = [], checks = [], bad = [], errors = [];
  for (const part of p.parts) {
    if (part.error) { errors.push(`${part.name}: ${part.error}`); continue; }
    const sep = EQ.separateBalances(part.rows);
    const marked = EQ.markDuplicates(p.acct, sep.tx, existing.concat(rows.filter(r => r.status !== 'dup').map(r => ({ ts: r.ts, d: r.d, a: r.a }))));
    rows = rows.concat(marked.map(r => ({ ...r, file: part.name, use: r.status === 'new', c: EQ.classify(r.d, r.a) })));
    bal = bal.concat(sep.bal); if (sep.check) checks.push({ name: part.name, ...sep.check });
    bad = bad.concat(part.bad.map(b => `${part.name}: ${b}`));
    if (!part.rows.length) errors.push(`${part.name}: no transactions found${part.kind === 'pdf' ? ' (if this is a scanned PDF, use copy & paste instead)' : ''}`);
  }
  rows.sort((a, b) => a.ts < b.ts ? 1 : -1);
  p.rows = rows; p.bal = bal; p.checks = checks;
  const n = k => rows.filter(r => r.status === k).length, nOther = rows.filter(r => r.c.t === 'other').length;
  $('#pv-title').textContent = `Review: ${p.label}`;
  $('#pv-chips').innerHTML = `<span>${n('new')} new</span><span>${n('dup')} already saved, will be skipped</span>${n('maybe') ? `<span style="background:var(--warn)">${n('maybe')} possible duplicate${n('maybe') > 1 ? 's' : ''}: unticked, check them</span>` : ''}${nOther ? `<span>${nOther} not recognised</span>` : ''}`;
  let notes = '';
  if (!S.accounts[p.acct]) notes += `<div class="note">Choose or add the account these transactions belong to.${p.refs.length ? ` This file mentions ${esc(p.refs.join(', '))}.` : ''}</div>`;
  for (const c of checks) notes += `<div class="note" style="background:var(--soft)">${c.ok ? '✓ ' : ''}<b>${esc(c.name)}</b>: opening balance ${R(c.bf)} + transactions ${R(c.sum)} ${c.ok ? '= closing balance' : '≠ closing balance'} ${R(c.cf)}${c.ok ? '. Nothing is missing from the file.' : `. Off by ${R(c.diff)}: some lines may not have been read.`}</div>`;
  for (const e of errors) notes += `<div class="note">${esc(e)}</div>`;
  if (bad.length) notes += `<details class="note"><summary>${bad.length} line${bad.length > 1 ? 's' : ''} couldn't be read as a transaction</summary><pre class="small" style="white-space:pre-wrap">${esc(bad.slice(0, 50).join('\n'))}</pre></details>`;
  $('#pv-notes').innerHTML = notes;
  renderPreviewTable();
}
function renderPreviewTable() {
  const p = preview, hide = $('#pv-hide').checked; setCur(p.acct);
  const rows = p.rows.map((r, i) => ({ r, i })).filter(x => !(hide && x.r.status === 'dup'));
  $('#pv-table').innerHTML = `<thead><tr><th>Save</th><th>Date</th><th>Description</th><th>Type</th><th class="n">Amount</th><th>Status</th></tr></thead><tbody>` +
    rows.map(({ r, i }) => `<tr class="${r.status}"><td><input type="checkbox" data-i="${i}" ${r.use ? 'checked' : ''} ${r.status === 'dup' ? 'disabled' : ''} style="min-height:0;width:20px;height:20px" aria-label="Save this transaction"></td><td style="white-space:nowrap">${esc(r.ts.replace('T', ' ').slice(0, 16))}</td><td>${esc(r.d)}</td><td>${typeTag(r.c)}</td><td class="n">${R(r.a)}</td><td class="small">${r.status === 'dup' ? 'Already saved' : r.status === 'maybe' ? `Looks like: ${esc(r.near)}` : 'New'}</td></tr>`).join('') + '</tbody>';
  updateSave();
}
function updateSave() { const n = preview.rows.filter(r => r.use).length; $('#pv-save').textContent = n ? `Save ${n} transaction${n > 1 ? 's' : ''}` : 'Nothing new to save'; $('#pv-save').disabled = !n || !S.accounts[preview.acct]; }
$('#pv-table').addEventListener('change', e => { const c = e.target.closest('[data-i]'); if (!c) return; preview.rows[+c.dataset.i].use = c.checked; updateSave(); });
$('#pv-hide').addEventListener('change', renderPreviewTable);
$('#pv-cancel').addEventListener('click', () => { preview = null; $('#pv').hidden = true; });
$('#pv-save').addEventListener('click', async () => {
  const p = preview; if (!p || !S.accounts[p.acct]) return;
  const btn = $('#pv-save'); btn.disabled = true; btn.textContent = 'Saving…';
  const imp = 'i' + uid();
  const add = p.rows.filter(r => r.use).map(r => ({ ts: r.ts, d: r.d, a: r.a, src: r.file === 'Pasted text' ? 'paste' : (r.file.split('.').pop() || '').toLowerCase(), imp }));
  const byM = {}; for (const t of add) (byM[p.acct + '_' + t.ts.slice(0, 7)] = byM[p.acct + '_' + t.ts.slice(0, 7)] || []).push(t);
  try {
    for (const [mid, list] of Object.entries(byM)) { const m = S.months[mid] || { id: mid, acct: p.acct, m: mid.slice(-7), txns: [] }; m.txns = m.txns.concat(list).sort((a, b) => a.ts < b.ts ? -1 : 1); await put('months/' + mid, m); S.months[mid] = m; }
    const acc = S.accounts[p.acct]; acc.bal = acc.bal || [];
    for (const b of p.bal) if (!acc.bal.some(x => x.ts.slice(0, 10) === b.ts.slice(0, 10) && x.kind === b.kind)) acc.bal.push({ ...b, imp });
    if (!acc.ref && p.refs.length === 1) acc.ref = p.refs[0];
    await put('accounts/' + acc.id, acc);
    S.imports[imp] = { id: imp, acct: p.acct, at: new Date().toISOString(), src: p.parts.map(x => x.kind).join(','), label: p.label, n: add.length, months: Object.keys(byM), check: p.checks[0] ? { ok: p.checks.every(c => c.ok), diff: p.checks.reduce((s, c) => s + (c.ok ? 0 : c.diff), 0) } : null };
    await put('imports/' + imp, S.imports[imp]);
    preview = null; $('#pv').hidden = true; $('#paste').value = '';
    refresh(); await matchPlanBuys(); refresh();
    $('#status').textContent = `Saved ${add.length} transactions`; show('overview');
  } catch (e) { console.error(e); $('#pv-msg').textContent = 'Saving failed. Try again.'; btn.disabled = false; updateSave(); }
});

const initialView = location.hash.slice(1);
show(initialView || 'overview');
refresh();
loadAll();
}
