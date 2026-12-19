// Title details: provider info (Xtream get_vod_info / get_series_info) enriched with TMDB when a key is set.
import { C, xapi } from './catalog.js';
import { settings } from './user.js';
import { idb, norm, store } from './util.js';
import { net } from './net.js';
import { streamBase, tmdbSeasons } from './library.js';

const mem = new Map();
const TMDB = 'https://api.themoviedb.org/3';
const img = (p, size = 'w500') => (p ? `https://image.tmdb.org/t/p/${size}${p}` : '');
const list = (s) => String(s || '').split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
const yt = (v) => (v ? (String(v).startsWith('http') ? v : `https://www.youtube.com/watch?v=${v}`) : '');

/* ---------- TMDB transport: your server's tmdb.php (key in config.php) or a key saved in this browser ---------- */
export const TM = { server: false };
export async function checkTmdbServer() {
  try {
    const u = new URL('tmdb.php?status=1', location.href); if (net.key) u.searchParams.set('key', net.key);
    const r = await fetch(u, { cache: 'no-store' });
    TM.server = r.ok && !!(await r.json()).enabled;
  } catch { TM.server = false; }
  return TM.server;
}
export const tmdbOn = () => TM.server || !!settings.tmdbKey?.trim();

export async function tmdb(path, params = {}) {
  const key = settings.tmdbKey?.trim();
  try {
    if (TM.server && !key) {
      const u = new URL('tmdb.php', location.href);
      u.searchParams.set('p', path);
      if (net.key) u.searchParams.set('key', net.key);
      for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) u.searchParams.set(k, v);
      const r = await fetch(u);
      return r.ok ? r.json() : null;
    }
    if (!key) return null;
    const bearer = key.length > 40;
    const u = new URL(TMDB + path);
    if (!bearer) u.searchParams.set('api_key', key);
    for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) u.searchParams.set(k, v);
    const r = await fetch(u, bearer ? { headers: { Authorization: `Bearer ${key}` } } : {});
    return r.ok ? r.json() : null;
  } catch { return null; }
}
export { img };

/** Exact TMDB match from an IMDb id (tt1234567). */
async function tmdbFromImdb(imdb, kind) {
  if (!imdb) return null;
  const f = await tmdb(`/find/${imdb}`, { external_source: 'imdb_id' });
  const hit = kind === 'tv' ? (f?.tv_results?.[0] || f?.tv_episode_results?.[0] && { id: f.tv_episode_results[0].show_id }) : f?.movie_results?.[0];
  return hit || null;
}

/* ---------- Poster lookups for libraries without artwork: batched through the server, cached per browser ---------- */
const posterCache = store.get('mq.posters', {});
let posterSave, batch = [], batchT;
const savePosters = () => { clearTimeout(posterSave); posterSave = setTimeout(() => store.set('mq.posters', posterCache), 1500); };
function flushPosters() {
  const take = batch.splice(0, 50);
  if (!take.length) return;
  const u = new URL('tmdb.php', location.href);
  u.searchParams.set('posters', [...new Set(take.map((x) => x.imdb))].join(','));
  if (net.key) u.searchParams.set('key', net.key);
  fetch(u).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((map) => {
    for (const x of take) { if (x.imdb in map) posterCache[x.imdb] = map[x.imdb] || ''; x.resolve(posterCache[x.imdb] ? img(posterCache[x.imdb], 'w342') : ''); }
    savePosters();
  });
  if (batch.length) flushPosters();
}
export async function posterFor(imdb, kind) {
  if (!imdb || !tmdbOn()) return '';
  if (imdb in posterCache) return posterCache[imdb] ? img(posterCache[imdb], 'w342') : '';
  if (TM.server && !settings.tmdbKey) {
    return new Promise((resolve) => { batch.push({ imdb, resolve }); clearTimeout(batchT); batchT = setTimeout(flushPosters, 80); });
  }
  const hit = await tmdbFromImdb(imdb, kind);
  posterCache[imdb] = hit?.poster_path || '';
  savePosters();
  return posterCache[imdb] ? img(posterCache[imdb], 'w342') : '';
}

