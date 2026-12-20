// Catalog: loads channels, movies and shows from an Xtream Codes login or an M3U playlist,
// plus the XMLTV guide, and classifies categories (sports, kids, locked, hidden).
import { hash, norm, clean, idb } from './util.js';
import { fetchJSON, fetchText, NetError } from './net.js';
import { settings, currentProfile, isUnlocked } from './user.js';

export const C = {
  source: null, account: null, base: '',
  live: [], movies: [], shows: [], byId: new Map(),
  cats: new Map(), catList: { live: [], movie: [], series: [] },
  epg: new Map(), epgAt: 0, loadedAt: 0,
};

const SPORT_RE = /\b(sports?|espn|nfl|nba|wnba|mlb|nhl|ncaa[a-z]*|ufc|mma|boxing|wwe|aew|ppv|pay ?per ?view|f1|formula ?1|motogp|nascar|indycar|racing|soccer|futbol|football|premier league|epl|la ?liga|bundesliga|serie a|ligue 1|mls|champions league|uefa|fifa|golf|pga|tennis|atp|wta|cricket|rugby|dazn|bein|sky ?sports|tsn|fox ?sports|bally|matchday|olympics?|darts|snooker|hockey|baseball|basketball|wrestling|replays?|highlights|game ?pass|league ?pass|sunday ticket|redzone|red zone)\b/i;
const ADULT_RE = /\b(adults?|xxx|18\+|porn|erotic|for adults)\b/i;
const KIDS_RE = /\b(kids?|child|children|cartoons?|family|animation|anime|junior|toons?|disney|nick|pbs kids)\b/i;

/* ---------- Category rules ---------- */
export const isSportsCat = (cat) => cat && (settings.sportsCats[cat.key] ?? (cat.sportsVod || SPORT_RE.test(cat.name)));
const isLockedCat = (cat) => cat && (settings.lockedCats[cat.key] ?? ADULT_RE.test(cat.name));
const isHiddenCat = (cat) => cat && !!settings.hiddenCats[cat.key];
export const catFlags = (cat) => ({ sports: isSportsCat(cat), locked: isLockedCat(cat), hidden: isHiddenCat(cat), auto: { sports: SPORT_RE.test(cat.name), locked: ADULT_RE.test(cat.name) } });

/** Whether this profile may see a category right now. */
export function catVisible(cat) {
  if (!cat) return true;
  if (isHiddenCat(cat)) return false;
  if (isLockedCat(cat) && !isUnlocked()) return false;
  if (currentProfile().kids && !KIDS_RE.test(cat.name)) return false;
  return true;
}
export const visible = (item) => catVisible(C.cats.get(item.cat));
export const visibleCats = (kind) => C.catList[kind].filter(catVisible);
export const sportsCats = (kind) => visibleCats(kind).filter(isSportsCat);
export const isSportsItem = (item) => isSportsCat(C.cats.get(item.cat));
export const catName = (key) => C.cats.get(key)?.name ?? '';

/* ---------- Xtream Codes ---------- */
export function xtreamBase(server) {
  let s = String(server || '').trim();
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    return u.origin;
  } catch { return s.replace(/\/+$/, ''); }
}
const xurl = (src, path, params = {}) => {
  const u = new URL(xtreamBase(src.server) + '/' + path);
  u.searchParams.set('username', src.username);
  u.searchParams.set('password', src.password);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.href;
};
export const xapi = (src, params) => fetchJSON(xurl(src, 'player_api.php', params));

export async function loginXtream(src) {
  const j = await xapi(src, {});
  if (!j?.user_info) throw new NetError('This server did not answer like an Xtream Codes server. Check the address.');
  if (+j.user_info.auth !== 1) throw new NetError('The username or password was not accepted.');
  if (j.user_info.status && !/active/i.test(j.user_info.status)) throw new NetError(`This account is ${j.user_info.status.toLowerCase()}.`);
  return j;
}

/** Tries to read server, username and password out of a pasted M3U link. */
export function sniffXtream(link) {
  try {
    const u = new URL(link.trim());
    const user = u.searchParams.get('username'), pass = u.searchParams.get('password');
    if (user && pass) return { server: u.origin, username: user, password: pass };
  } catch { /* not a URL */ }
  return null;
}

/**
 * Providers that publish separate lists per section (e.g. /api/list/USER/PASS/m3u8/livetv, /movies, /tvshows).
 * Returns every section link for a pasted link, or null if the link isn't that format.
 */
