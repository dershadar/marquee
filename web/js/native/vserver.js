// In-app stand-ins for the website's PHP helpers, used by the desktop and Android apps.
// Same requests, same answers: guide.php (built-in TV guide), tmdb.php (artwork and details),
// sports.php (availability, replay library, team logos, scores, game dates) and account.php.
// Anything that must reach another site goes through proxy.php, which the app shell answers itself.
import { C } from '../catalog.js';
import { idb } from '../util.js';
import { b64url } from '../net.js';
import * as cfg from './config.js';

const F = (...a) => (window.MQ_FETCH || fetch)(...a);
const px = (url) => new URL('proxy.php?u=' + b64url(url), location.href).href;
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function handle(u, init) {
  const name = u.pathname.split('/').pop();
  const q = u.searchParams;
  const body = init.body ? JSON.parse(init.body) : {};
  const hdr = new Headers(init.headers || {});
  try {
    if (name === 'guide.php') return await guide(q, init.method === 'POST' ? body : null);
    if (name === 'tmdb.php') return await tmdbRoute(q);
    if (name === 'sports.php') return await sports(q, listBaseFrom(hdr));
    if (name === 'account.php') return await account(init.method === 'POST' ? body : null);
  } catch (e) { return json({ error: String(e?.message || e) }, 500); }
  return json({ error: 'Unknown request' }, 404);
}
function listBaseFrom(hdr) {
  const h = hdr.get('X-Src'); if (!h) return '';
  try { const s = decodeURIComponent(escape(atob(h.replace(/-/g, '+').replace(/_/g, '/')))); const m = s.match(/^(https?:\/\/[^/?#]+(?:\/[^?#]*?)?\/api\/list\/[^/?#]+\/[^/?#]+)/i); return m ? m[1] : ''; } catch { return ''; }
}
const streamBase = (list) => list.replace('/api/list/', '/api/stream/');
/** First bytes of a URL (through the relay), then stop downloading. */
async function peek(url, n = 64) {
  const r = await F(px(url)); if (!r.ok || !r.body) return '';
  const reader = r.body.getReader(); let out = new Uint8Array(0);
  while (out.length < n) { const { value, done } = await reader.read(); if (done) break; const t = new Uint8Array(out.length + value.length); t.set(out); t.set(value, out.length); out = t; }
  reader.cancel().catch(() => {});
  return new TextDecoder().decode(out.slice(0, n));
}

/* ======================= Built-in TV guide ======================= */
const GD = { meta: undefined, data: null, building: false, error: '' };
async function guideMeta() { if (GD.meta === undefined) GD.meta = (await idb.get('ng-meta')) || null; return GD.meta; }
async function guideData() { if (!GD.data) GD.data = (await idb.get('ng-data')) || null; return GD.data; }
async function guideStatus() {
  const m = await guideMeta();
  return { supported: true, ready: !!m, stale: !m || now() - m.builtAt > 20 * 3600, building: GD.building, builtAt: m?.builtAt || 0, channels: m?.channels || 0, programmes: m?.programmes || 0, error: GD.error || undefined, sources: m?.sources };
}
async function guide(q, post) {
  if (q.has('status')) return json(await guideStatus());
  if (q.has('build')) {
    const st = await guideStatus();
    if (!GD.building && (st.stale || q.has('force'))) buildGuide();
    return json({ started: true, building: true });
  }
  const d = await guideData();
  if (!d) return json({ error: 'not built', building: GD.building }, 503);
  if (q.has('channels')) return json({ builtAt: d.builtAt, channels: d.channels });
  if (post) {
    const from = +post.from || now() - 3 * 3600, to = +post.to || now() + 86400, res = {};
    for (const id of post.ids || []) { const rows = d.listings[id]; if (rows) { const w = rows.filter((r) => r[1] > from && r[0] < to); if (w.length) res[id] = w; } }
    return json({ builtAt: d.builtAt, listings: res });
  }
  return json({ error: 'Send {"ids": [...], "from": unix, "to": unix}' }, 400);
}
async function buildGuide() {
  if (GD.building || !C.live?.length) return;
  GD.building = true; GD.error = '';
  const started = now();
  const worker = new Worker(new URL('./guideworker.js', import.meta.url), { type: 'module' });
  let waiter = null;
  worker.onmessage = ({ data }) => { const w = waiter; waiter = null; w?.(data); };
  worker.onerror = (e) => { const w = waiter; waiter = null; w?.({ type: 'error', error: e.message || 'Guide worker failed' }); };
  const send = (msg, transfer) => new Promise((res) => { waiter = res; worker.postMessage(msg, transfer || []); });
  try {
    const live = C.live.map((c) => ({ id: c.id, name: c.name, raw: c.raw, epgId: c.epgId }));
    await send({ type: 'start', live, from: started - cfg.GUIDE_PAST_HOURS * 3600, to: started + cfg.GUIDE_FUTURE_HOURS * 3600 });
    const sources = [];
    for (let n = 0; n < cfg.GUIDE_SOURCES.length; n++) {
      const url = cfg.GUIDE_SOURCES[n];
      let r = null;
      for (let i = 0; i < 3 && !r?.ok; i++) { r = await F(px(url)).catch(() => null); if (!r?.ok) await sleep(2000); }
      if (!r?.ok || !r.body) { sources.push({ url, ok: false, error: 'download failed' }); continue; }
      await send({ type: 'source', n });
      const reader = r.body.getReader(); let failed = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const buf = value.byteOffset === 0 && value.byteLength === value.buffer.byteLength ? value.buffer : value.slice().buffer;
          const ack = await send({ type: 'chunk', buf }, [buf]);
          if (ack.type === 'error') throw new Error(ack.error);
        }
      } catch (e) { failed = true; await send({ type: 'abort' }); sources.push({ url, ok: false, error: String(e.message || e) }); }
      if (!failed) { const done = await send({ type: 'end' }); sources.push({ url, ok: done.type !== 'error', channels: done.channels, programmes: done.programmes, error: done.error }); }
    }
    const res = await send({ type: 'finish' });
    if (res.type !== 'result') throw new Error(res.error || 'Guide build failed');
    const programmes = Object.values(res.listings).reduce((n, r) => n + r.length, 0);
    if (!programmes) throw new Error('No listings could be downloaded.');
    const data = { builtAt: now(), channels: res.channels, listings: res.listings };
    GD.data = data;
    GD.meta = { builtAt: data.builtAt, seconds: now() - started, channels: res.channels.length, programmes, sources };
    await idb.set('ng-data', data); await idb.set('ng-meta', GD.meta);
  } catch (e) { GD.error = String(e.message || e); } finally { worker.terminate(); GD.building = false; }
}

/* ======================= TMDB ======================= */
const TMEM = new Map();
const ttlFor = (path) => (/^\/(trending|search|discover)|\/(popular|now_playing|upcoming|on_the_air|airing_today|top_rated)$/.test(path) ? 6 * 3600 : 7 * 86400);
async function tmdbGet(path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null).sort()).toString();
  const key = `tm:${path}?${qs}`;
  const hit = TMEM.get(key) || await idb.get(key);
  if (hit && now() - hit.t < ttlFor(path)) { TMEM.set(key, hit); return hit.b; }
  try {
    const r = await F(`${cfg.TMDB_BASE}${path}${qs ? '?' + qs : ''}`, { headers: { Authorization: `Bearer ${cfg.TMDB_TOKEN}`, Accept: 'application/json' } });
    if (r.ok) { const b = await r.text(); const v = { t: now(), b }; TMEM.set(key, v); if (TMEM.size > 400) TMEM.delete(TMEM.keys().next().value); idb.set(key, v); return b; }
  } catch { /* fall back to a stale copy */ }
  return hit?.b ?? null;
}
async function tmdbRoute(q) {
  if (q.has('status')) return json({ enabled: true });
  if (q.has('posters')) {
    const ids = [...new Set(q.get('posters').split(',').filter((x) => /^tt\d{5,10}$/.test(x)))].slice(0, 60);
    const out = {};
    await Promise.all(ids.map(async (id) => {
      const b = await tmdbGet(`/find/${id}`, { external_source: 'imdb_id' });
      const j = b ? JSON.parse(b) : {};
      out[id] = (j.movie_results?.[0] || j.tv_results?.[0])?.poster_path || '';
    }));
    return json(out);
  }
  const path = q.get('p') || '';
  if (!/^\/(movie|tv|search|discover|trending|genre|find|person|collection)(\/[A-Za-z0-9_-]+)*$/.test(path)) return json({ error: 'Unsupported TMDB path.' }, 400);
  const params = {}; for (const [k, v] of q) if (k !== 'p' && k !== 'key') params[k] = v;
  const b = await tmdbGet(path, params);
  return b == null ? json({ error: 'TMDB did not answer.' }, 502) : new Response(b, { headers: { 'Content-Type': 'application/json' } });
}