async function tmdbDetails(kind, { id, title, year, imdb }) {
  let tid = id;
  if (!tid && imdb) tid = (await tmdbFromImdb(imdb, kind))?.id;
  if (!tid && title) {
    const s = await tmdb(`/search/${kind}`, { query: title, [kind === 'tv' ? 'first_air_date_year' : 'year']: year || '' });
    tid = s?.results?.[0]?.id;
    if (!tid && year) tid = (await tmdb(`/search/${kind}`, { query: title }))?.results?.[0]?.id;
  }
  if (!tid) return null;
  const extra = kind === 'tv' ? 'aggregate_credits,videos,keywords,content_ratings,similar,external_ids' : 'credits,videos,keywords,release_dates,similar,external_ids';
  const d = await tmdb(`/${kind}/${tid}`, { append_to_response: extra });
  if (!d) return null;
  const credits = kind === 'tv' ? d.aggregate_credits : d.credits;
  const trailer = (d.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer') || (d.videos?.results || []).find((v) => v.site === 'YouTube');
  let cert = '';
  if (kind === 'tv') cert = (d.content_ratings?.results || []).find((r) => r.iso_3166_1 === 'US')?.rating || '';
  else cert = (d.release_dates?.results || []).find((r) => r.iso_3166_1 === 'US')?.release_dates?.find((x) => x.certification)?.certification || '';
  return {
    title: d.title || d.name || '', poster_path: d.poster_path, tmdbId: tid, imdbId: d.imdb_id || d.external_ids?.imdb_id || '', seasonsMeta: (d.seasons || []).map((x) => ({ n: x.season_number, name: x.name, count: x.episode_count })), plot: d.overview, tagline: d.tagline,
    poster: img(d.poster_path), backdrop: img(d.backdrop_path, 'w1280'),
    rating: d.vote_average ? +d.vote_average.toFixed(1) : 0, votes: d.vote_count,
    genres: (d.genres || []).map((g) => g.name),
    released: d.release_date || d.first_air_date || '', lastAired: d.last_air_date || '',
    runtime: d.runtime || d.episode_run_time?.[0] || 0, status: d.status || '',
    seasonsCount: d.number_of_seasons, episodesCount: d.number_of_episodes,
    network: (d.networks || d.production_companies || []).slice(0, 2).map((n) => n.name).join(', '),
    creators: (d.created_by || []).map((c) => c.name),
    language: (d.spoken_languages || []).map((l) => l.english_name).slice(0, 3).join(', ') || d.original_language?.toUpperCase(),
    country: (d.production_countries || []).map((c) => c.name).slice(0, 2).join(', '),
    cert, trailer: trailer ? yt(trailer.key) : '',
    keywords: ((d.keywords?.keywords || d.keywords?.results) || []).slice(0, 10).map((k) => k.name),
    cast: (credits?.cast || []).slice(0, 16).map((c) => ({ name: c.name, role: c.character || c.roles?.[0]?.character || '', photo: img(c.profile_path, 'w185') })),
    crew: (credits?.crew || []).filter((c) => /Director|Writer|Screenplay|Producer|Original Music Composer|Director of Photography|Creator/.test(c.job || c.jobs?.[0]?.job || '')).slice(0, 8)
      .map((c) => ({ name: c.name, role: c.job || c.jobs?.[0]?.job, photo: img(c.profile_path, 'w185') })),
    similarTitles: (d.similar?.results || []).map((x) => norm(x.title || x.name)),
    similarRaw: (d.similar?.results || []).filter((x) => x.poster_path).slice(0, 16),
  };
}

/** Merge: provider fields first, TMDB fills gaps and adds people photos. */
function merge(p, t) {
  if (!t) return p;
  const pick = (a, b) => (a && (!Array.isArray(a) || a.length) ? a : b);
  return {
    ...t, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v && (!Array.isArray(v) || v.length))),
    plot: pick(p.plot, t.plot), poster: pick(p.poster, t.poster), backdrop: pick(t.backdrop, p.backdrop),
    cast: t.cast?.length ? t.cast : p.cast, crew: t.crew?.length ? t.crew : p.crew,
    genres: pick(p.genres, t.genres), rating: p.rating || t.rating, trailer: p.trailer || t.trailer,
    keywords: t.keywords, similarTitles: t.similarTitles, tmdbId: t.tmdbId,
  };
}