export function expandLinks(link) {
  try {
    const u = new URL(link.trim());
    const m = u.pathname.match(/^(.*\/api\/list\/[^/]+\/[^/]+)(?:\/(m3u8?|ts))?(?:\/[^/]+)?\/?$/i);
    if (!m) return null;
    const base = u.origin + m[1], fmt = m[2] || 'm3u8';
    return ['livetv', 'movies', 'tvshows', 'events'].map((s) => `${base}/${fmt}/${s}`);
  } catch { return null; }
}

const toNum = (v) => (v == null || v === '' ? 0 : +v || 0);
function splitTitle(name) {
  const n = clean(name);
  const m = n.match(/^(.*?)[\s\-–(\[]*\b(19[2-9]\d|20[0-4]\d)\b[)\]]?\s*$/);
  return m ? { title: m[1].trim() || n, year: +m[2] } : { title: n, year: 0 };
}

async function loadXtream(src, step) {
  step('Signing in…');
  const acc = await loginXtream(src);
  C.account = acc;
  step('Loading categories…');
  const [lc, vc, sc] = await Promise.all([
    xapi(src, { action: 'get_live_categories' }).catch(() => []),
    xapi(src, { action: 'get_vod_categories' }).catch(() => []),
    xapi(src, { action: 'get_series_categories' }).catch(() => []),
  ]);
  step('Loading channels, movies and shows…', 'Large libraries can take a minute the first time');
  const [ls, vs, ss] = await Promise.all([
    xapi(src, { action: 'get_live_streams' }).catch(() => []),
    xapi(src, { action: 'get_vod_streams' }).catch(() => []),
    xapi(src, { action: 'get_series' }).catch(() => []),
  ]);
  const cats = [];
  const addCats = (arr, kind) => (Array.isArray(arr) ? arr : []).forEach((c) => cats.push({ key: `${kind}:${c.category_id}`, kind, id: String(c.category_id), name: clean(c.category_name) || 'Other' }));
  addCats(lc, 'live'); addCats(vc, 'movie'); addCats(sc, 'series');
  const live = (Array.isArray(ls) ? ls : []).map((s, i) => ({
    id: 'l' + s.stream_id, sid: s.stream_id, type: 'live', name: clean(s.name), raw: s.name,
    logo: s.stream_icon || '', cat: 'live:' + s.category_id, num: toNum(s.num) || i + 1,
    epgId: s.epg_channel_id || '', archive: toNum(s.tv_archive) === 1, archiveDays: toNum(s.tv_archive_duration), added: toNum(s.added),
  }));
  const movies = (Array.isArray(vs) ? vs : []).map((s) => ({
    id: 'm' + s.stream_id, sid: s.stream_id, type: 'movie', name: s.name, ...splitTitle(s.name),
    logo: s.stream_icon || '', cat: 'movie:' + s.category_id, rating: toNum(s.rating), added: toNum(s.added),
    ext: s.container_extension || 'mp4', tmdb: s.tmdb || s.tmdb_id || '',
  }));
  const shows = (Array.isArray(ss) ? ss : []).map((s) => ({
    id: 's' + s.series_id, sid: s.series_id, type: 'show', name: s.name, title: clean(s.name).replace(/\s*\(\d{4}\)\s*$/, ''),
    year: +(String(s.releaseDate || s.release_date || '').slice(0, 4)) || 0,
    logo: s.cover || '', cat: 'series:' + s.category_id, rating: toNum(s.rating), added: toNum(s.last_modified),
    plot: s.plot || '', cast: s.cast || '', genre: s.genre || '', backdrop: Array.isArray(s.backdrop_path) ? s.backdrop_path[0] : '',
    tmdb: s.tmdb || '',
  }));
  return { cats, live, movies, shows, epgUrl: xurl(src, 'xmltv.php') };
}

