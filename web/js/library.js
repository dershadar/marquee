// On-demand library: browse all of TMDB and play titles through the provider's IMDb-based stream links
// (…/api/stream/USER/PASS/movie/tt0068646 and …/tvshow/tt0903747/1/1).
import { C, expandLinks } from './catalog.js';
import { settings, data, saveData } from './user.js';
import { tmdb, tmdbOn, img } from './meta.js';

/** The provider's stream address prefix, derived from the playlist link. */
export function streamBase() {
  const s = settings.source;
  if (!s || s.type !== 'm3u') return '';
  const link = s.urls?.[0] || s.url || '';
  if (!expandLinks(link)) return '';
  try {
    const u = new URL(link);
    const m = u.pathname.match(/^(.*)\/api\/list\/([^/]+)\/([^/]+)/);
    return m ? `${u.origin}${m[1]}/api/stream/${m[2]}/${m[3]}` : '';
  } catch { return ''; }
}
export const onDemand = () => !!streamBase() && tmdbOn();

/* ---------- Items ---------- */
export function toItem(r, kind) {
  const isTv = kind === 'tv' || r.media_type === 'tv';
  const id = (isTv ? 'st' : 'mt') + r.id;
  const existing = C.byId.get(id);
  if (existing) return existing;
  const it = {
    id, type: isTv ? 'show' : 'movie', tmdbId: r.id, onDemand: true,
    title: r.title || r.name || 'Untitled', name: r.title || r.name || '',
    year: +String(r.release_date || r.first_air_date || '').slice(0, 4) || 0,
    logo: img(r.poster_path, 'w342'), backdrop: img(r.backdrop_path, 'w1280'),
    rating: r.vote_average ? +r.vote_average.toFixed(1) : 0, plot: r.overview || '', genreIds: r.genre_ids || [], lang: r.original_language || '',
    cat: isTv ? 'series:tmdb' : 'movie:tmdb', added: 0,
  };
  C.byId.set(id, it);
  return it;
}
/** Keeps a small copy of on-demand titles the viewer interacts with, so lists and progress survive reloads. */
export function remember(it) {
  if (!it?.onDemand) return;
  data.od ||= {};
  const { id, type, tmdbId, title, name, year, logo, backdrop, rating, plot, imdb } = it;
  data.od[id] = { id, type, tmdbId, title, name, year, logo, backdrop, rating, plot, imdb, onDemand: true, cat: type === 'show' ? 'series:tmdb' : 'movie:tmdb', ts: Date.now() };
  const keys = Object.keys(data.od);
  if (keys.length > 600) keys.sort((a, b) => data.od[a].ts - data.od[b].ts).slice(0, keys.length - 600).forEach((k) => delete data.od[k]);
  saveData();
}
export function hydrate() {
  for (const it of Object.values(data.od || {})) if (!C.byId.has(it.id)) C.byId.set(it.id, { ...it });
}

/* ---------- Browsing ---------- */
export const MOVIE_ROWS = [
  ['trending', 'Trending this week', '/trending/movie/week'],
  ['now', 'New in theaters', '/movie/now_playing'],
  ['popular', 'Popular', '/movie/popular'],
  ['top', 'Top rated', '/movie/top_rated'],
  ['upcoming', 'Coming soon', '/movie/upcoming'],
];
export const TV_ROWS = [
  ['trending', 'Trending this week', '/trending/tv/week'],
  ['airing', 'New episodes this week', '/tv/on_the_air'],
  ['popular', 'Popular', '/tv/popular'],
  ['top', 'Top rated', '/tv/top_rated'],
];
const rowCache = new Map();
export async function row(kind, path, params = {}) {
  const key = kind + path + JSON.stringify(params);
  if (rowCache.has(key)) return rowCache.get(key);
  const j = await tmdb(path, { language: 'en-US', ...params });
  const items = (j?.results || []).filter((r) => r.poster_path).map((r) => toItem(r, kind));
  const res = { items, page: j?.page || 1, pages: j?.total_pages || 1 };
  rowCache.set(key, res);
  return res;
}
let genreCache = {};
export async function genres(kind) {
  if (genreCache[kind]) return genreCache[kind];
  const j = await tmdb(`/genre/${kind}/list`, { language: 'en-US' });
  return (genreCache[kind] = j?.genres || []);
}
/* TV networks (TMDB network ids) and, for movies, the US streaming services they're on (TMDB provider ids). */
export const NETWORKS = {
  tv: [[213, 'Netflix'], [49, 'HBO'], [3186, 'Max'], [1024, 'Prime Video'], [2739, 'Disney+'], [453, 'Hulu'], [2552, 'Apple TV+'], [4330, 'Paramount+'], [3353, 'Peacock'],
    [2, 'ABC'], [6, 'NBC'], [16, 'CBS'], [19, 'FOX'], [71, 'The CW'], [14, 'PBS'], [174, 'AMC'], [88, 'FX'], [67, 'Showtime'], [318, 'Starz'],
    [47, 'Comedy Central'], [80, 'Adult Swim'], [56, 'Cartoon Network'], [13, 'Nickelodeon'], [54, 'Disney Channel'], [74, 'Bravo'], [210, 'HGTV'],
    [65, 'History'], [64, 'Discovery'], [43, 'National Geographic'], [4, 'BBC One']],
  movie: [[8, 'Netflix'], [1899, 'Max'], [9, 'Prime Video'], [337, 'Disney+'], [15, 'Hulu'], [350, 'Apple TV+'], [2303, 'Paramount+'], [386, 'Peacock'],
    [43, 'Starz'], [526, 'AMC+'], [99, 'Shudder'], [258, 'Criterion Channel'], [283, 'Crunchyroll'], [73, 'Tubi'], [300, 'Pluto TV']],
};
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
/**
 * TMDB's discover list, filtered by genre and network (or streaming service for movies), any of them optional.
 * "Newest" leaves out titles that haven't come out yet; recent: N keeps to the last N days.
 */
