/* Portfolio companion – parsing, de-duplication and analytics engine.
   Pure functions, no DOM. Works in the browser (window.EQ) and in Node (module.exports). */
(function (root) {
  'use strict';
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, '0');
  const ALIAS = { 'weboughtcars holdings ltd': 'WeBuyCars Holdings Ltd' };

  /* ---------- numbers & dates ---------- */
  function parseNum(s) {
    if (typeof s === 'number') return s;
    if (s == null) return NaN;
    let t = String(s).trim().replace(/[−–]/g, '-');
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    t = t.replace(/^(-?)\s*R\s*/i, '$1').replace(/\s/g, '');
    if (t.startsWith('-')) { neg = !neg; t = t.slice(1); }
    if (t.startsWith('R') || t.startsWith('r')) t = t.slice(1);
    // 1,234.56  |  1 234,56  |  1234,56
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) || /^\d+\.\d+$/.test(t) || /^\d+$/.test(t)) t = t.replace(/,/g, '');
    else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
    else return NaN;
    const v = parseFloat(t);
    return neg ? -v : v;
  }

  // Returns {ts:'YYYY-MM-DDTHH:MM:SS' or 'YYYY-MM-DD', rest} or null.  Accepts Date objects too.
  function parseDate(x) {
    if (x instanceof Date && !isNaN(x)) {
      const ts = `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
      const hasT = x.getHours() || x.getMinutes() || x.getSeconds();
      return { ts: hasT ? `${ts}T${pad(x.getHours())}:${pad(x.getMinutes())}:${pad(x.getSeconds())}` : ts, rest: '' };
    }
    if (typeof x === 'number' && x > 20000 && x < 80000) { // Excel serial
      const ms = Math.round((x - 25569) * 86400000);
      const d = new Date(ms);
      return parseDate(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
    }
    const s = String(x || '').trim();
    let m, y, mo, d, rest;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
    else if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{4})/))) { d = +m[1]; mo = MON[m[2].toLowerCase()]; y = +m[3]; }
    else if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})/))) { mo = MON[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; }
    else return null;
    if (!mo || mo > 12 || d > 31 || y < 1990) return null;
    rest = s.slice(m[0].length);
    let ts = `${y}-${pad(mo)}-${pad(d)}`;
    const t = rest.match(/^[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (t) {
      let h = +t[1];
      if (t[4]) { if (/pm/i.test(t[4]) && h < 12) h += 12; if (/am/i.test(t[4]) && h === 12) h = 0; }
      ts += `T${pad(h)}:${t[2]}:${t[3] || '00'}`;
      rest = rest.slice(t[0].length);
    }
    return { ts, rest: rest.trim() };
  }
  const day = ts => ts.slice(0, 10);
  const month = ts => ts.slice(0, 7);
  const secs = ts => { const d = new Date(ts.length > 10 ? ts : ts + 'T12:00:00'); return d.getTime() / 1000; };

  /* ---------- normalising for duplicate checks ---------- */
  function normDesc(s) {
    return String(s || '').toLowerCase()
      .replace(/\s*:\s*(:\s*)+/g, ': ')
      .replace(/\d[\d,]*(\.\d+)?/g, n => String(parseFloat(n.replace(/,/g, ''))))
      .replace(/[^a-z0-9.%@:\-&]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  const keyOf = (acct, t) => `${acct}|${day(t.ts)}|${normDesc(t.d)}|${(+t.a).toFixed(2)}`;

  /* ---------- reading sources into raw rows {ts, d, a} ---------- */
  const isBal = d => /^account balance (brought|carried) forward/i.test(d);

  // aoa: array of arrays (from a spreadsheet or CSV)
  function rowsFromTable(aoa) {
    let h = -1, cD = -1, cT = -1, cA = -1, cDr = -1, cCr = -1;
    for (let i = 0; i < Math.min(aoa.length, 30) && h < 0; i++) {
      const r = (aoa[i] || []).map(c => String(c == null ? '' : c).trim().toLowerCase());
      const fd = r.findIndex(c => c === 'date' || c === 'transaction date' || c === 'date/time');
      const ft = r.findIndex(c => /^(comment|description|details|transaction|narrative)$/.test(c));
      if (fd >= 0 && ft >= 0) {
        h = i; cD = fd; cT = ft;
        cA = r.findIndex(c => /^(debit\/credit|amount|value|amount \(r\)|amount \(zar\))$/.test(c));
        cDr = r.findIndex(c => c === 'debit'); cCr = r.findIndex(c => c === 'credit');
      }
    }
    if (h < 0) { cD = 0; cT = 1; cA = 2; h = -1; }
    const out = [], bad = [];
    for (let i = h + 1; i < aoa.length; i++) {
      const r = aoa[i] || [];
      if (!r.some(c => c != null && String(c).trim() !== '')) continue;
      const pd = parseDate(r[cD]);
      const d = String(r[cT] == null ? '' : r[cT]).trim();
      let a;
      if (cA >= 0) a = parseNum(r[cA]);
      else { const dr = parseNum(r[cDr]), cr = parseNum(r[cCr]); a = (isNaN(cr) ? 0 : Math.abs(cr)) - (isNaN(dr) ? 0 : Math.abs(dr)); }
      if (!pd || !d || isNaN(a)) { bad.push(r.filter(c => c != null).join(' | ')); continue; }
      out.push({ ts: pd.ts, d, a: round2(a) });
    }
    return { rows: out, bad };
  }

  // Find a money amount at the end of a string. Returns {a, before} or null.
  const AMT_RE = /(?:^|\s)(\(?-?\s?R?\s?-?\d{1,3}(?:[ ,]\d{3})*(?:[.,]\d{1,2})?\)?|\(?-?\s?R?\s?-?\d+(?:[.,]\d{1,2})?\)?)\s*$/;
  function tailAmount(s) {
    const m = s.match(AMT_RE);
    if (!m) return null;
    const a = parseNum(m[1]);
    if (isNaN(a)) return null;
    return { a, before: s.slice(0, s.length - m[0].length).trim() };
  }

  // EasyEquities app copy: "* <description><d Mon yyyy><amount>" all run together on one line.
  const GLUED_RE = /^(?:[*•·\-–]\s*)?(.*?)([1-9]\d?)\s(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s(\d{4})\s*((?:-\s?R|R\s?-|-|R)\s?\d[\d\s,]*(?:\.\d{1,2})?)\s*$/i;
  function rowsFromGlued(lines) {
    const out = [];
    for (const line of lines) {
      const m = line.match(GLUED_RE);
      if (!m || !m[1].trim()) return null;
      const a = parseNum(m[5]);
      if (isNaN(a)) return null;
      const mk = (desc, dd) => `${m[4]}-${pad(MON[m[3].slice(0, 3).toLowerCase()])}-${pad(+dd)}`;
      const r = { ts: mk(m[1], m[2]), d: m[1].trim(), a: round2(a) };
      // "…instruction: 10989699424 Nov" could be day 24 or 4 – keep the alternative for later
      if (m[2].length === 2 && /\d$/.test(m[1])) r.alt = { ts: mk(null, m[2][1]), d: (m[1] + m[2][0]).trim() };
      out.push(r);
    }
    // resolve ambiguous days: trade prices carry exactly 2 decimals; otherwise keep date order with neighbours
    for (let i = 0; i < out.length; i++) {
      const r = out[i]; if (!r.alt) continue;
      let useAlt = false;
      const px = s => (s.match(/@\s*[\d,]*\.(\d+)$/) || [])[1];
      if (/^(Bought|Sold)\b/i.test(r.d) && px(r.d) != null) useAlt = px(r.d).length !== 2 && px(r.alt.d) && px(r.alt.d).length === 2;
      else {
        const nb = [out[i - 1], out[i + 1]].filter(Boolean).map(x => x.ts.slice(0, 10));
        const fits = ts => nb.length < 2 || (ts <= nb[0] && ts >= nb[1]) || (ts >= nb[0] && ts <= nb[1]);
        useAlt = !fits(r.ts) && fits(r.alt.ts);
      }
      if (useAlt) { r.ts = r.alt.ts; r.d = r.alt.d; }
      delete r.alt;
    }
    return out;
  }

  // Copied text from the EasyEquities transaction history screen, or text lines pulled out of a PDF.
  function rowsFromText(text) {
    const glLines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.replace(/ /g, ' ').trim()).filter(Boolean);
    const gl = glLines.filter(l => GLUED_RE.test(l) && !parseDate(l.replace(/^[*•·\-–]\s*/, '')));
    if (gl.length && gl.length >= glLines.length * 0.6) {
      const rows = rowsFromGlued(gl);
      if (rows) return { rows, bad: glLines.filter(l => !gl.includes(l) && /\d/.test(l)) };
    }
    return rowsFromLines(text);
  }
  function rowsFromLines(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.replace(/ /g, ' ').trim()).filter(Boolean);
    const out = [], bad = [];
    let cur = null; // record waiting for its description and/or amount
    const flush = () => {
      if (cur && cur.a == null && cur.d) { // amount sat at the end of the description line
        const ta = tailAmount(cur.d);
        if (ta && ta.before && !/[@:]$/.test(ta.before)) { cur.d = ta.before; cur.a = ta.a; }
      }
      if (cur) { if (cur.d && cur.a != null) out.push({ ts: cur.ts, d: cur.d.trim(), a: round2(cur.a) }); else bad.push(cur.raw.join(' ')); } cur = null; };
    for (const line0 of lines) {
      if (/^(date|description|comment|amount|balance|debit|credit|page \d)\b[\s\w/()]*$/i.test(line0)) continue; // column headers / page furniture
      if (line0.includes('\t')) { // table copy: cells separated by tabs
        const cells = line0.split('\t').map(c => c.trim()).filter(c => c !== '');
        const di = cells.findIndex(c => parseDate(c));
        if (di >= 0) {
          flush();
          const pd = parseDate(cells[di]);
          let ts = pd.ts; const rest = cells.filter((_, i) => i !== di);
          if (ts.length === 10 && rest[0] && /^\d{1,2}:\d{2}/.test(rest[0])) { const t = rest.shift().split(':'); ts += `T${pad(+t[0])}:${t[1]}:${pad(+(t[2] || 0))}`; }
          if (pd.rest) rest.unshift(pd.rest);
          const nums = rest.map(c => parseNum(c));
          const ai = nums.findIndex(v => !isNaN(v));
          const desc = rest.filter((c, i) => isNaN(nums[i])).join(' ');
          if (ai >= 0 && desc) { out.push({ ts, d: desc, a: round2(nums[ai]) }); continue; }
          cur = { ts, d: desc, a: ai >= 0 ? nums[ai] : null, raw: [line0] };
          continue;
        }
      }
      const line = line0.replace(/\t+/g, ' ');
      const pd = parseDate(line);
      if (pd) {
        flush();
        cur = { ts: pd.ts, d: '', a: null, raw: [line] };
        let rest = pd.rest;
        if (cur.ts.length === 10) { const t = rest.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*/); if (t) { cur.ts += `T${pad(+t[1])}:${t[2]}:${t[3] || '00'}`; rest = rest.slice(t[0].length); } }
        if (rest) cur.d = rest; // the amount may sit at the end of this line or on the next one; settled at flush
        continue;
      }
      if (!cur) continue; // headers, page furniture
      cur.raw.push(line);
      // a time on its own line right after the date
      if (cur.ts.length === 10 && !cur.d && /^\d{1,2}:\d{2}(:\d{2})?$/.test(line)) { const t = line.split(':'); cur.ts += `T${pad(+t[0])}:${t[1]}:${pad(+(t[2] || 0))}`; continue; }
      const ta = tailAmount(line);
      if (ta && !ta.before) { cur.a = ta.a; if (cur.d) flush(); continue; } // a line holding only the amount
      if (cur.a != null && cur.d) { flush(); continue; }
      cur.d = (cur.d ? cur.d + ' ' : '') + line; // description line (may end in a price, e.g. "@ 276.00")
    }
    flush();
    return { rows: out, bad };
  }

  // PDF: pdf.js text items {str, transform:[..,x,y]} grouped by page → lines of text, left to right.
  function textFromPdfItems(pages) {
    const lines = [];
    for (const items of pages) {
      const rows = [];
      for (const it of items) {
        if (!it.str || !it.str.trim()) continue;
        const x = it.transform[4], y = it.transform[5];
        let row = rows.find(r => Math.abs(r.y - y) < 2.5);
        if (!row) { row = { y, parts: [] }; rows.push(row); }
        row.parts.push({ x, s: it.str });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) lines.push(r.parts.sort((a, b) => a.x - b.x).map(p => p.s.trim()).join('\t'));
    }
    return lines.join('\n');
  }

  // Split balance lines out of raw rows; check the file adds up.
  function separateBalances(rows) {
    const tx = [], bal = [];
    for (const r of rows) {
      if (isBal(r.d)) bal.push({ ts: r.ts, kind: /brought/i.test(r.d) ? 'bf' : 'cf', bal: r.a });
      else tx.push(r);
    }
    let check = null;
    const bf = bal.find(b => b.kind === 'bf'), cf = bal.find(b => b.kind === 'cf');
    if (bf && cf) {
      const sum = tx.reduce((s, r) => s + r.a, 0);
      const diff = round2(bf.bal + sum - cf.bal);
      check = { bf: bf.bal, cf: cf.bal, sum: round2(sum), diff, ok: Math.abs(diff) <= Math.max(0.05, tx.length * 0.0005) };
    }
    return { tx, bal, check };
  }

  /* ---------- duplicate detection ---------- */
  // existing: stored txns for the account. incoming: raw rows. Returns rows with status new|dup|maybe.
  function markDuplicates(acct, incoming, existing) {
    const count = new Map();
    const byDay = new Map();
    for (const t of existing) {
      const k = keyOf(acct, t); count.set(k, (count.get(k) || 0) + 1);
      const dk = day(t.ts); if (!byDay.has(dk)) byDay.set(dk, []); byDay.get(dk).push(t);
    }
    return incoming.map(r => {
      const k = keyOf(acct, r);
      if ((count.get(k) || 0) > 0) { count.set(k, count.get(k) - 1); return { ...r, status: 'dup' }; }
      // near match: same amount, same or neighbouring day, similar wording
      const nd = normDesc(r.d);
      const dd = new Date(day(r.ts) + 'T12:00:00');
      for (const off of [0, -1, 1]) {
        const d2 = new Date(dd.getTime() + off * 86400000);
        const key = `${d2.getFullYear()}-${pad(d2.getMonth() + 1)}-${pad(d2.getDate())}`;
        for (const t of byDay.get(key) || []) {
          if (Math.abs(t.a - r.a) < 0.005 && (off !== 0 || normDesc(t.d) !== nd) && similar(normDesc(t.d), nd) > 0.6)
            return { ...r, status: 'maybe', near: t.d + ' · ' + t.ts.replace('T', ' ') };
        }
      }
      return { ...r, status: 'new' };
    });
  }
  function similar(a, b) { // token overlap
    const A = new Set(a.split(' ')), B = new Set(b.split(' '));
    let n = 0; for (const x of A) if (B.has(x)) n++;
    return n / Math.max(A.size, B.size, 1);
  }

  /* ---------- classification ---------- */
  function cleanInst(s) { s = s.trim(); return ALIAS[s.toLowerCase()] || s; }
  function classify(d, a) {
    let m;
    const s = d.trim();
    if ((m = s.match(/^Bought\s+(.+?)\s+([\d.,]+)\s+@\s+([\d.,]+)$/i))) return { t: 'buy', inst: cleanInst(m[1]), qty: parseNum(m[2]), q: parseNum(m[3]) };
    if ((m = s.match(/^Sold\s+(.+?)\s+([\d.,]+)\s+@\s+([\d.,]+)$/i))) return { t: 'sell', inst: cleanInst(m[1]), qty: parseNum(m[2]), q: parseNum(m[3]) };
    if ((m = s.match(/^(.+?)\s*-\s*Redemption\s*@\s*([\d.,]+)/i))) return { t: 'sell', inst: cleanInst(m[1]), qty: a / (parseNum(m[2]) / 100), q: parseNum(m[2]) };
    if (/^Corporate Action/i.test(s)) return { t: 'info' };
    if ((m = s.match(/^Forex Transfer\s*@\s*([\d.,]+)/i))) return { t: a >= 0 ? 'in' : 'out', sub: 'forex', rate: parseNum(m[1]) };
    if (/^Clearing Services/i.test(s)) return { t: 'fee', sub: 'settlement' };
    if (/^Stamp Duty/i.test(s)) return { t: 'fee', sub: 'stamp' };
    if (/^(SEC Fees?|FINRA)/i.test(s)) return { t: 'fee', sub: 'reg' };
    if (/^(VAT on )?Thrive Fee/i.test(s)) return { t: 'fee', sub: 'thrive' };
    if ((m = s.match(/^(?:Dividend\s+)?(.+?)-\s*Other Income/i))) return { t: 'inc', sub: 'oth', inst: cleanInst(m[1]) };
    if ((m = s.match(/^Broker(?:age)? Commission\s+(.+?)\s+@/i))) return { t: 'fee', sub: 'brokerage', inst: cleanInst(m[1]) };
    if (/^Settlement and administration/i.test(s)) return { t: 'fee', sub: 'settlement' };
    if (/^Investor protection levy/i.test(s)) return { t: 'fee', sub: 'ipl' };
    if (/^Securities transfer tax/i.test(s)) return { t: 'fee', sub: 'stt' };
    if (/^Value Added Tax on costs/i.test(s)) return { t: 'fee', sub: 'vat' };
    if (/brokerage fee discount|fee discount|rebate/i.test(s)) return { t: 'fee', sub: 'discount' };
    if (/^VAT on Platform Fee/i.test(s)) return { t: 'fee', sub: 'platform' };
    if (/^Platform Fee/i.test(s)) return { t: 'fee', sub: 'platform' };
    if (/^VAT on Cash Management Fee/i.test(s)) return { t: 'fee', sub: 'cash' };
    if (/^Cash Management Fee/i.test(s)) return { t: 'fee', sub: 'cash' };
    if (/(custody|admin(istration)? fee|account fee|monthly fee|subscription)/i.test(s) && a <= 0) return { t: 'fee', sub: 'other' };
    if (/currency|fx|forex|exchange fee/i.test(s) && /fee|cost/i.test(s) && a <= 0) return { t: 'fee', sub: 'fx' };
    if ((m = s.match(/^Foreign Dividend Withholding Tax\s+([A-Z0-9.]+)/i))) return { t: 'tax', sub: 'fwht', code: m[1].toUpperCase() };
    if ((m = s.match(/^Dividend Withholding Tax\s+([A-Z0-9.]+)/i))) return { t: 'tax', sub: 'dwt', code: m[1].toUpperCase() };
    if (/withholding tax/i.test(s)) return { t: 'tax', sub: 'dwt' };
    if ((m = s.match(/^(?:Dividend\s+)?(.+?)-\s*Foreign Dividends?\b/i))) return { t: 'inc', sub: 'fdiv', inst: cleanInst(m[1]) };
    if ((m = s.match(/^(?:Dividend\s+)?(.+?)-\s*REIT Distribution/i))) return { t: 'inc', sub: 'reit', inst: cleanInst(m[1]) };
    if ((m = s.match(/^(?:Dividend\s+)?(.+?)-\s*(Securities )?Interest\b/i))) return { t: 'inc', sub: 'int', inst: cleanInst(m[1]) };
    if ((m = s.match(/^(?:Dividend\s+)?(.+?)-\s*(Dividends?|Distribution|Income Distribution)\b/i))) return { t: 'inc', sub: 'div', inst: cleanInst(m[1]) };
    if (/^Interest$/i.test(s) || /^(cash |credit )?interest( on cash| earned)?$/i.test(s)) return { t: 'inc', sub: 'cashint' };
    if (/^(RELEASE )?Reserve(d)? funds/i.test(s)) return { t: 'hold' };
    if ((m = s.match(/^Inter-account transfer (to|from)\s+(.+)$/i))) return { t: m[1].toLowerCase() === 'to' ? 'out' : 'in', to: m[2].trim(), sub: 'inter' };
    if ((m = s.match(/^Transfer (into|to|from)\s+(.+)$/i))) return { t: a < 0 ? 'out' : 'in', to: m[2].trim(), sub: 'transfer' };
    if (/^Starting position/i.test(s)) return { t: 'in', sub: 'opening' };
    if (/^EE-\d+/i.test(s) || /^(deposit|eft|funds? (received|deposited)|instant eft|card deposit)/i.test(s)) return a >= 0 ? { t: 'in', sub: 'deposit' } : { t: 'out', sub: 'withdrawal' };
    if (/withdraw/i.test(s)) return { t: 'out', sub: 'withdrawal' };
    return { t: 'other' };
  }

  const LABEL = {
    brokerage: 'Brokerage commission', settlement: 'Settlement & admin', ipl: 'Investor protection levy', stt: 'Securities transfer tax',
    vat: 'VAT on trading costs', discount: 'Discounts (Thrive etc.)', platform: 'Platform fee (incl. VAT)', cash: 'Cash management fee (incl. VAT)', other: 'Other fees', fx: 'Currency conversion',
    div: 'Local dividends', fdiv: 'Foreign dividends', int: 'Interest distributions', reit: 'REIT distributions', cashint: 'Interest on cash',
    dwt: 'Dividend withholding tax', fwht: 'Foreign withholding tax',
    buy: 'Buy', sell: 'Sell', fee: 'Fee', tax: 'Tax', inc: 'Income', in: 'Money in', out: 'Money out', hold: 'Cash reserved/released', other: 'Unrecognised'
  };
  const TRADE_FEES = new Set(['brokerage', 'settlement', 'ipl', 'stt', 'vat', 'discount', 'stamp', 'reg']);
  Object.assign(LABEL, { stamp: 'Stamp duty (UK)', reg: 'US regulatory fees (SEC, FINRA)', thrive: 'Thrive subscription (incl. VAT)', oth: 'Other fund income', info: 'Corporate action', forex: 'Forex transfer' });

  /* ---------- SA tax years (1 March – end February) ---------- */
  function taxYear(ts) { const y = +ts.slice(0, 4), m = +ts.slice(5, 7); return m >= 3 ? y + 1 : y; } // year in which it ends
  const tyLabel = y => `Mar ${y - 1} – Feb ${y}`;
  function tfsaLimit(ty) { if (ty <= 2017) return 30000; if (ty <= 2020) return 33000; if (ty <= 2026) return 36000; return 46000; }
  const TFSA_LIFETIME = 500000;
  function cgtExclusion(ty) { return ty >= 2027 ? 50000 : 40000; }
  const INTEREST_EXEMPT_UNDER65 = 23800, INTEREST_EXEMPT_65 = 34500;

  /* ---------- XIRR ---------- */
  function xirr(flows) { // [{t: seconds, v}] investor perspective: money in negative
    if (flows.length < 2) return null;
    if (!flows.some(f => f.v < 0) || !flows.some(f => f.v > 0)) return null;
    const t0 = Math.min(...flows.map(f => f.t));
    const yrs = flows.map(f => ({ y: (f.t - t0) / 31557600, v: f.v }));
    const npv = r => yrs.reduce((s, f) => s + f.v / Math.pow(1 + r, f.y), 0);
    let lo = -0.9999, hi = 10;
    let flo = npv(lo), fhi = npv(hi);
    if (flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2, f = npv(mid);
      if (Math.abs(f) < 1e-7) return mid;
      if (f * flo < 0) { hi = mid; } else { lo = mid; flo = f; }
    }
    return (lo + hi) / 2;
  }

  /* ---------- analytics ---------- */
  // txns: [{acct, ts, d, a}], accounts: {id: {name, kind, ccy, fx, bal:[{ts,kind,bal}]}}, prices: {acct|inst: {p, at}}, cpi: {'YYYY-MM': index}
  function analyse(txns, accounts, prices, cpi, today, opts) {
    opts = opts || {};
    today = today || new Date();
    const todayTs = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const rows = txns.map((t, i) => ({ ...t, i, c: classify(t.d, t.a) })).sort((x, y) => x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : x.i - y.i);
    const fx = id => (accounts[id] && +accounts[id].fx) || 1;

    // attach trade costs to their buy/sell (same account, same second, else nearest on the same day within 2 minutes)
    const trades = rows.filter(r => r.c.t === 'buy' || r.c.t === 'sell');
    for (const r of rows) {
      if (r.c.t !== 'fee' || !TRADE_FEES.has(r.c.sub)) continue;
      let best = null, bd = 1e9;
      for (const tr of trades) {
        if (tr.acct !== r.acct || day(tr.ts) !== day(r.ts)) continue;
        if (r.c.inst && tr.c.inst !== r.c.inst) continue;
        const dist = Math.abs(secs(tr.ts) - secs(r.ts));
        if (dist < bd) { bd = dist; best = tr; }
      }
      if (best && (bd <= 120 || r.ts.length === 10)) { r.trade = best; (best.costs = best.costs || []).push(r); r.c.inst = r.c.inst || best.c.inst; }
    }
    // name the instrument behind each withholding-tax code from the income paid the same day
    const codeName = {};
    for (const r of rows) {
      if (r.c.t !== 'tax' || !r.c.code) continue;
      const cands = rows.filter(x => x.acct === r.acct && x.c.t === 'inc' && x.c.inst && day(x.ts) === day(r.ts));
      if (cands.length === 1) codeName[r.c.code] = cands[0].c.inst;
      else if (cands.length) {
        // pick the income row closest in time before it
        let b = null, bd = 1e9;
        for (const x of cands) { const dd = secs(r.ts) - secs(x.ts); if (dd >= -5 && dd < bd) { bd = dd; b = x; } }
        if (b && !codeName[r.c.code]) codeName[r.c.code] = b.c.inst;
      }
    }
    for (const r of rows) if (r.c.t === 'tax' && r.c.code) r.c.inst = codeName[r.c.code] || r.c.code;

    // positions (weighted average cost, costs included in base cost)
    const pos = {}; const realised = []; const gaps = new Set();
    const P = (acct, inst) => { const k = acct + '|' + inst; return pos[k] || (pos[k] = { acct, inst, qty: 0, cost: 0, bought: 0, lastPx: null, lastTs: null, income: 0, tax: 0, fees: 0, incomplete: false }); };
    for (const r of rows) {
      const c = r.c;
      if (c.t === 'buy') {
        const p = P(r.acct, c.inst); const costs = (r.costs || []).reduce((s, x) => s + x.a, 0);
        p.qty += c.qty; p.cost += -r.a - costs; p.bought += -r.a; p.fees += -costs;
        p.lastPx = -r.a / c.qty; p.lastTs = r.ts;
      } else if (c.t === 'sell') {
        const p = P(r.acct, c.inst); const costs = (r.costs || []).reduce((s, x) => s + x.a, 0);
        const proceeds = r.a + costs; p.fees += -costs;
        p.lastPx = r.a / c.qty; p.lastTs = r.ts;
        if (p.qty + 1e-6 >= c.qty) {
          const base = p.qty > 0 ? p.cost * (c.qty / p.qty) : 0;
          realised.push({ acct: r.acct, inst: c.inst, ts: r.ts, qty: c.qty, proceeds: round2(proceeds), base: round2(base), gain: round2(proceeds - base), ty: taxYear(r.ts), known: true });
          p.qty -= c.qty; p.cost -= base; if (p.qty < 1e-6) { p.qty = 0; p.cost = 0; }
        } else {
          gaps.add(r.acct + '|' + c.inst); p.incomplete = true;
          const known = p.qty;
          const base = p.cost;
          realised.push({ acct: r.acct, inst: c.inst, ts: r.ts, qty: c.qty, proceeds: round2(proceeds), base: round2(base), gain: null, ty: taxYear(r.ts), known: false, missingQty: c.qty - known });
          p.qty = 0; p.cost = 0;
        }
      } else if (c.t === 'inc' && c.inst) { P(r.acct, c.inst).income += r.a; }
      else if (c.t === 'tax' && c.inst) { const k = r.acct + '|' + c.inst; if (pos[k]) pos[k].tax += -r.a; }
      else if (c.t === 'fee' && c.inst && !r.trade) { P(r.acct, c.inst).fees += -r.a; }
    }

    // cash per account. Each balance line (brought/carried forward) pins the cash balance; the latest one wins.
    // The balance implied before the first known transaction is treated as money already there (opening).
    const cash = {}, firstTs = {}, opening = {};
    for (const id of new Set(rows.map(r => r.acct).concat(Object.keys(accounts)))) {
      const mine = rows.filter(r => r.acct === id);
      const bals = ((accounts[id] && accounts[id].bal) || []).slice().sort((a, b) => a.ts < b.ts ? -1 : 1);
      const total = mine.reduce((s, r) => s + r.a, 0);
      let open = 0;
      const anchor = bals[bals.length - 1];
      if (anchor) {
        const d = anchor.ts.slice(0, 10);
        const before = mine.filter(r => anchor.kind === 'bf' ? r.ts.slice(0, 10) < d : r.ts.slice(0, 10) <= d).reduce((s, r) => s + r.a, 0);
        open = anchor.bal - before;
      }
      const firstBf = bals.find(b => b.kind === 'bf');
      firstTs[id] = mine[0] ? (firstBf && firstBf.ts < mine[0].ts ? firstBf.ts : mine[0].ts) : (firstBf ? firstBf.ts : null);
      opening[id] = Math.abs(open) < 0.05 ? 0 : round2(open);
      cash[id] = round2(opening[id] + total);
    }

    // holdings valuation
    const holdings = Object.values(pos).filter(p => p.qty > 1e-6).map(p => {
      const pr = prices[p.acct + '|' + p.inst];
      const mk = opts.mkt ? opts.mkt(p.inst) : null;
      let price = p.lastPx, priceAt = p.lastTs, src = 'trade';
      if (mk && mk.p > 0 && (!priceAt || mk.at >= priceAt.slice(0, 10))) { price = mk.p; priceAt = mk.at; src = 'market'; }
      if (pr && pr.p > 0 && (src === 'trade' || pr.at >= priceAt)) { price = pr.p; priceAt = pr.at; src = 'manual'; }
      const value = p.qty * (price || 0);
      return { ...p, cost: round2(p.cost), avg: p.qty ? p.cost / p.qty : 0, price, priceAt, src, estimated: src === 'trade', value: round2(value), gain: round2(value - p.cost), gainPct: p.cost > 0 ? (value - p.cost) / p.cost : null };
    }).sort((a, b) => b.value - a.value);
    const closed = Object.values(pos).filter(p => p.qty <= 1e-6);

    // CPI helpers
    const cpiKeys = Object.keys(cpi || {}).sort();
    const cpiLast = cpiKeys.length ? cpiKeys[cpiKeys.length - 1] : null;
    const cpiAt = ts => { if (!cpiKeys.length) return null; const m = month(ts); if (cpi[m]) return cpi[m]; if (m > cpiLast) return cpi[cpiLast]; const k = cpiKeys.filter(x => x <= m).pop(); return k ? cpi[k] : null; };
    const inflator = ts => { const a = cpiAt(ts); return a && cpiLast ? cpi[cpiLast] / a : null; };

    // flows (investor perspective), per account and in total (ZAR via fx)
    const flowsBy = {}; const contrib = {};
    const addFlow = (id, ts, v, zar) => { (flowsBy[id] = flowsBy[id] || []).push({ ts, v, zar }); };
    for (const id of Object.keys(cash)) if (opening[id] && firstTs[id]) addFlow(id, firstTs[id], -opening[id]);
    for (const r of rows) if (r.c.t === 'in' || r.c.t === 'out') { addFlow(r.acct, r.ts, -r.a, r.c.sub === 'forex' && r.c.rate ? -r.a * r.c.rate : null); }

    const summary = {};
    const accIds = Object.keys(cash);
    for (const id of accIds) {
      const hv = holdings.filter(h => h.acct === id).reduce((s, h) => s + h.value, 0);
      const value = round2(hv + cash[id]);
      const flows = flowsBy[id] || [];
      const inflow = -flows.filter(f => f.v < 0).reduce((s, f) => s + f.v, 0);
      const outflow = flows.filter(f => f.v > 0).reduce((s, f) => s + f.v, 0);
      const fl = flows.map(f => ({ t: secs(f.ts), v: f.v })).concat([{ t: secs(todayTs + 'T12:00:00'), v: value }]);
      const irr = xirr(fl);
      let realIrr = null, realIn = null;
      if (cpiLast) {
        realIrr = xirr(flows.map(f => ({ t: secs(f.ts), v: f.v * (inflator(f.ts) || 1) })).concat([{ t: secs(todayTs + 'T12:00:00'), v: value }]));
        realIn = flows.reduce((s, f) => s - f.v * (inflator(f.ts) || 1), 0);
      }
      summary[id] = { value, holdings: round2(hv), cash: cash[id], inflow: round2(inflow), outflow: round2(outflow), net: round2(inflow - outflow), gain: round2(value - (inflow - outflow)), irr, realIrr, realNet: realIn == null ? null : round2(realIn), start: firstTs[id], incomplete: [...gaps].some(g => g.startsWith(id + '|')) };
    }
    // total in rand
    const allFlows = []; let totVal = 0;
    for (const id of accIds) { totVal += summary[id].value * fx(id); for (const f of flowsBy[id] || []) allFlows.push({ ts: f.ts, v: f.zar != null ? f.zar : f.v * fx(id) }); }
    const tIn = -allFlows.filter(f => f.v < 0).reduce((s, f) => s + f.v, 0), tOut = allFlows.filter(f => f.v > 0).reduce((s, f) => s + f.v, 0);
    const tFl = allFlows.map(f => ({ t: secs(f.ts), v: f.v })).concat([{ t: secs(todayTs + 'T12:00:00'), v: totVal }]);
    const start = allFlows.length ? allFlows.map(f => f.ts).sort()[0] : null;
    const total = {
      value: round2(totVal), inflow: round2(tIn), outflow: round2(tOut), net: round2(tIn - tOut), gain: round2(totVal - (tIn - tOut)),
      irr: xirr(tFl), start,
      realIrr: cpiLast ? xirr(allFlows.map(f => ({ t: secs(f.ts), v: f.v * (inflator(f.ts) || 1) })).concat([{ t: secs(todayTs + 'T12:00:00'), v: totVal }])) : null,
      realNet: cpiLast ? round2(allFlows.reduce((s, f) => s - f.v * (inflator(f.ts) || 1), 0)) : null,
      cpiFrom: start ? cpiAt(start) : null, cpiTo: cpiLast ? cpi[cpiLast] : null, cpiLast,
      incomplete: gaps.size > 0, gaps: [...gaps]
    };
    if (total.cpiFrom && total.cpiTo && start) {
      const yrs = (secs(todayTs + 'T12:00:00') - secs(start)) / 31557600;
      total.inflationTotal = total.cpiTo / total.cpiFrom - 1;
      total.inflationPa = yrs > 0.08 ? Math.pow(total.cpiTo / total.cpiFrom, 1 / Math.max(yrs, 1)) - 1 : null;
    }

    // fees, income, taxes – totals, by tax year, by month
    const fees = {}, income = {}, taxes = {}, byTy = {}, byMonth = {};
    const TY = y => byTy[y] || (byTy[y] = { ty: y, fees: 0, feeBy: {}, income: 0, incBy: {}, taxes: 0, taxBy: {}, gains: 0, gainsUnknown: 0, tfsaIn: 0, bought: 0, interestTaxable: 0, foreignDiv: 0, reit: 0, localDiv: 0 });
    const MO = m => byMonth[m] || (byMonth[m] = { m, fees: 0, income: 0, taxes: 0, in: 0, out: 0, bought: 0, sold: 0 });
    let bought = 0, sold = 0;
    for (const r of rows) {
      const c = r.c, ty = TY(taxYear(r.ts)), mo = MO(month(r.ts)), f = fx(r.acct);
      const acc = accounts[r.acct] || {};
      const tfsa = acc.kind === 'tfsa', foreign = acc.ccy && acc.ccy !== 'ZAR';
      const sub = foreign && c.t === 'tax' && c.sub === 'dwt' ? 'fwht' : foreign && c.t === 'inc' && c.sub === 'div' ? 'fdiv' : c.sub;
      if (c.t === 'fee') { const v = -r.a * f; fees[c.sub] = (fees[c.sub] || 0) + v; ty.fees += v; ty.feeBy[c.sub] = (ty.feeBy[c.sub] || 0) + v; mo.fees += v; }
      else if (c.t === 'inc') {
        const v = r.a * f; income[sub] = (income[sub] || 0) + v; ty.income += v; ty.incBy[sub] = (ty.incBy[sub] || 0) + v; mo.income += v;
        if (!tfsa) { if (sub === 'int' || sub === 'cashint') ty.interestTaxable += v; if (sub === 'fdiv') ty.foreignDiv += v; if (sub === 'reit') ty.reit += v; if (sub === 'div') ty.localDiv += v; }
      }
      else if (c.t === 'tax') { const v = -r.a * f; taxes[sub] = (taxes[sub] || 0) + v; ty.taxes += v; ty.taxBy[sub] = (ty.taxBy[sub] || 0) + v; mo.taxes += v; }
      else if (c.t === 'buy') { bought += -r.a * f; ty.bought += -r.a * f; mo.bought += -r.a * f; }
      else if (c.t === 'sell') { sold += r.a * f; mo.sold += r.a * f; }
      else if (c.t === 'in') { mo.in += r.a * f; if (tfsa) ty.tfsaIn += r.a * f; }
      else if (c.t === 'out') { mo.out += -r.a * f; }
    }
    for (const g of realised) {
      const acc = accounts[g.acct] || {};
      if (acc.kind === 'tfsa') continue;
      const ty = TY(g.ty);
      if (g.known) ty.gains += g.gain * fx(g.acct); else ty.gainsUnknown += 1;
    }
    // TFSA contributions: from a TFSA account's own money-in, or inferred from transfers to TFSA out of other accounts
    const tfsaIds = accIds.filter(id => (accounts[id] || {}).kind === 'tfsa');
    const tfsaHasData = tfsaIds.some(id => rows.some(r => r.acct === id));
    const tfsaInferred = {};
    for (const r of rows) if (r.c.t === 'out' && /tfsa/i.test(r.c.to || '')) { const y = taxYear(r.ts); tfsaInferred[y] = (tfsaInferred[y] || 0) - r.a * fx(r.acct); }
    const tfsa = { fromAccount: tfsaHasData, years: {} };
    for (const y of new Set(Object.keys(byTy).concat(Object.keys(tfsaInferred)))) {
      const v = tfsaHasData ? (byTy[y] ? byTy[y].tfsaIn : 0) : (tfsaInferred[y] || 0);
      if (v) tfsa.years[y] = { ty: +y, contrib: round2(v), limit: tfsaLimit(+y) };
    }
    tfsa.lifetime = round2(Object.values(tfsa.years).reduce((s, x) => s + x.contrib, 0));

    const unknown = rows.filter(r => r.c.t === 'other');
    return {
      rows, holdings, closed, realised, summary, total, fees, income, taxes, flows: allFlows, flowsBy, opening,
      feeTotal: round2(Object.values(fees).reduce((s, v) => s + v, 0)), incomeTotal: round2(Object.values(income).reduce((s, v) => s + v, 0)), taxTotal: round2(Object.values(taxes).reduce((s, v) => s + v, 0)),
      bought: round2(bought), sold: round2(sold), byTy, byMonth, tfsa, unknown, codeName, todayTs
    };
  }

  function round2(x) { return Math.round((+x + Number.EPSILON) * 100) / 100; }

  /* ================= Stage 1: prices, decisions, scores ================= */
  const addDays = (d, n) => { const x = new Date(d.slice(0, 10) + 'T12:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  const daysBetween = (a, b) => Math.round((new Date(b.slice(0, 10) + 'T12:00:00') - new Date(a.slice(0, 10) + 'T12:00:00')) / 86400000);

  // series: {'YYYY-MM-DD': close in rand} → sorted [[day, close]]
  function seriesArr(series) { return Object.keys(series || {}).sort().map(k => [k, +series[k]]).filter(x => x[1] > 0); }
  function closeOn(arr, d) { // last close on or before d
    let lo = 0, hi = arr.length - 1, ans = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m][0] <= d) { ans = arr[m]; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  const closesBetween = (arr, a, b) => arr.filter(x => x[0] >= a && x[0] <= b);

  // Put each money-in/out on the same dates into a benchmark. flows: [{ts, v}] investor view (money in negative).
  function benchmark(flows, arr, todayTs) {
    if (!arr.length || !flows.length) return null;
    let units = 0, approx = false;
    const fl = [];
    for (const f of flows.slice().sort((a, b) => a.ts < b.ts ? -1 : 1)) {
      let c = closeOn(arr, f.ts.slice(0, 10));
      if (!c) { c = arr[0]; approx = true; }
      units += -f.v / c[1];
      fl.push({ t: secs(f.ts), v: f.v });
    }
    const last = arr[arr.length - 1];
    const value = units * last[1];
    fl.push({ t: secs(todayTs + 'T12:00:00'), v: value });
    return { value: round2(value), irr: xirr(fl), approx, from: arr[0][0], to: last[0] };
  }

  // How well each buy was timed against that month's closing prices.
  function buyScores(trades, arr) {
    const out = [];
    for (const t of trades) {
      const d = t.ts.slice(0, 10), px = Math.abs(t.a) / t.c.qty;
      const mon = closesBetween(arr, d.slice(0, 7) + '-01', d.slice(0, 7) + '-31');
      const win = closesBetween(arr, addDays(d, -15), addDays(d, 15));
      const row = { ts: t.ts, px, amount: Math.abs(t.a), qty: t.c.qty, pos: null, vsAvg: null, n: mon.length };
      if (mon.length >= 5) {
        const lo = Math.min(...mon.map(x => x[1])), hi = Math.max(...mon.map(x => x[1]));
        row.lo = lo; row.hi = hi; row.pos = hi > lo ? Math.min(1, Math.max(0, (px - lo) / (hi - lo))) : 0.5;
      }
      if (win.length >= 5) { const avg = win.reduce((s, x) => s + x[1], 0) / win.length; row.vsAvg = px / avg - 1; }
      out.push(row);
    }
    return out;
  }
  // Your average price paid vs the plain average closing price over the same period.
  function avgVsMarket(buys, arr) {
    if (!arr.length) return null;
    buys = buys.filter(b => b.ts.slice(0, 10) >= arr[0][0] && b.ts.slice(0, 10) <= arr[arr.length - 1][0]);
    if (!buys.length) return null;
    const first = buys[0].ts.slice(0, 10), last = buys[buys.length - 1].ts.slice(0, 10);
    const span = closesBetween(arr, first, arr[arr.length - 1][0]);
    if (span.length < 5) return null;
    const amt = buys.reduce((s, b) => s + Math.abs(b.a), 0), qty = buys.reduce((s, b) => s + b.c.qty, 0);
    const yours = amt / qty, mkt = span.reduce((s, x) => s + x[1], 0) / span.length;
    return { yours, mkt, diff: yours / mkt - 1, from: first, to: span[span.length - 1][0] };
  }

  // Trim calculator (Option A): sell cash equal to pct of the profit.
  function trimCalc({ qty, cost, price, pct, costRate, tfsa }) {
    const value = qty * price, profit = value - cost;
    if (!(profit > 0) || !(price > 0)) return { profit, none: true };
    const sellAmt = profit * pct;
    const units = Math.floor(sellAmt / price * 10000) / 10000;
    const gross = units * price;
    const costs = gross * (costRate || 0);
    const base = qty > 0 ? cost * (units / qty) : 0;
    const gain = gross - costs - base;
    const aQty = qty - units, aCost = cost - base, aValue = aQty * price;
    return { profit, sellAmt, units, gross, costs, cash: gross - costs, gain: tfsa ? null : gain, after: { qty: aQty, cost: aCost, value: aValue, profit: aValue - aCost }, costPct: gross ? costs / gross : 0, warn: gross < 50 || costs / gross > 0.01 };
  }

  // Profit alert levels in 10% steps.
  const alertLevel = g => g == null || g < 0.1 ? 0 : Math.floor(g * 10 + 1e-9) * 10;

  // Split-buy plan: target steps every 2 weeks; review at week 6.
  function planState(plan, arr, todayTs) {
    const b1 = plan.buy1 || {}, start = (b1.ts || plan.created).slice(0, 10), p1 = +b1.price || +plan.price1;
    const stages = [
      { from: start, to: addDays(start, 13), target: +plan.target, label: 'Your target' },
      { from: addDays(start, 14), to: addDays(start, 27), target: p1, label: 'Buy 1 price' },
      { from: addDays(start, 28), to: addDays(start, 41), target: p1 * 1.025, label: 'Buy 1 + 2.5%' },
    ];
    const age = daysBetween(start, todayTs);
    const cur = age < 14 ? 0 : age < 28 ? 1 : age < 42 ? 2 : 3;
    let reached = null;
    for (let i = 0; i <= Math.min(cur, 2); i++) {
      const st = stages[i], to = st.to < todayTs ? st.to : todayTs;
      const hit = closesBetween(arr, st.from, to).find(x => x[1] <= st.target + 1e-9);
      if (hit) { reached = { stage: i, day: hit[0], close: hit[1], target: st.target }; break; }
    }
    let status = plan.buy2 && plan.buy2.done ? 'done' : reached ? 'reached' : cur === 3 ? 'review' : 'waiting';
    const target = cur < 3 ? stages[cur].target : stages[2].target;
    const next = cur < 3 ? (cur < 2 ? stages[cur + 1].from : addDays(start, 42)) : null;
    const funds = +plan.funds, split = plan.split == null ? 0.5 : +plan.split;
    const amt1 = funds * split, amt2 = funds - amt1;
    return { stages, cur, status, reached, target, next, age, start, p1, amt1, amt2, units2: target > 0 ? amt2 / target : null };
  }

  // What fees cost over time: compare growth with and without costs.
  function feeForecast({ value, monthly, years, growth, ter, otherPct }) {
    const run = drag => { let v = value; const r = Math.pow(1 + growth - drag, 1 / 12) - 1; for (let m = 0; m < years * 12; m++) v = v * (1 + r) + monthly; return v; };
    const gross = run(0), net = run((ter || 0) + (otherPct || 0));
    return { gross, net, lost: gross - net };
  }

  // Running cash balance per account → when cash has sat above a threshold.
  function idleCash(rows, opening, threshold) {
    const out = [];
    for (const id of new Set(rows.map(r => r.acct))) {
      let bal = opening[id] || 0, since = null;
      const mine = rows.filter(x => x.acct === id);
      if (bal >= threshold && mine[0]) since = mine[0].ts;
      for (const r of mine) {
        const before = bal; bal += r.a;
        if (bal >= threshold && before < threshold) since = r.ts;
        if (bal < threshold) since = null;
      }
      if (bal >= threshold) out.push({ acct: id, cash: round2(bal), since });
    }
    return out;
  }

  const EQ = { addDays, daysBetween, seriesArr, closeOn, closesBetween, benchmark, buyScores, avgVsMarket, trimCalc, alertLevel, planState, feeForecast, idleCash, parseNum, parseDate, normDesc, keyOf, rowsFromTable, rowsFromText, textFromPdfItems, separateBalances, markDuplicates, classify, analyse, xirr, taxYear, tyLabel, tfsaLimit, TFSA_LIFETIME, cgtExclusion, INTEREST_EXEMPT_UNDER65, INTEREST_EXEMPT_65, LABEL, round2, day, month };
  if (typeof module !== 'undefined' && module.exports) module.exports = EQ; else root.EQ = EQ;
})(typeof window !== 'undefined' ? window : globalThis);