/* ---------- M3U ---------- */
const attrs = (s) => { const o = {}; const re = /([\w-]+)="([^"]*)"/g; let m; while ((m = re.exec(s))) o[m[1].toLowerCase()] = m[2]; return o; };
function splitExtinf(line) {
  let q = false;
  for (let i = 8; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === ',' && !q) return [line.slice(8, i), line.slice(i + 1).trim()];
  }
  return [line.slice(8), ''];
}
const EP_RE = /^(.*?)[\s._\-:|]*\bS(\d{1,2})\s*[._\- ]?\s*E(\d{1,3})\b(.*)$/i;
function kindOf(url, group, name) {
  const u = url.toLowerCase(), g = group.toLowerCase();
  if (/\/series\//.test(u) || EP_RE.test(name) || /\b(series|tv shows?)\b/.test(g)) return 'series';
  if (/\/movies?\//.test(u) || /\.(mp4|mkv|avi|mov|webm|m4v)(\?|$)/.test(u) || /\b(movies?|vod|films?|cinema)\b/.test(g)) return 'movie';
  return 'live';
}
export function parseM3U(text) {
  const out = { cats: [], live: [], movies: [], shows: [], epgUrl: '' };
  const catKeys = new Map(), showMap = new Map();
  const catFor = (kind, group) => {
    const key = `${kind}:${hash(group)}`;
    if (!catKeys.has(key)) { catKeys.set(key, true); out.cats.push({ key, kind, id: hash(group), name: clean(group) || 'Other' }); }
    return key;
  };
  let cur = null, n = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) { const a = attrs(line); out.epgUrl = (a['url-tvg'] || a['x-tvg-url'] || '').split(',')[0].trim(); continue; }
    if (line.startsWith('#EXTINF')) { const [a, title] = splitExtinf(line); const at = attrs(a); cur = { at, name: title || at['tvg-name'] || 'Untitled', group: at['group-title'] || '' }; continue; }
    if (line.startsWith('#EXTGRP:')) { if (cur && !cur.group) cur.group = line.slice(8).trim(); continue; }
    if (line.startsWith('#')) continue;
    const e = cur || { at: {}, name: line.split('/').pop(), group: '' };
    cur = null; n++;
    const group = e.group || 'Other', id = hash(line);
    const tt = (e.at['tvg-type'] || '').toLowerCase();
    const isEvent = tt === 'events' || tt === 'event';
    const kind = tt === 'live' ? 'live' : (/movie|vod/.test(tt) || isEvent) ? 'movie' : /show|series/.test(tt) ? 'series' : kindOf(line, group, e.name);
    const imdb = /^tt\d+$/.test(e.at['tvg-id'] || '') ? e.at['tvg-id'] : '';
    if (kind === 'live') {
      out.live.push({ id: 'l' + id, type: 'live', name: clean(e.name), raw: e.name, logo: e.at['tvg-logo'] || '', cat: catFor('live', group), num: +e.at['tvg-chno'] || out.live.length + 1, epgId: e.at['tvg-id'] || '', epgName: e.at['tvg-name'] || '', url: line, archive: !!(e.at.catchup || e.at['catchup-type']), archiveDays: +e.at['catchup-days'] || 0 });
    } else if (kind === 'movie') {
      const t = splitTitle(e.name);
      const cat = catFor('movie', isEvent ? `Replays: ${group}` : group);
      if (isEvent) out.cats.find((c) => c.key === cat).sportsVod = true;
      out.movies.push({ id: 'm' + (imdb || id), type: 'movie', name: e.name, ...t, imdb, logo: e.at['tvg-logo'] || '', cat, url: line, added: isEvent ? 3e9 - n : (t.year || 0) * 1e6 - n, sportsVod: isEvent || undefined });
    } else {
      const m = e.name.match(EP_RE);
      const byUrl = line.match(/\/(\d+)\/(\d+)\/?(?:\?.*)?$/);
      let show = m ? (m[1].replace(/[\s._\-:|]+$/, '').trim() || group) : group;
      if (tt && group !== 'Other') show = group;           // per-show groups: the group is the show
      const key = 's' + (imdb || hash(norm(show) + '|' + group));
      let sh = showMap.get(key);
      if (!sh) {
        const st = splitTitle(show);
        sh = { id: key, type: 'show', name: show, title: st.title, year: st.year, imdb, logo: e.at['tvg-logo'] || '', cat: catFor('series', tt ? 'TV Shows' : group), episodes: [], added: (st.year || 0) * 1e6 - n };
        showMap.set(key, sh); out.shows.push(sh);
      }
      const season = m ? +m[2] : byUrl ? +byUrl[1] : 1, episode = m ? +m[3] : byUrl ? +byUrl[2] : sh.episodes.length + 1;
      sh.episodes.push({ id: 'e' + id, type: 'episode', show: key, season, episode, title: m ? m[4].replace(/^[\s._\-:|]+/, '').trim() : '', logo: e.at['tvg-logo'] || '', url: line });
    }
  }
  for (const sh of out.shows) sh.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return out;
}

