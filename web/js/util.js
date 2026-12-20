// Shared helpers: DOM, formatting, storage, toasts.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const hash = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
export const hue = (s) => parseInt(hash(String(s)), 36) % 360;

/** Lower-case, accent-free, punctuation-free form used for matching and search. */
export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265|raw)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Strips provider prefixes such as "EN - ", "|US| " or "[UK] " from display names. */
export const clean = (s) => String(s ?? '').replace(/^\s*(?:[|[(]\s*[A-Z0-9]{2,4}\s*[|\])]|[A-Z]{2,3}\s*[-:|])\s*[-:|]?\s*/, '').trim() || String(s ?? '');

export const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtDay = (t) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtDate = (t) => new Date(t).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
export const fmtDur = (sec) => {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m} min`;
};
export const fmtClock = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`;
};
export const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---------- Storage (never throws) ---------- */
export const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

let dbPromise;
const openDb = () => (dbPromise ??= new Promise((res, rej) => {
  const r = indexedDB.open('marquee', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
/** The last save that failed, as { k, e, at }, or null. */
export const saveError = () => { try { return JSON.parse(localStorage.getItem('mq.saveErr') || 'null'); } catch { return null; } };
export const idb = {
  async get(k) {
    try { const db = await openDb(); return await new Promise((res, rej) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
    catch { return undefined; }
  },
  /** Resolves true once saved. A failure (storage full, an old WebView) is remembered for Settings and resolves false. */
  async set(k, v) {
    try {
      const db = await openDb();
      await new Promise((res, rej) => {
        // strict: written to disk before it counts as saved, so an app closed right after (low memory on TV boxes) keeps it.
        const t = db.transaction('kv', 'readwrite', { durability: 'strict' });
        t.objectStore('kv').put(v, k);
        t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Saving was cancelled'));
      });
      if (saveError()?.k === k) localStorage.removeItem('mq.saveErr');
      return true;
    } catch (e) {
      console.warn('Saving to IndexedDB failed', e);
      try { localStorage.setItem('mq.saveErr', JSON.stringify({ k, e: [e?.name, e?.message].filter(Boolean).join(': ') || String(e), at: Date.now() })); } catch { /* full too */ }
      return false;
    }
  },
  async del(k) {
    try { const db = await openDb(); await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; t.onerror = res; }); }
    catch { /* ignore */ }
  },
};

/* ---------- Feedback ---------- */
export function toast(msg, { action, onAction, ms = 3200 } = {}) {
  const root = $('#toastRoot');
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  if (action) $('button', el).onclick = () => { el.remove(); onAction?.(); };
  root.append(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  setTimeout(() => el.remove(), action ? Math.max(ms, 9000) : ms);
}
export function busy(msg, sub = '') {
  let el = $('.loading');
  if (!msg) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'loading'; document.body.append(el); }
  el.innerHTML = `<div><span class="spin"></span><span>${esc(msg)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
}

/* ---------- Icons (24px stroke paths) ---------- */
const P = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  chevL: 'M15 5l-7 7 7 7',
  chevR: 'M9 5l7 7-7 7',
  home: 'M4 11l8-7 8 7v9H4z',
  movies: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  shows: 'M3 8h14v12H3zM7 4h14v12',
  live: 'M3 7h18v12H3zM8 3l4 4 4-4',
  guide: 'M3 5h18v14H3zM3 10h18M9 5v14',
  list: 'M6 3h12v18l-6-4-6 4z',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6',
  ball: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7l4 3-1.5 4.5h-5L8 10z',
  plus: 'M12 5v14M5 12h14',
  pin: 'M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11zM12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  check: 'M5 12l5 5L20 7',
  x: 'M6 6l12 12M18 6L6 18',
  back: 'M15 18l-6-6 6-6',
  restart: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  heart: 'M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  trailer: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  grid4: 'M3 4h8v7H3zM13 4h8v7h-8zM3 13h8v7H3zM13 13h8v7h-8z',
  vol: 'M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6',
  replay: 'M12 5a7 7 0 1 1-7 7M5 5v4h4',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-2-4-2 1-2-1V5h-4v2L9 8 7 7l-2 4 2 1v0l-2 1 2 4 2-1 2 1v2h4v-2l2-1 2 1 2-4z',
};
export const icon = (name, cls = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" class="${cls}"><path d="${P[name] || ''}"/></svg>`;
export const solid = {
  play: '<svg viewBox="0 0 24 24" class="solid" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" class="solid" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" class="solid" aria-hidden="true"><path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z"/></svg>',
  star: '<svg viewBox="0 0 24 24" class="solid" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
};