/* ======================= Account (nothing to save on a server in the apps) ======================= */
async function account(post) {
  if (!post) return json({ saved: false });
  if (post.forget) return json({ saved: false });
  if (post.link) {
    const p = await peek(post.link).catch(() => '');
    if (!p.replace(/^﻿/, '').trimStart().startsWith('#EXTM3U')) return json({ error: 'That link did not return a playlist. Check it in VLC, then paste it again.' }, 400);
    return json({ saved: false, link: post.link });
  }
  const host = String(post.host || '').replace(/\/+$/, '');
  if (!host) return json({ error: 'Enter your provider\'s address.' }, 400);
  if (!post.user || !post.pass) return json({ error: 'Enter your username and password.' }, 400);
  const link = `${host}/api/list/${encodeURIComponent(post.user)}/${encodeURIComponent(post.pass)}/m3u8/livetv`;
  const p = await peek(link).catch(() => '');
  if (!p.trimStart().startsWith('#EXTM3U')) return json({ error: 'The provider did not accept that username and password.' }, 401);
  return json({ saved: false, user: post.user, host, link });
}

/* ======================= Sports ======================= */
const ESPN = {
  NFL: 'football/nfl', 'College Football': 'football/college-football', NBA: 'basketball/nba', WNBA: 'basketball/wnba',
  'College Basketball': 'basketball/mens-college-basketball', MLB: 'baseball/mlb', NHL: 'hockey/nhl',
  MLS: 'soccer/usa.1', 'Premier League': 'soccer/eng.1', 'La Liga': 'soccer/esp.1', 'Serie A': 'soccer/ita.1',
  Bundesliga: 'soccer/ger.1', 'Champions League': 'soccer/uefa.champions', 'Liga MX': 'soccer/mex.1',
};
const ESPN_BASE = cfg.ESPN_BASE;
const GROUP_LEAGUE = { NFL: 'NFL', NCAAF: 'College Football', NBA: 'NBA', NHL: 'NHL', MLB: 'MLB', EPL: 'Premier League', LALIGA: 'La Liga', SERIEA: 'Serie A', UEFA: 'Champions League' };
const getJSON = async (url) => { const r = await F(px(url)); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

async function sports(q, list) {
  if (q.has('avail')) return avail(q.get('avail'), list);
  if (q.has('replays')) return replays(q.get('replays'), q, list);
  if (q.has('teams')) return json(await teamsData());
  if (q.has('scores')) return json(await scores());
  if (q.has('sched')) return json(await upcoming(q.get('sched')));
  return json({ error: 'Unknown request' }, 400);
}

/* ---------- Can the provider play it? ---------- */
async function avail(ids, list) {
  if (!list) return json({ error: 'No provider sign-in' }, 400);
  const base = streamBase(list);
  const cache = (await idb.get('n-avail')) || {};
  const res = {}, imdbOf = {};
  await Promise.all(ids.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 40).map(async (id) => {
    let imdb = '';
    if (/^m\d+$/.test(id)) { const b = await tmdbGet(`/movie/${id.slice(1)}`); imdb = b ? JSON.parse(b).imdb_id || '' : ''; }
    else if (/^tt\d+$/.test(id)) imdb = id; else return;
    if (!imdb) { res[id] = false; return; }
    imdbOf[id] = imdb;
    // Remembered per provider: a title missing from one (or from a link that stopped working) can play on another.
    const key = `${base}|${imdb}`, c = cache[key];
    if (c && now() - c[1] < (c[0] ? 3 * 86400 : 2 * 3600)) { res[id] = c[0]; return; }
    const p = (await peek(`${base}/movie/${imdb}`, 32).catch(() => '')).trimStart();
    if (!p) { res[id] = null; return; }
    res[id] = p.startsWith('#EXTM3U');
    cache[key] = [res[id], now()];
  }));
  for (const k of Object.keys(cache)) if (now() - cache[k][1] > 3 * 86400) delete cache[k];   // also clears older, per-title-only entries
  idb.set('n-avail', cache);
  return json({ avail: res, imdb: imdbOf });
}