/** False for web pages and other markup a provider sends instead of a playlist. */
export const isPlaylist = (text) => { const t = text.replace(/^\uFEFF/, '').trimStart(); return !!t && t[0] !== '<'; };

/* ---------- Load & index ---------- */
function index(d) {
  lib = d;
  C.movies = d.movies; C.shows = d.shows;
  C.byId = new Map();
  for (const x of [...d.live, ...d.movies, ...d.shows]) C.byId.set(x.id, x);
  C.live = settings.mergeChannels === false ? d.live : mergeVariants(d.live);
  for (const sh of d.shows) for (const ep of sh.episodes || []) C.byId.set(ep.id, ep);
  const counts = new Map();
  for (const x of [...C.live, ...d.movies, ...d.shows]) counts.set(x.cat, (counts.get(x.cat) || 0) + 1);
  C.cats = new Map(); C.catList = { live: [], movie: [], series: [] };
  for (const c of d.cats) {
    c.count = counts.get(c.key) || 0;
    if (!c.count) continue;
    C.cats.set(c.key, c); C.catList[c.kind].push(c);
  }
  C.epgUrl = d.epgUrl;
}
/* ---------- One channel per channel ----------
   Providers list the same channel several times in a category ("ESPN FHD", "ESPN HD", "ESPN (Backup)").
   Lists show one of them; the others stay reachable (by id, for favorites and history) and are kept as
   alternates the player switches to when a stream fails. Only names that differ by quality or
   backup markers are merged, so "ESPN 2" stays separate from "ESPN". */