export async function movieInfo(m) {
  if (mem.has(m.id)) return mem.get(m.id);
  const saved = await idb.get('meta:' + m.id);
  if (saved && Date.now() - saved.at < 7 * 86400e3 && (saved.tmdb || !tmdbOn())) { mem.set(m.id, saved.v); return saved.v; }
  let p = { plot: '', poster: m.logo, backdrop: '', cast: [], crew: [], genres: [], rating: m.rating || 0, released: m.year ? String(m.year) : '', runtime: 0, trailer: '', tech: '' };
  if (C.source?.type === 'xtream' && m.sid) {
    try {
      const j = await xapi(C.source, { action: 'get_vod_info', vod_id: m.sid });
      const i = j?.info || {};
      const v = i.video || {}, a = i.audio || {};
      p = {
        ...p,
        plot: i.plot || i.description || '', poster: i.movie_image || i.cover_big || m.logo,
        backdrop: (Array.isArray(i.backdrop_path) ? i.backdrop_path[0] : i.backdrop_path) || '',
        cast: list(i.cast || i.actors).map((name) => ({ name, role: '', photo: '' })),
        crew: list(i.director).map((name) => ({ name, role: 'Director', photo: '' })),
        genres: list(i.genre), rating: +i.rating || p.rating, released: i.releasedate || i.release_date || p.released,
        runtime: i.duration_secs ? Math.round(i.duration_secs / 60) : 0, trailer: yt(i.youtube_trailer), country: i.country || '',
        tech: [v.height ? `${v.height}p` : '', v.codec_name?.toUpperCase(), a.codec_name?.toUpperCase(), a.channels ? (a.channels > 2 ? `${a.channels === 6 ? '5.1' : a.channels + 'ch'}` : 'Stereo') : ''].filter(Boolean).join(' · '),
        tmdbHint: i.tmdb_id || m.tmdb,
      };
    } catch { /* provider info is optional */ }
  }
  const t = await tmdbDetails('movie', { id: m.tmdbId || p.tmdbHint, title: m.title, year: m.year, imdb: m.imdb });
  if (t?.imdbId && !m.imdb) m.imdb = t.imdbId;
  const v = merge(p, t);
  mem.set(m.id, v); idb.set('meta:' + m.id, { at: Date.now(), tmdb: !!t, v });
  return v;
}

