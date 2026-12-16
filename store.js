/* Phone storage for the GitHub Pages version.
   Gives the app the same small storage API it used on claude.ai, backed by IndexedDB on this device,
   plus market data from market.json next to the page. */
(function () {
  'use strict';
  const DB = 'portfolio-companion', STORE = 'docs';
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction(STORE, mode), s = t.objectStore(STORE); const res = fn(s); t.oncomplete = () => ok(res && 'result' in res ? res.result : undefined); t.onerror = () => no(t.error); }); };
  const all = async () => { const d = await open(); return new Promise((ok, no) => { const out = []; const c = d.transaction(STORE).objectStore(STORE).openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } else ok(out); }; c.onerror = () => no(c.error); }); };
  const snap = (id, data) => ({ id, exists: data != null, data: () => data });

  let marketP = null;
  // Newest prices straight from the repository (the website copy can lag a few minutes behind), else the copy next to the page.
  function rawUrl() {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i); if (!m) return null;
    const seg = location.pathname.split('/').filter(Boolean)[0];
    const repo = seg && !/\.html$/.test(seg) ? seg : m[1] + '.github.io';
    return `https://raw.githubusercontent.com/${m[1]}/${repo}/main/market.json?t=${Date.now()}`;
  }
  const getJson = u => fetch(u, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const market = () => marketP || (marketP = (async () => {
    const local = await getJson('market.json').catch(() => ({}));
    const raw = rawUrl(); if (!raw) return local;
    const fresh = await getJson(raw).catch(() => null);
    return fresh && (fresh.updated || '') >= (local.updated || '') ? fresh : local;
  })());

  const db = {
    doc(path) {
      return {
        set: data => tx('readwrite', s => s.put(JSON.parse(JSON.stringify(data)), path)),
        delete: () => tx('readwrite', s => s.delete(path)),
        get: async () => { const d = await open(); return new Promise((ok, no) => { const r = d.transaction(STORE).objectStore(STORE).get(path); r.onsuccess = () => ok(snap(path.split('/')[1], r.result)); r.onerror = () => no(r.error); }); }
      };
    },
    collection(name) {
      return {
        get: async () => {
          const rows = (await all()).filter(([k]) => k.startsWith(name + '/') && k.split('/').length === 2);
          const docs = new Map(rows.map(([k, v]) => [k.split('/')[1], v]));
          if (name === 'market') { // published market data, with this phone's own edits on top
            const m = await market();
            for (const [k, v] of Object.entries(m)) {
              if (!v || typeof v !== 'object') continue;
              const local = docs.get(k);
              if (k === 'instruments' && local) docs.set(k, { map: { ...(v.map || {}), ...(local.map || {}) } });
              else if (k === 'cpi' && local) docs.set(k, { ...v, ...local, series: { ...(v.series || {}), ...(local.series || {}) }, label: (Object.keys(local.series || {}).sort().pop() || '') > (Object.keys(v.series || {}).sort().pop() || '') ? local.label : v.label });
              else if (k.startsWith('px_') && local) { const a = local.series || {}, b = v.series || {}; docs.set(k, { ...v, series: { ...a, ...b } }); }
              else if (!local) docs.set(k, v);
            }
          }
          return { docs: [...docs.entries()].map(([id, v]) => snap(id, v)) };
        }
      };
    },
    async exportAll() { return Object.fromEntries(await all()); },
    async importAll(obj) { await tx('readwrite', s => { for (const [k, v] of Object.entries(obj)) s.put(v, k); }); },
    async clearAll() { await tx('readwrite', s => s.clear()); }
  };
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  };
  window.claude = { use: async n => n === 'db' ? db : n === 'downloads' ? downloads : null };
  window.PC_LOCAL = true;
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
  // home-screen install prompt
  window.PC_INSTALL = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.PC_INSTALL = e; document.dispatchEvent(new Event('pc-install')); });
})();