const VARIANT = /\b(?:f?hd|uhd|sd|4k|8k|hevc|h\.?26[45]|1080[pi]?|720p|2160p|[56]0 ?fps|backup|bkp?|alt|alternate|raw)\b(?:\s*\d\b)?/g;
const variantKey = (ch) => ch.cat + '|' + norm(ch.name).replace(VARIANT, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function variantScore(ch) {
  const n = norm(ch.name);
  if (/\b(backup|bkp?|alt|alternate)\b/.test(n)) return 0;
  if (/\b(fhd|1080)/.test(n)) return 4;
  if (/\bhd\b|720p/.test(n)) return 3;
  if (/\b(uhd|4k|8k|2160p)\b/.test(n)) return 1.5;   // heavy streams stutter on TV boxes
  if (/\bsd\b/.test(n)) return 1;
  return 2;
}
function mergeVariants(list) {
  const groups = new Map();
  for (const ch of list) {
    delete ch.alts; delete ch.dupOf;
    const k = variantKey(ch);
    if (!k.split('|')[1]) continue;
    (groups.get(k) || groups.set(k, []).get(k)).push(ch);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const order = [...g].sort((a, b) => variantScore(b) - variantScore(a));
    const main = order[0];
    main.alts = order.slice(1).map((c) => c.id);
    for (const c of order.slice(1)) {
      c.dupOf = main.id;
      // The one shown takes guide, logo and catch-up details from the others when it lacks them.
      main.epgId ||= c.epgId; main.epgName ||= c.epgName; main.logo ||= c.logo;
      if (c.archive && !main.archive) { main.archive = c.archive; main.archiveDays = c.archiveDays; }
    }
  }
  return list.filter((c) => !c.dupOf);
}
/** The channel's streams in the order to try them: itself, then its alternates. */
export const variants = (ch) => [ch, ...(ch.alts || []).map((id) => C.byId.get(id)).filter(Boolean)];

// Bump CATALOG_VERSION whenever parsing changes so browsers drop libraries built by older versions.
const CATALOG_VERSION = 5;   // 5: libraries saved from a web page instead of a playlist are reloaded
export const sourceSig = (s) => s ? hash(JSON.stringify([CATALOG_VERSION, s.type, s.server, s.username, s.url, s.urls || expandLinks(s.url || '')])) : '';

/** allowStale: open with the saved library even if it is due a refresh (the caller then refreshes it in the background). */
export async function loadCatalog(src, { force = false, allowStale = false, step = () => {} } = {}) {
  C.source = src;
  C.base = src.type === 'xtream' ? xtreamBase(src.server) : '';
  const sig = sourceSig(src);
  const cached = await idb.get('catalog');
  // Event channels are renamed per game, so section-list providers are refreshed every 30 minutes.
  const ttl = src.urls?.length || expandLinks(src.url || '') ? 30 * 60e3 : 12 * 3600e3;
  if (!force && cached?.sig === sig && (allowStale || Date.now() - cached.at < ttl)) {
    index(cached.d); C.account = cached.account; C.loadedAt = cached.at; C.fromSaved = true; await mergeSavedShows(src); addEventListings();
    return { fromCache: true, stale: Date.now() - cached.at >= ttl };
  }
  let d;
  if (src.type === 'xtream') d = await loadXtream(src, step);
  else if (src.type === 'demo') { const { demoData } = await import('./demo.js'); d = demoData(); }
  else {
    const urls = src.urls?.length ? src.urls : (expandLinks(src.url || '') || [src.url]);
    step(urls.length > 1 ? `Downloading ${urls.length} lists (live TV, movies, shows)…` : 'Downloading playlist…', 'Large libraries can take a minute the first time');
    const texts = src.text != null ? [src.text] : await Promise.all(urls.map((u) => fetchText(u).catch((e) => (urls.length > 1 ? '' : Promise.reject(e)))));
    // A provider that has moved or dropped the list often answers with a web page. Its lines would be read as streams.
    const lists = texts.filter(isPlaylist);
    if (!lists.length) throw new NetError(texts.some((t) => t.trim()) ? 'That link did not return a playlist (the provider sent a web page). Check it in VLC, or get the current M3U link from your provider.' : 'The playlist was empty.');
    d = parseM3U(lists.join('\n'));
    if (!d.live.length && !d.movies.length && !d.shows.length) throw new NetError('No channels or videos were found in that playlist.');
    // New episodes push older ones off the first TV page onto page 2, which is only read again by Refresh List.
    // Keep what the last copy had, so nothing drops out in between.
    if (!force && cached?.sig === sig && showsListOf(src)) addShows(d, { shows: cached.d.shows, cats: cached.d.cats });
  }
  index(d); C.loadedAt = Date.now(); C.fromSaved = false;
  addEventListings();
  await idb.set('catalog', { sig, at: C.loadedAt, d, account: C.account });
  await mergeSavedShows(src);
  return { fromCache: false };
}

/* ---------- TV shows past the first page ----------
   Section-list providers split TV shows into pages of 5,000 episodes (…/m3u8/tvshows/2, /3, …), up to ~60 pages.
   loadCatalog reads page 1, the newest, and so picks up new episodes at every refresh. The rest load in the
   background once, on first start, and are saved apart from the library (which refreshes every 30 minutes, so it
   stays small) and merged into it. They are read again only when someone taps Refresh List in Settings. */
const SHOW_PAGE = 5000;
let lib = null;   // the library last indexed, so later pages can be merged into it
export const showsListOf = (src) => (src?.urls?.length ? src.urls : expandLinks(src?.url || '') || []).find((u) => /\/tvshows$/.test(u)) || '';
function addShows(d, more) {
  const cats = new Set(d.cats.map((c) => c.key)), have = new Map(d.shows.map((s) => [s.id, s]));
  for (const c of more.cats) if (!cats.has(c.key)) { cats.add(c.key); d.cats.push(c); }
  for (const sh of more.shows) {
    const cur = have.get(sh.id);
    if (!cur) { have.set(sh.id, sh); d.shows.push(sh); continue; }
    const eps = new Set(cur.episodes.map((e) => e.id));
    let added = false;
    for (const e of sh.episodes) if (!eps.has(e.id)) { e.show = cur.id; cur.episodes.push(e); added = true; }
    if (added) cur.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
  }
}
async function mergeSavedShows(src) {
  const tv = showsListOf(src);
  if (!tv || !lib) return;
  const saved = await idb.get('shows-more');
  if (saved?.list === tv && saved.shows?.length) { addShows(lib, saved); index(lib); }
}
let loadingShows = false;
/** Loads TV show pages 2 onwards, if they were never loaded or force is set. Resolves true when the library gained shows. */
export async function loadMoreShows({ force = false } = {}) {
  const src = C.source, tv = showsListOf(src);
  if (!tv || !lib || src.text != null || loadingShows) return false;
  const saved = await idb.get('shows-more');
  if (!force && saved?.list === tv) return false;
  loadingShows = true;
  try {
    const more = { list: tv, at: 0, shows: [], cats: [] };
    for (let page = 2; page <= 200; page++) {
      // Past the last page the provider answers 404 or a web page. Any other failure saves nothing, so the next start tries again.
      const text = await fetchText(`${tv}/${page}`).catch((e) => { if (/answered 404/.test(e.message)) return ''; throw e; });
      if (!isPlaylist(text)) break;
      const d = parseM3U(text);
      addShows(more, d);
      if (d.shows.reduce((n, s) => n + s.episodes.length, 0) < SHOW_PAGE) break;   // the last page
      await new Promise((r) => setTimeout(r, 0));
    }
    if (C.source !== src) return false;   // signed out or switched link meanwhile
    more.at = Date.now();
    await idb.set('shows-more', more);
    if (!more.shows.length) return false;
    // A refresh starts from the fresh first page, so titles the provider dropped go too.
    const base = force ? (await idb.get('catalog'))?.d : null;
    if (C.source !== src) return false;
    addShows(base || lib, more); index(base || lib); addEventListings();
    return true;
  } finally { loadingShows = false; }
}

/* ---------- Stream URLs ---------- */
export function liveExt() {
  const formats = C.account?.user_info?.allowed_output_formats || [];
  return settings.preferHls && formats.includes('m3u8') ? 'm3u8' : (formats.includes('ts') || !formats.length ? 'ts' : formats[0]);
}
export function streamUrl(item) {
  if (item.url) return item.url;
  const s = C.source; if (!s || s.type !== 'xtream') return '';
  const u = encodeURIComponent(s.username), p = encodeURIComponent(s.password);
  if (item.type === 'live') return `${C.base}/live/${u}/${p}/${item.sid}.${liveExt()}`;
  if (item.type === 'movie') return `${C.base}/movie/${u}/${p}/${item.sid}.${item.ext || 'mp4'}`;
  if (item.type === 'episode') return `${C.base}/series/${u}/${p}/${item.sid}.${item.ext || 'mp4'}`;
  return '';
}
/** Catch-up (timeshift) URL for a past programme on an archive channel. */
export function catchupUrl(ch, prog) {
  const s = C.source;
  if (!s || s.type !== 'xtream' || !ch.archive) return '';
  const tz = C.account?.server_info?.timezone || 'UTC';
  let start;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(prog.s)).map((x) => [x.type, x.value]));
    start = `${p.year}-${p.month}-${p.day}:${p.hour}-${p.minute}`;
  } catch {
    const d = new Date(prog.s), z = (n) => String(n).padStart(2, '0');
    start = `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())}:${z(d.getUTCHours())}-${z(d.getUTCMinutes())}`;
  }
  const dur = Math.ceil((prog.e - prog.s) / 60000);
  return `${C.base}/timeshift/${encodeURIComponent(s.username)}/${encodeURIComponent(s.password)}/${dur}/${start}/${ch.sid}.ts`;
}
export const canCatchup = (ch, prog, now = Date.now()) => ch.archive && C.source?.type === 'xtream' && prog.e < now && prog.s > now - Math.max(1, ch.archiveDays || 1) * 86400e3;