export async function showInfo(sh) {
  if (mem.has(sh.id)) return mem.get(sh.id);
  let p = { plot: sh.plot || '', poster: sh.logo, backdrop: sh.backdrop || '', cast: list(sh.cast).map((name) => ({ name, role: '', photo: '' })), crew: [], genres: list(sh.genre), rating: sh.rating || 0, released: sh.year ? String(sh.year) : '', trailer: '', seasons: [] };
  if (C.source?.type === 'xtream' && sh.sid) {
    try {
      const j = await xapi(C.source, { action: 'get_series_info', series_id: sh.sid });
      const i = j?.info || {};
      p = {
        ...p, plot: i.plot || p.plot, poster: i.cover || p.poster,
        backdrop: (Array.isArray(i.backdrop_path) ? i.backdrop_path[0] : i.backdrop_path) || p.backdrop,
        cast: list(i.cast).map((name) => ({ name, role: '', photo: '' })), crew: list(i.director).map((name) => ({ name, role: 'Director', photo: '' })),
        genres: list(i.genre), rating: +i.rating || p.rating, released: i.releaseDate || i.release_date || p.released,
        runtime: +i.episode_run_time || 0, trailer: yt(i.youtube_trailer), tmdbHint: i.tmdb || sh.tmdb,
      };
      const eps = j?.episodes || {};
      const seasonMeta = Object.fromEntries((j?.seasons || []).map((s) => [String(s.season_number), s]));
      p.seasons = Object.keys(eps).sort((a, b) => +a - +b).map((n) => ({
        n: +n, name: seasonMeta[n]?.name || `Season ${n}`,
        episodes: (eps[n] || []).map((e) => {
          const ep = {
            id: 'e' + e.id, sid: e.id, type: 'episode', show: sh.id, season: +n, episode: +e.episode_num || 0,
            title: (e.title || '').replace(new RegExp(`^.*?S0?${n}\\s*E0?${e.episode_num}\\s*[-:]?\\s*`, 'i'), '') || `Episode ${e.episode_num}`,
            plot: e.info?.plot || '', still: e.info?.movie_image || '', duration: +e.info?.duration_secs || 0,
            released: e.info?.releasedate || e.info?.air_date || '', ext: e.container_extension || 'mp4', rating: +e.info?.rating || 0,
          };
          C.byId.set(ep.id, ep);
          return ep;
        }),
      }));
    } catch { /* fall through to whatever we have */ }
  }
  if (!p.seasons.length && sh.episodes?.length) {
    const by = new Map();
    for (const e of sh.episodes) { if (!by.has(e.season)) by.set(e.season, []); by.get(e.season).push(e); }
    p.seasons = [...by.entries()].map(([n, episodes]) => ({ n, name: `Season ${n}`, episodes }));
  }
  const t = await tmdbDetails('tv', { id: sh.tmdbId || p.tmdbHint, title: sh.title, year: sh.year, imdb: sh.imdb });
  if (t?.imdbId && !sh.imdb) sh.imdb = t.imdbId;
  // Every season and episode from TMDB, playable through the provider's IMDb links (not just the few in its list).
  if (t && streamBase()) {
    const full = await tmdbSeasons(sh, t.tmdbId, t.seasonsMeta).catch(() => null);
    if (full?.length) p.seasons = full;
  }
  if (t && sh.imdb && !p.seasons.some((s) => s.episodes.some((e) => e.plot))) {
    // Episode titles, plots and stills for M3U shows come from TMDB's season data.
    await Promise.all(p.seasons.slice(0, 12).map(async (s) => {
      const sd = await tmdb(`/tv/${t.tmdbId}/season/${s.n}`);
      for (const e of s.episodes) {
        const te = sd?.episodes?.find((x) => x.episode_number === e.episode);
        if (te) Object.assign(e, { title: e.title || te.name, plot: te.overview, still: img(te.still_path, 'w300'), released: te.air_date, duration: (te.runtime || 0) * 60 });
      }
    }));
  }
  const v = merge(p, t);
  v.seasons = p.seasons;
  mem.set(sh.id, v);
  return v;
}

/** "More like this": same category first, ranked by shared genre and TMDB's similar list. */
export function similar(item, info, n = 14) {
  const pool = item.type === 'show' ? C.shows : C.movies;
  const g = new Set((info?.genres || []).map((x) => x.toLowerCase()));
  const sim = new Set(info?.similarTitles || []);
  return pool.filter((x) => x.id !== item.id).map((x) => {
    let score = x.cat === item.cat ? 2 : 0;
    if (sim.has(norm(x.title))) score += 5;
    if (x.genre) for (const k of String(x.genre).toLowerCase().split(/\s*,\s*/)) if (g.has(k)) score += 1;
    return [score, x];
  }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0] || (b[1].rating || 0) - (a[1].rating || 0)).slice(0, n).map(([, x]) => x);
}