export function discover(kind, { genre = '', net = '', page = 1, sort = 'popularity.desc', recent = 0, votes, maxVotes, lang } = {}) {
  const tv = kind === 'tv', date = tv ? 'first_air_date' : 'primary_release_date';
  const p = { page, sort_by: sort, include_adult: 'false', 'vote_count.gte': votes ?? (sort === 'vote_average.desc' ? 300 : recent ? 5 : 20) };
  // Anime and Japanese live action are categories of their own: anime is Japanese animation, and plain
  // Animation leaves it out (TMDB can't exclude a language, so those are dropped from the results).
  if (genre === 'anime') Object.assign(p, { with_genres: 16, with_original_language: 'ja' });
  else if (genre === 'japan') Object.assign(p, { with_original_language: 'ja', without_genres: 16, 'vote_count.gte': Math.max(150, p['vote_count.gte']) });
  else if (genre) p.with_genres = genre;
  if (lang) p.with_original_language = lang;
  if (maxVotes) p['vote_count.lte'] = maxVotes;
  if (net && tv) p.with_networks = net;
  if (net && !tv) Object.assign(p, { with_watch_providers: net, watch_region: 'US', with_watch_monetization_types: 'flatrate|free|ads' });
  if (sort.startsWith(date) || recent) p[date + '.lte'] = today();
  if (recent) p[date + '.gte'] = daysAgo(recent);
  const res = row(kind, `/discover/${kind}`, p);
  return String(genre) === '16' ? res.then((r) => ({ ...r, items: r.items.filter((x) => x.lang !== 'ja') })) : res;
}
/** The two categories that aren't TMDB genres. */
export const EXTRA_GENRES = { movie: [['anime', 'Anime'], ['japan', 'Japanese movies']], tv: [['anime', 'Anime'], ['japan', 'Japanese dramas']] };
/** Titles like one the viewer watched. */
export const similar = (kind, tmdbId) => row(kind, `/${kind}/${tmdbId}/recommendations`);
export async function searchAll(q, page = 1) {
  const j = await tmdb('/search/multi', { query: q, page, include_adult: 'false', language: 'en-US' });
  return (j?.results || []).filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path).map((r) => toItem(r, r.media_type));
}

/* ---------- Playback addresses ---------- */
async function imdbFor(it) {
  if (it.imdb) return it.imdb;
  const isTv = it.type === 'show';
  const j = await tmdb(`/${isTv ? 'tv' : 'movie'}/${it.tmdbId}${isTv ? '/external_ids' : ''}`);
  it.imdb = j?.imdb_id || '';
  return it.imdb;
}
/** Gives a movie its stream address. Returns false when it can't be played on demand. */
export async function ensureMovieUrl(m) {
  if (m.url) return true;
  const base = streamBase();
  if (!base) return false;
  const imdb = await imdbFor(m);
  if (!imdb) return false;
  m.url = `${base}/movie/${imdb}`;
  return true;
}
/** Builds every season and episode from TMDB, each playable at …/tvshow/IMDB/SEASON/EPISODE. */
export async function tmdbSeasons(sh, tmdbId, seasonsMeta) {
  const base = streamBase();
  const imdb = await imdbFor({ ...sh, tmdbId, type: 'show' }).then((x) => (sh.imdb ||= x));
  if (!base || !imdb) return null;
  const metas = (seasonsMeta || []).filter((s) => s.n > 0 && s.count > 0);
  const seasons = await Promise.all(metas.map(async (s) => {
    const d = await tmdb(`/tv/${tmdbId}/season/${s.n}`, { language: 'en-US' });
    const today = new Date().toISOString().slice(0, 10);
    const eps = (d?.episodes || []).filter((e) => !e.air_date || e.air_date <= today).map((e) => {
      const ep = {
        id: `e${imdb}-${s.n}-${e.episode_number}`, type: 'episode', show: sh.id, season: s.n, episode: e.episode_number,
        title: e.name || `Episode ${e.episode_number}`, plot: e.overview || '', still: img(e.still_path, 'w300'),
        released: e.air_date || '', duration: (e.runtime || 0) * 60, rating: e.vote_average || 0,
        url: `${base}/tvshow/${imdb}/${s.n}/${e.episode_number}`,
      };
      C.byId.set(ep.id, ep);
      return ep;
    });
    return { n: s.n, name: s.name || `Season ${s.n}`, episodes: eps };
  }));
  return seasons.filter((s) => s.episodes.length);
}