/* ---------- Replay library ---------- */
const RD = { data: undefined, building: false, list: '' };
async function replayData(list) {
  if (RD.data === undefined || RD.list !== list) { RD.list = list; const d = await idb.get('n-replays'); RD.data = d && d.list === list ? d : null; if (RD.data) RD.data.rows.forEach((r) => { r[4] = `${r[2]} ${r[1]}`.toLowerCase(); }); }
  return RD.data;
}
async function replayStatus(list) {
  const d = await replayData(list);
  return { builtAt: d?.builtAt || 0, count: d?.rows.length || 0, pages: d?.pages || 0, building: RD.building, ready: !!d, stale: !d || now() - d.builtAt > 20 * 3600, supported: true };
}
async function buildReplays(list) {
  if (RD.building) return;
  RD.building = true;
  try {
    const sb = streamBase(list) + '/'; const rows = []; const seen = new Set(); let pages = 0;
    for (let page = 1; page <= 80; page++) {
      let text = '';
      for (let i = 0; i < 3 && !text.includes('#EXTINF'); i++) { const r = await F(px(`${list}/m3u8/events/${page}`)).catch(() => null); text = r?.ok ? await r.text() : ''; if (!text) await sleep(1500); }
      if (!text.includes('#EXTINF')) break;
      pages++; let n = 0, info = null;
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('#EXTINF')) { info = line; continue; }
        if (!info || !line || line[0] === '#') continue;
        const g = (info.match(/group-title="([^"]*)"/) || [])[1] || 'Replays';
        const t = ((info.match(/"\s*,(.*)$/) || [])[1] || info.slice(info.lastIndexOf(',') + 1)).trim();
        const u = line.startsWith(sb) ? line.slice(sb.length) : line;
        info = null; n++;
        if (seen.has(u)) continue; seen.add(u);
        rows.push([rows.length + 1, g, t, u]);
      }
      if (n < 5000) break;
    }
    if (rows.length) {
      const d = { list, builtAt: now(), pages, rows };
      await idb.set('n-replays', d);
      rows.forEach((r) => { r[4] = `${r[2]} ${r[1]}`.toLowerCase(); });
      RD.data = d; RD.list = list;
    }
  } finally { RD.building = false; }
}
async function replays(op, q, list) {
  if (!list) return json({ error: 'No provider sign-in' }, 400);
  const st = await replayStatus(list);
  if (op === 'status') return json(st);
  if (op === 'build') {
    if (!st.building && (st.stale || q.has('force'))) { const p = buildReplays(list); if (!st.ready) await p; }
    return json(await replayStatus(list));
  }
  const d = await replayData(list);
  if (!d) return json({ error: 'not ready', status: st }, 409);
  if (op === 'groups') {
    const counts = new Map(); for (const r of d.rows) counts.set(r[1], (counts.get(r[1]) || 0) + 1);
    return json({ groups: [...counts.entries()].sort((a, b) => b[1] - a[1]), count: d.rows.length, builtAt: d.builtAt });
  }
  if (op === 'search') {
    const g = q.get('g') || '', qtext = (q.get('q') || '').trim();
    const words = qtext.toLowerCase().split(/\s+/).filter((w) => w && !['vs', 'v', 'at', '@', 'the'].includes(w)).slice(0, 6);
    const rows = d.rows.filter((r) => (!g || g === 'all' || r[1] === g) && words.every((w) => r[4].includes(w)));
    const size = 60, page = Math.max(0, +q.get('page') || 0);
    let dates = new Map(), team = null;
    if (qtext && rows.length && rows.length <= 3000) {
      const teams = (await teamsData()).teams || [];
      for (const grp of g && g !== 'all' ? [g] : Object.keys(GROUP_LEAGUE)) {
        const lg = GROUP_LEAGUE[grp]; if (!lg) continue;
        const lt = teams.filter((t) => t[0] === lg && t[9]); const tm = lt.length ? teamIn(qtext, lt) : null;
        if (tm) { team = { grp, lg, tm, lt }; break; }
      }
      if (team) {
        const games = await teamGames(team.lg, team.tm[9]);
        if (games.length) dates = replayDates(rows.filter((r) => r[1] === team.grp), team.tm, team.lt, games);
      }
    }
    const items = rows.slice(page * size, page * size + size).map((r) => [r[0], r[1], r[2], r[3], dates.get(r[0]) ?? null]);
    return json({ total: rows.length, page, size, items, team: team ? team.tm[1] : null });
  }
  return json({ error: 'Unknown replays request' }, 400);
}

/* ---------- Teams, scores and schedules (ESPN public feeds) ---------- */
let TEAMS = null;
async function teamsData() {
  if (TEAMS) return TEAMS;
  const c = await idb.get('n-teams');
  if (c && now() - c.t < 7 * 86400) return (TEAMS = c.d);
  const out = [];
  await Promise.all(Object.entries(ESPN).map(async ([l, path]) => {
    try {
      const j = await getJSON(`${ESPN_BASE}${path}/teams?limit=1000`);
      for (const x of j.sports?.[0]?.leagues?.[0]?.teams || []) {
        const t = x.team || {}; if (!t.displayName) continue;
        out.push([l, t.displayName, t.shortDisplayName || '', t.name || '', t.location || '', t.abbreviation || '', t.color || '', t.alternateColor || '', t.logos?.[0]?.href || '', String(t.id || '')]);
      }
    } catch { /* one league failing is fine */ }
  }));
  if (!out.length) return c?.d || { teams: [] };
  TEAMS = { fields: ['league', 'name', 'short', 'nick', 'loc', 'abbr', 'color', 'alt', 'logo', 'id'], teams: out };
  idb.set('n-teams', { t: now(), d: TEAMS });
  return TEAMS;
}
let SC = { t: 0, d: null };
async function scores() {
  if (SC.d && now() - SC.t < 60) return SC.d;
  const games = [];
  await Promise.all(Object.entries(ESPN).map(async ([l, path]) => {
    const extra = l === 'College Football' ? '&groups=80&limit=300' : l === 'College Basketball' ? '&groups=50&limit=400' : '';
    try {
      const j = await getJSON(`${ESPN_BASE}${path}/scoreboard?lang=en${extra}`);
      for (const e of j.events || []) {
        const side = {};
        for (const t of e.competitions?.[0]?.competitors || []) side[t.homeAway || 'home'] = [t.team?.displayName || '', t.team?.abbreviation || '', t.score ?? '', t.team?.logo || '', t.team?.color || ''];
        if (!side.home || !side.away) continue;
        games.push({ l, st: e.status?.type?.state || 'pre', d: e.status?.type?.shortDetail || '', t: Math.floor(Date.parse(e.date) / 1000) || 0, home: side.home, away: side.away });
      }
    } catch { /* skip */ }
  }));
  SC = { t: now(), d: { at: now(), games } };
  return SC.d;
}
/**
 * Upcoming games for a few teams ("NFL:23,NHL:16"), from each team's ESPN schedule: the next two weeks plus any game
 * still on, with the TV networks ESPN lists. Each team's schedule is kept for 3 hours.
 */
async function upcoming(spec) {
  const out = [], seen = new Set();
  await Promise.all(String(spec || '').split(',').slice(0, 12).map(async (one) => {
    const i = one.lastIndexOf(':'), league = one.slice(0, i), id = one.slice(i + 1);
    const path = ESPN[league]; if (!path || !/^\d+$/.test(id)) return;
    const key = `n-next:${league}:${id}`;
    let c = await idb.get(key);
    if (!c || now() - c.t > 3 * 3600) {
      try {
        const j = await getJSON(`${ESPN_BASE}${path}/teams/${id}/schedule`);
        const games = [];
        for (const e of j.events || []) {
          const ts = Math.floor(Date.parse(e.date) / 1000); if (!ts) continue;
          const co = e.competitions?.[0] || {}, side = {};
          for (const x of co.competitors || []) side[x.homeAway || 'home'] = [x.team?.displayName || '', x.team?.abbreviation || '', x.team?.logos?.[0]?.href || x.team?.logo || '', x.team?.color || '', String(x.team?.id || x.id || '')];
          if (!side.home || !side.away) continue;
          games.push({ id: String(e.id || ts), l: league, t: ts, home: side.home, away: side.away, st: co.status?.type?.state || e.status?.type?.state || 'pre', tv: [...new Set((co.broadcasts || []).map((b) => b.media?.shortName || b.names?.[0] || '').filter(Boolean))] });
        }
        c = { t: now(), games }; idb.set(key, c);
      } catch { /* keep any older copy */ }
    }
    for (const g of c?.games || []) {
      if (g.t < now() - 5 * 3600 || g.t > now() + 14 * 86400 || seen.has(g.id)) continue;
      seen.add(g.id); out.push(g);
    }
  }));
  return { games: out.sort((a, b) => a.t - b.t) };
}
const normTxt = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const teamKeys = (t) => [...new Set([normTxt(t[1]), normTxt(t[2]), normTxt(t[3]), normTxt(`${t[4]} ${t[3]}`)].filter((x) => x.length >= 3))].sort((a, b) => b.length - a.length);
function teamIn(text, teams) {
  const hay = ` ${normTxt(text)} `; let best = null, len = 0;
  for (const t of teams) for (const k of teamKeys(t)) if (k.length > len && hay.includes(` ${k} `)) { best = t; len = k.length; }
  return best;
}
async function teamGames(league, id) {
  const path = ESPN[league]; if (!path) return [];
  const soccer = path.startsWith('soccer/'), year = new Date().getFullYear(), all = new Map();
  const jobs = [];
  for (let y = year + 1; y >= year - 6; y--) for (const st of soccer ? [0] : [1, 2, 3]) {
    const url = `${ESPN_BASE}${path}/teams/${id}/schedule?season=${y}${st ? `&seasontype=${st}` : ''}`;
    jobs.push((async () => {
      const key = 'n-sched:' + url, ttl = y >= year - 1 ? 6 * 3600 : 60 * 86400;
      let c = await idb.get(key);
      if (!c || now() - c.t > ttl) {
        try {
          const j = await getJSON(url); const games = {};
          for (const e of j.events || []) {
            const ts = Math.floor(Date.parse(e.date) / 1000); if (!ts || ts > now()) continue;
            const opp = (e.competitions?.[0]?.competitors || []).map((x) => String(x.id ?? x.team?.id ?? '')).find((x) => x && x !== id);
            if (opp) games[e.id || ts] = [ts, opp];
          }
          c = { t: now(), games }; idb.set(key, c);
        } catch { /* keep any older copy */ }
      }
      if (c) for (const [k, v] of Object.entries(c.games)) all.set(k, v);
    })());
  }
  await Promise.all(jobs);
  return [...all.values()].sort((a, b) => b[0] - a[0]);
}
/** The provider lists replays newest first, so walk them alongside the team's real schedule. */
function replayDates(rows, team, teams, games) {
  const out = new Map(); let idx = -1, lastOpp = null, lastNum = null;
  for (const [pos, , t, u] of rows) {
    const parts = t.split(/\s+(?:vs\.?|v\.?|at|@)\s+/i); if (parts.length < 2) continue;
    const a = teamIn(parts[0], teams), b = teamIn(parts.slice(1).join(' vs '), teams);
    const opp = a && a[9] !== team[9] ? a : b && b[9] !== team[9] ? b : null; if (!opp) continue;
    const m = u.match(/\/(?:btn)?(\d{5,})$/), num = m ? +m[1] : null;
    if (opp[9] === lastOpp && idx >= 0 && (num === null || lastNum === null || Math.abs(num - lastNum) < 6000)) { out.set(pos, games[idx][0]); if (num !== null) lastNum = num; continue; }
    for (let j = idx + 1, end = Math.min(games.length, idx + 14); j < end; j++) {
      if (games[j][1] !== opp[9]) continue;
      out.set(pos, games[j][0]); idx = j; lastOpp = opp[9]; lastNum = num; break;
    }
  }
  let prev = null;
  rows.forEach((r, i) => {
    if (out.has(r[0])) { prev = out.get(r[0]); return; }
    let k = i + 1; while (k < rows.length && !out.has(rows[k][0])) k++;
    if (prev !== null && k < rows.length && out.get(rows[k][0]) === prev) out.set(r[0], prev);
  });
  return out;
}
