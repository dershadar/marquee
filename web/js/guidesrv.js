// Built-in TV guide: talks to guide.php on your server, matches your channels to guide channels
// automatically (call letters for local stations, names for national ones) and loads listings windows.
import { C, addEventListings } from './catalog.js';
import { net } from './net.js';
import { idb, hash, norm } from './util.js';

export const G = { status: null, map: new Map(), from: 0, to: 0, matched: 0, total: 0, active: false };

const url = (q) => { const u = new URL('guide.php' + q, location.href); if (net.key) u.searchParams.set('key', net.key); return u.href; };
async function getJSON(q, opts) {
  const r = await fetch(url(q), { cache: 'no-store', ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && !j.building) throw new Error(j.error || `guide.php answered ${r.status}`);
  return j;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

import { gkey, callFromChannel, buildMap as matchChannels } from './guidematch.js';
export { gkey, callFromChannel };
const buildMap = (list) => matchChannels(list, C.live);

/* ---------- Listings ---------- */
const conv = (r) => ({ s: r[0] * 1000, e: r[1] * 1000, t: r[2] || 'Untitled', st: r[3] || '', d: r[4] || '', c: r[5] ? r[5].split('|') : [], i: r[6] || '', ep: r[7] || '', nw: !!(r[8] & 1), live: !!(r[8] & 2) });
async function fetchListings(epgIds, from, to) {
  const out = {};
  const ids = [...new Set(epgIds)];
  for (let i = 0; i < ids.length; i += 1500) {
    const j = await getJSON('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 1500), from: Math.floor(from / 1000), to: Math.ceil(to / 1000) }) });
    Object.assign(out, j.listings || {});
  }
  return out;
}
function apply(listings, replace) {
  if (replace) C.epg = new Map();
  for (const [chId, epgId] of G.map) {
    const rows = listings[epgId]; if (!rows) continue;
    const add = rows.map(conv);
    const cur = replace ? [] : (C.epg.get(chId) || []).filter((p) => !p.event);
    const seen = new Set(cur.map((p) => p.s));
    C.epg.set(chId, [...cur, ...add.filter((p) => !seen.has(p.s))].sort((a, b) => a.s - b.s));
  }
  addEventListings();
  C.epgAt = Date.now();
}

/** Loads (and if needed builds) the built-in guide. Returns false when guide.php isn't available. */
export async function loadServerGuide({ force = false, onBuilding } = {}) {
  let st;
  try { st = await getJSON('?status=1'); } catch { return false; }
  G.status = st;
  if (!st.supported) throw new Error('Your server\'s PHP is missing pdo_sqlite or xmlreader, which the built-in guide needs.');
  G.active = true;
  if (!st.ready || st.stale || force) {
    if (!st.building) getJSON('?build=1' + (force ? '&force=1' : '')).catch(() => {});
    if (!st.ready || force) {
      onBuilding?.();
      for (let i = 0; i < 90; i++) {           // up to ~15 minutes on a slow host
        await sleep(10000);
        st = await getJSON('?status=1').catch(() => st);
        if (st.ready && !st.building) break;
      }
      G.status = st;
      if (!st.ready) throw new Error(st.error || 'The guide is still building. It will appear automatically when ready.');
    }
  }
  // Channel matching, cached per guide build and playlist.
  const sig = hash(`${st.builtAt}|${C.live.length}|${C.live[0]?.id}|${C.live[C.live.length - 1]?.id}`);
  const saved = await idb.get('gmap');
  if (saved?.sig === sig) G.map = new Map(saved.map);
  else {
    const j = await getJSON('?channels=1');
    G.map = buildMap(j.channels || []);
    idb.set('gmap', { sig, map: [...G.map] });
  }
  G.matched = G.map.size; G.total = C.live.length;
  // Listings window: a few hours back to ~30 hours ahead. The saved window shows at once (it stays
  // useful for hours); a fresh one is fetched in the background when it is over half an hour old, so
  // opening the app or the guide never waits for the whole guide to be read again.
  const cached = await idb.get('gwin');
  const age = cached?.sig === sig ? Date.now() - cached.at : Infinity;
  const fetchWindow = async () => {
    const from = Date.now() - 4 * 3600e3, to = Date.now() + 30 * 3600e3;
    const listings = await fetchListings([...G.map.values()], from, to);
    apply(listings, true);
    G.from = from; G.to = to;
    idb.set('gwin', { sig, at: Date.now(), from, to, listings });
  };
  if (!force && age < 10 * 3600e3) {
    apply(cached.listings, true);
    G.from = cached.from || cached.at - 4 * 3600e3; G.to = cached.to || cached.at + 30 * 3600e3;
    if (age > 30 * 60e3) fetchWindow().then(() => dispatchEvent(new CustomEvent('mq:render'))).catch(() => {});
  } else await fetchWindow();
  return true;
}

/** Makes sure listings exist between two times for the given channels (guide day navigation). */
export async function ensureRange(from, to, channels) {
  if (!G.active || (from >= G.from && to <= G.to)) return false;
  const ids = channels.map((c) => G.map.get(c.id)).filter(Boolean);
  if (!ids.length) return false;
  apply(await fetchListings(ids, from, to), false);
  return true;
}
export const guideMatchedId = (ch) => G.map.get(ch.id);
export { norm };