/* ---------- Guide (XMLTV) ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m).trim();
const tag = (body, t) => { const m = body.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return m ? unxml(m[1]) : ''; };
function xmltvTime(s) {
  const m = String(s).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return NaN;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) t -= (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(3, 5)) * 60000;
  return t;
}
/** Regex-based XMLTV parser: much lighter than DOMParser on 50–100 MB provider guides. */
export function parseXmltv(text, wanted) {
  const channels = {};
  for (const m of text.matchAll(/<channel\s+id="([^"]*)"[^>]*>([\s\S]*?)<\/channel>/g)) {
    const id = unxml(m[1]);
    channels[id] = { names: [...m[2].matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)].map((x) => unxml(x[1])), icon: (m[2].match(/<icon\s+src="([^"]*)"/) || [])[1] || '' };
  }
  const now = Date.now(), from = now - 3 * 86400e3, to = now + 4 * 86400e3, progs = {};
  for (const m of text.matchAll(/<programme\s+([^>]*)>([\s\S]*?)<\/programme>/g)) {
    const a = attrs(m[1]);
    const ch = unxml(a.channel || '');
    if (wanted && !wanted.has(ch) && !wanted.has(norm(ch))) continue;
    const s = xmltvTime(a.start), e = xmltvTime(a.stop);
    if (!(e > from && s < to)) continue;
    const b = m[2];
    (progs[ch] ||= []).push({
      s, e, t: tag(b, 'title') || 'Untitled', st: tag(b, 'sub-title'), d: tag(b, 'desc'),
      c: [...b.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((x) => unxml(x[1])).slice(0, 3),
      i: (b.match(/<icon\s+src="([^"]*)"/) || [])[1] || '',
      ep: (b.match(/<episode-num\s+system="onscreen"[^>]*>([\s\S]*?)<\/episode-num>/) || [])[1] || '',
      r: (b.match(/<rating[^>]*>\s*<value>([\s\S]*?)<\/value>/) || [])[1] || '',
      live: /<live\s*\/?>/.test(b), nw: /<new\s*\/?>/.test(b),
    });
  }
  for (const k in progs) progs[k].sort((x, y) => x.s - y.s);
  return { channels, progs, at: Date.now() };
}
/**
 * Event channels: providers rename these per game, e.g. "(CA) Dazn 06: NFL Game Pass: Bills @ Rams Oct 12 08:15 PM".
 * We turn the name into a guide listing (matchup + start time) when the guide has nothing for that channel.
 */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function eventListing(name) {
  const m = name.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+\d{4})?\s+(?:@\s*)?(\d{1,2}):(\d{2})\s*([AP]M)?/i);
  const vs = /\b(vs\.?|v\.?|@|at)\b/i.test(name);
  if (!m && !vs) return null;
  let title = name.replace(/^\s*(\(\w{2}\)\s*)?[\w+.\s|]{0,24}?\s\d{1,4}\s*:\s*/, '').replace(/^[^|]{1,20}\|\s*/, '');
  if (m) title = title.replace(m[0], '');
  title = title.replace(/\s*:\s*\w{2,6}\s*\d*\s*$/, '').replace(/\s*@\s*$/, '').replace(/\s{2,}/g, ' ').trim() || name;
  if (!m) return { t: title, s: 0, e: 0, timeless: true };
  const now = new Date();
  let h = +m[3] % 12; if ((m[5] || '').toUpperCase() === 'PM') h += 12; if (!m[5] && +m[3] >= 12) h = +m[3];
  const d = new Date(now.getFullYear(), MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2], h, +m[4]);
  if (d - now > 200 * 86400e3) d.setFullYear(d.getFullYear() - 1);
  return { t: title, s: d.getTime(), e: d.getTime() + 3 * 3600e3 };
}
export function addEventListings() {
  const now = Date.now();
  for (const ch of C.live) {
    if (C.epg.get(ch.id)?.some((p) => p.e > now - 6 * 3600e3)) continue;
    if (!/event|ppv|pass|dazn|fanatiz|flsp/i.test(catName(ch.cat) + ' ' + ch.name)) continue;
    const ev = eventListing(ch.raw || ch.name);
    if (!ev) continue;
    const s = ev.timeless ? now - 30 * 60e3 : ev.s, e = ev.timeless ? now + 3 * 3600e3 : ev.e;
    C.epg.set(ch.id, [{ s, e, t: ev.t, st: '', d: `${ev.t}${ev.timeless ? '' : ` · starts ${new Date(s).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`} on ${ch.name.split(/\s{2,}|:/)[0]}`, c: ['Sports'], i: '', ep: '', r: '', live: true, event: true }]);
  }
}

export function applyGuide(g) {
  C.epg = new Map(); C.epgAt = g?.at || 0;
  addEventListings();
  if (!g) return;
  const byNorm = new Map();
  for (const [id, c] of Object.entries(g.channels)) { byNorm.set(norm(id), id); c.names.forEach((n) => byNorm.set(norm(n), id)); }
  for (const id of Object.keys(g.progs)) if (!byNorm.has(norm(id))) byNorm.set(norm(id), id);
  for (const ch of C.live) {
    const id = (ch.epgId && g.progs[ch.epgId] && ch.epgId) || byNorm.get(norm(ch.epgId)) || byNorm.get(norm(ch.epgName)) || byNorm.get(norm(ch.name));
    if (id && g.progs[id]) C.epg.set(ch.id, g.progs[id]);
    if (id && !ch.logo && g.channels[id]?.icon) ch.logo = g.channels[id].icon;
  }
  addEventListings();
}
export async function loadGuide({ url, text, force = false, step = () => {} } = {}) {
  const src = url || C.epgUrl;
  const cached = await idb.get('guide');
  if (!force && !text && cached && cached.src === src && Date.now() - cached.g.at < 6 * 3600e3) { applyGuide(cached.g); return cached.g; }
  // An older saved guide (up to two days) shows straight away while the new one downloads.
  if (!force && !text && cached && cached.src === src && Date.now() - cached.g.at < 48 * 3600e3) {
    applyGuide(cached.g);
    loadGuide({ url: src, force: true }).then(() => dispatchEvent(new CustomEvent('mq:render'))).catch(() => {});
    return cached.g;
  }
  if (!src && !text) return null;
  step('Loading TV guide…', 'This can take a little while for large guides');
  const xml = text ?? await fetchText(src);
  const wanted = new Set();
  for (const ch of C.live) { if (ch.epgId) { wanted.add(ch.epgId); wanted.add(norm(ch.epgId)); } }
  const g = parseXmltv(xml, wanted.size > 20 ? wanted : null);
  if (!Object.keys(g.progs).length && wanted.size > 20) Object.assign(g, parseXmltv(xml, null));
  await idb.set('guide', { src, g });
  applyGuide(g);
  return g;
}
/** Xtream fallback: fetch now/next for one channel when the full guide has nothing. */
export async function shortEpg(ch) {
  if (C.epg.get(ch.id)?.some((p) => p.e > Date.now()) || C.source?.type !== 'xtream') return;
  try {
    const j = await xapi(C.source, { action: 'get_short_epg', stream_id: ch.sid, limit: 6 });
    const dec = (s) => { try { return decodeURIComponent(escape(atob(s || ''))); } catch { return s || ''; } };
    const list = (j?.epg_listings || []).map((p) => ({ s: (+p.start_timestamp || Date.parse(p.start)) * (p.start_timestamp ? 1000 : 1), e: (+p.stop_timestamp || Date.parse(p.end)) * (p.stop_timestamp ? 1000 : 1), t: dec(p.title), d: dec(p.description), c: [], i: '', st: '', ep: '', r: '' })).filter((p) => p.e > p.s);
    if (list.length) C.epg.set(ch.id, list);
  } catch { /* guide is optional */ }
}
export function nowNext(ch, t = Date.now()) {
  const list = C.epg.get(ch.id);
  if (!list) return {};
  const i = list.findIndex((p) => p.e > t);
  if (i < 0) return {};
  const now = list[i].s <= t ? list[i] : null;
  return { now, next: now ? list[i + 1] : list[i] };
}

/* ---------- Search ---------- */
export function search(q, limit = 40) {
  const n = norm(q);
  if (!n) return { live: [], movies: [], shows: [], progs: [] };
  const words = n.split(' ');
  const hit = (s) => { const t = norm(s); return words.every((w) => t.includes(w)); };
  const live = C.live.filter((x) => visible(x) && hit(x.name)).slice(0, limit);
  const movies = C.movies.filter((x) => visible(x) && hit(x.title)).slice(0, limit);
  const shows = C.shows.filter((x) => visible(x) && hit(x.title)).slice(0, limit);
  const progs = [];
  const now = Date.now();
  for (const ch of C.live) {
    if (!visible(ch)) continue;
    for (const p of C.epg.get(ch.id) || []) {
      if (p.e > now - 3600e3 && p.s < now + 2 * 86400e3 && hit(p.t + ' ' + p.st)) progs.push({ ch, p });
    }
    if (progs.length > 200) break;
  }
  progs.sort((a, b) => a.p.s - b.p.s);
  return { live, movies, shows, progs: progs.slice(0, limit) };
}

/** Upcoming or live programmes on sports channels matching words (team names, leagues). */
export function findGames(q, days = 2) {
  const words = norm(q).split(' ').filter(Boolean);
  const now = Date.now(), out = [];
  for (const ch of C.live) {
    if (!visible(ch) || !isSportsItem(ch)) continue;
    for (const p of C.epg.get(ch.id) || []) {
      if (p.e < now || p.s > now + days * 86400e3) continue;
      const t = norm(`${p.t} ${p.st} ${p.d}`);
      if (!words.length || words.every((w) => t.includes(w))) out.push({ ch, p });
    }
  }
  return out.sort((a, b) => a.p.s - b.p.s);
}
