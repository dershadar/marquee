// Page renderers for the nine sections plus search and My List.
import { draw } from './morph.js';
import { $, esc, icon, solid, fmtTime, fmtDay, fmtDur, fmtClock, plural, norm, hue } from './util.js';
import { imgSrc } from './net.js';
import { C, visible, visibleCats, sportsCats, isSportsItem, isSportsCat, catName, nowNext, canCatchup, search, findGames } from './catalog.js';
import { data, isFav, progress, pct, hasReminder, currentProfile } from './user.js';
import { art, logoBox, tile, shelf, chanRow, chunked, chips, emptyState, gameCard } from './components.js';
import { findGamesAll, filterGames } from './sports.js';
import { markets, currentMarket, marketStations, stateStations, myLocalChannels } from './locals.js';
import { movieInfo } from './meta.js';
import { onDemand, row, discover, similar, searchAll, MOVIE_ROWS, TV_ROWS, NETWORKS, EXTRA_GENRES, streamBase } from './library.js';
import { T, loadTeams, loadScores, matchup, matchupArt, eventArt, sportIcon, GROUP_LEAGUE, GROUP_SPORT } from './teams.js';
import { srv, listBase } from './server.js';
import { hubTeams, teamKey, cityTheme, isCityGame, cityGames } from './hometeams.js';

export const V = {
  movies: { cat: 'all', sort: 'added', q: '', mode: '', gsort: 'popularity.desc', genre: '', net: '' },
  shows: { cat: 'all', sort: 'added', q: '', mode: '', gsort: 'popularity.desc', genre: '', net: '' },
  live: { cat: 'all', q: '' },
  guide: { cat: 'all', day: 0, offset: 0, sel: null },
  sportsLive: { cat: 'all', q: '', when: 'live', sport: 'all', league: 'all' },
  local: { state: '', team: '' },
  sportsVod: { cat: 'all', q: '', g: 'all' },
  search: { q: '' },
  heroI: 0,
};

const clock = () => `<span class="clock" data-clock>${fmtTime(Date.now())}</span>`;
const pageHead = (title, sub = '', tools = '') => `<header class="page-head"><h1>${esc(title)}</h1>${sub ? `<span class="sub">${sub}</span>` : ''}<div class="tools">${tools}${clock()}</div></header>`;
const sortItems = (list, sort) => {
  const l = [...list];
  if (sort === 'added') l.sort((a, b) => (b.added || 0) - (a.added || 0));
  else if (sort === 'az') l.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === 'year') l.sort((a, b) => (b.year || 0) - (a.year || 0));
  else if (sort === 'rating') l.sort((a, b) => (b.rating || 0) - (a.rating || 0));
  return l;
};
const sortSelect = (id, val) => `<label class="sr" for="${id}">Sort</label><select class="select" id="${id}" data-sort>${[['added', 'Recently added'], ['az', 'A–Z'], ['year', 'Newest'], ['rating', 'Top rated']].map(([v, l]) => `<option value="${v}"${v === val ? ' selected' : ''}>${l}</option>`).join('')}</select>`;

/* ---------- Continue watching (movies + episodes, restored from saved progress) ---------- */
export function continueItems() {
  return Object.entries(data.progress).filter(([, p]) => !p.done && p.t > 30).sort((a, b) => b[1].ts - a[1].ts).map(([id, p]) => {
    if (C.byId.has(id)) return C.byId.get(id);
    if (p.show && C.byId.has(p.show)) return { id, type: 'episode', show: p.show, season: p.s, episode: p.e, title: p.title };
    return null;
  }).filter((x) => x && visible(x.type === 'episode' ? C.byId.get(x.show) : x)).slice(0, 20);
}
const myListItems = () => {
  const ids = [...data.favorites, ...Object.values(data.lists).flatMap((l) => l.ids)];
  return [...new Set(ids)].map((id) => C.byId.get(id)).filter((x) => x && x.type !== 'live' && visible(x));
};

/* ---------- Home ---------- */
function homeGames() {
  const live = filterGames(findGamesAll(), { when: 'soon' }).slice(0, 12);
  if (!live.length) return '';
  return `<section class="shelf"><div class="shelf-head"><h2>Games on now</h2><span class="live-tag">LIVE</span><a class="more" href="#sports-live">All games</a></div><div class="strip games-strip">${live.map(gameCard).join('')}</div></section>`;
}
function heroItems() {
  const cont = continueItems().filter((x) => x.type === 'movie').slice(0, 2);
  const fresh = [...C.movies].filter(visible).sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 12).filter((m) => m.logo || m.imdb);
  const out = [...cont];
  for (const m of fresh) { if (out.length >= 5) break; if (!out.includes(m)) out.push(m); }
  if (out.length < 5) for (const s of [...C.shows].filter(visible).sort((a, b) => (b.added || 0) - (a.added || 0))) { if (out.length >= 5) break; out.push(s); }
  return out;
}
function heroHtml(items, i) {
  const it = items[i]; if (!it) return '';
  const p = progress(it.id);
  const resume = p && !p.done && p.t > 30;
  const eyebrow = resume ? `Continue watching · ${Math.max(1, Math.round((p.d - p.t) / 60))} min left` : it.type === 'show' ? `New in TV Shows · ${catName(it.cat)}` : `New in Movies · ${catName(it.cat)}`;
  return `<section class="hero" data-hero="${it.id}">
    <div class="hero-art" id="heroArt" style="background-image:url('${esc(imgSrc(it.backdrop || ''))}')"></div>
    <div class="hero-top">${clock()}<button class="btn small" data-go="#search">${icon('search')}Search</button></div>
    <div class="hero-body">
      <div class="eyebrow">${esc(eyebrow)}</div>
      <h1 class="hero-title">${esc(it.title)}</h1>
      <div class="hero-meta">${it.rating ? `<span class="rating">${solid.star}${(+it.rating).toFixed(1)}</span>` : ''}${[it.year, catName(it.cat), it.type === 'show' ? 'Series' : ''].filter(Boolean).map((x, k) => `${k ? '<span class="dotsep"></span>' : ''}<span>${esc(x)}</span>`).join('')}</div>
      <p id="heroPlot">${esc(it.plot || '')}</p>
      <div class="row">
        ${it.type === 'movie' ? `<button class="btn primary" data-play="${it.id}">${solid.play}${resume ? 'Resume' : 'Play'}</button>` : `<a class="btn primary" href="#show/${it.id}">${solid.play}Watch</a>`}
        <button class="btn" data-add="${it.id}">${icon('plus')}My List</button>
        <a class="btn" href="#${it.type === 'show' ? 'show' : 'movie'}/${it.id}">Details</a>
      </div>
      ${resume ? `<div class="progress-line"><i style="width:${pct(it.id)}%"></i></div>` : ''}
    </div>
    <div class="hero-dots">${items.map((_, k) => `<button data-hero-i="${k}" aria-label="Featured ${k + 1}" aria-current="${k === i}"></button>`).join('')}</div>
  </section>`;
}
export async function fillHero() {
  const h = $('[data-hero]'); if (!h) return;
  const it = C.byId.get(h.dataset.hero); if (!it || it.type !== 'movie') return;
  const info = await movieInfo(it).catch(() => null);
  if (!info || $('[data-hero]')?.dataset.hero !== it.id) return;
  if (info.backdrop) $('#heroArt').style.backgroundImage = `url('${imgSrc(info.backdrop)}')`;
  if (info.plot) $('#heroPlot').textContent = info.plot;
}
export function renderHome(v) {
  const items = heroItems();
  V.heroItems = items; V.heroI %= Math.max(1, items.length);
  const liveVisible = C.live.filter(visible);
  const favCh = data.favorites.map((id) => C.byId.get(id)).filter((x) => x?.type === 'live' && visible(x));
  const recentCh = data.history.map((h) => C.byId.get(h.id)).filter((x) => x?.type === 'live' && visible(x));
  // Home reads top to bottom like a TV service: what you were watching, your channels, what's live,
  // then what's new. Rows are capped, there are no counts, and a row needs a few titles to appear.
  const onNow = [...new Set([...recentCh, ...liveVisible.filter((c) => nowNext(c).now)])].filter((c) => !favCh.includes(c)).slice(0, 16);
  const byAdded = (l) => [...l].filter(visible).sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 24);
  const bigCats = visibleCats('movie').filter((c) => !isSportsCat(c) && !c.sportsVod && c.count >= 8).sort((a, b) => b.count - a.count).slice(0, 2);
  const homeRow = (title, list, o = {}) => (list.length >= (o.min ?? 3) ? shelf(title, list, { count: false, ...o }) : '');
  draw(v, heroHtml(items, V.heroI) + `<div class="rows">
    ${homeRow('Continue watching', continueItems(), { min: 1 })}
    ${homeRow('Your channels', favCh.slice(0, 20), { min: 1, more: '#live' })}
    ${homeRow('Live now', onNow, { more: '#guide', extra: '<span class="live-tag">LIVE</span>' })}
    ${homeGames()}
    ${homeRow('My List', myListItems(), { min: 1, more: '#list' })}
    ${homeRow('Your local channels', myLocalChannels(), { min: 1, more: '#local' })}
    ${homeRow('New movies', byAdded(C.movies), { more: '#movies' })}
    ${homeRow('New shows', byAdded(C.shows), { more: '#shows' })}
    ${onDemand() ? asyncShelf('home-tm', 'Trending movies', async () => (await row('movie', '/trending/movie/week')).items, '#movies') + asyncShelf('home-tt', 'Trending shows', async () => (await row('tv', '/trending/tv/week')).items, '#shows') : ''}
    ${bigCats.map((c) => homeRow(c.name, C.movies.filter((m) => m.cat === c.key && visible(m)).slice(0, 24), { more: '#movies' })).join('')}
  </div>`);
  fillHero();
}

/* ---------- Movies & TV shows ---------- */
const GENRES = {
  movie: [[28, 'Action'], [12, 'Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [99, 'Documentary'], [18, 'Drama'], [10751, 'Family'], [14, 'Fantasy'], [36, 'History'], [27, 'Horror'], [10402, 'Music'], [9648, 'Mystery'], [10749, 'Romance'], [878, 'Sci-Fi'], [53, 'Thriller'], [10752, 'War'], [37, 'Western']],
  tv: [[10759, 'Action & Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [99, 'Documentary'], [18, 'Drama'], [10751, 'Family'], [10762, 'Kids'], [9648, 'Mystery'], [10764, 'Reality'], [10765, 'Sci-Fi & Fantasy'], [10766, 'Soap'], [10768, 'War & Politics'], [37, 'Western']],
};
const skeleton = (n = 7) => '<span class="art" style="opacity:.3"></span>'.repeat(n);
// Rows filled from TMDB (trending and so on) are kept for 30 minutes, so redrawing a page shows them at
// once instead of flashing placeholders and downloading them again.
const shelfCache = new Map();
export function asyncShelf(id, title, load, more = '') {
  const hit = shelfCache.get(id);
  if (hit && Date.now() - hit.at < 30 * 60e3) return shelf(title, hit.items, { more, count: false }).replace('<section class="shelf"', `<section class="shelf" id="${id}"`);
  setTimeout(async () => {
    let items = [];
    try { items = await load(); shelfCache.set(id, { at: Date.now(), items }); } catch { /* leave empty */ }
    const el = document.getElementById(id);
    if (el) el.outerHTML = (shelf(title, items, { more, count: false }) || '').replace('<section class="shelf"', `<section class="shelf" id="${id}"`);
  }, 0);
  return `<section class="shelf" id="${id}"><div class="shelf-head"><h2>${esc(title)}</h2></div><div class="strip">${skeleton()}</div></section>`;
}
function providerGrid(v, kind, st, key, isMovie) {
  const pool = (isMovie ? C.movies : C.shows).filter((x) => !C.cats.get(x.cat)?.sportsVod);
  const cats = visibleCats(kind).filter((c) => !c.sportsVod);
  let list = pool.filter((x) => visible(x) && (st.cat === 'all' || x.cat === st.cat));
  if (st.q) { const n = norm(st.q); list = list.filter((x) => norm(x.title).includes(n)); }
  list = sortItems(list, st.sort);
  return { list, pick: chips([{ value: 'all', label: 'All', n: pool.filter(visible).length }, ...cats.map((c) => ({ value: c.key, label: c.name, n: c.count }))], st.cat, `data-set-${key}`, 'Category'), html: `
    ${list.length ? '<div class="grid" id="grid"></div>' : emptyState('Nothing here', st.q ? 'No titles match that filter.' : 'Your provider has no titles in this category.')}` };
}
// Each visit to the app deals a different mix of Discover rows (genres, networks, pages of the classics), so the
// pages don't look the same every time. The mix holds for the session, so going back to a page keeps its rows.
let seed = (Math.random() * 2 ** 31) | 0;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const DEAL = {};
const dealt = (key, list, n) => (DEAL[key] ||= [...list].map((x) => [rand(), x]).sort((p, q) => p[0] - q[0]).slice(0, n).map((p) => p[1]));
const pageOf = (key, max) => (DEAL[key] ||= 1 + Math.floor(rand() * max));
/** The last few on-demand or matched titles the viewer watched, for "Because you watched" rows. */
function watchedSeeds(type) {
  const ids = [...Object.entries(data.progress).sort((p, q) => q[1].ts - p[1].ts).map(([id, p]) => p.show || id), ...data.history.map((h) => h.id)];
  const out = [];
  for (const id of ids) { const it = C.byId.get(id); if (it?.type === type && it.tmdbId && !out.includes(it)) out.push(it); if (out.length >= 2) break; }
  return out;
}
function renderLibrary(v, kind) {
  const isMovie = kind === 'movie', key = isMovie ? 'movies' : 'shows', tk = isMovie ? 'movie' : 'tv';
  const st = V[key];
  // Rows' "See all" links open the page already filtered: #shows/net:213, #movies/g:28.
  const arg = decodeURIComponent(location.hash).split('/')[1] || '';
  if (/^(net:\d+|g:(\d+|anime|japan))$/.test(arg)) {
    const [k, id] = arg.split(':');
    Object.assign(st, { mode: 'featured', genre: k === 'g' ? id : '', net: k === 'net' ? id : '', q: '' });
    history.replaceState(null, '', '#' + key);
  }
  const od = onDemand();
  const providerCount = (isMovie ? C.movies : C.shows).filter((x) => visible(x) && !C.cats.get(x.cat)?.sportsVod).length;
  // Discover (TMDB's rows, genres and networks) opens first; the provider's own titles are a pick away.
  const mode = od ? (st.mode || 'featured') : 'provider';
  const filtered = mode === 'featured' && (st.genre || st.net);
  const netWord = isMovie ? 'Streaming on' : 'Network';
  const picks = od ? chips([{ value: 'featured', label: 'Discover' }, ...(providerCount ? [{ value: 'provider', label: 'From your provider', n: providerCount }] : [])], mode, `data-mode-${key}`, 'Show')
    + chips([{ value: '', label: 'All genres' }, ...EXTRA_GENRES[tk].map(([id, n]) => ({ value: id, label: n })), ...GENRES[tk].map(([id, n]) => ({ value: id, label: n }))], st.genre || '', `data-genre-${key}`, 'Genre')
    + chips([{ value: '', label: isMovie ? 'All services' : 'All networks' }, ...NETWORKS[tk].map(([id, n]) => ({ value: id, label: n }))], st.net || '', `data-net-${key}`, netWord) : '';
  const searching = od && st.q.trim().length > 1;
  const sortSel = mode === 'provider' ? sortSelect(key + 'Sort', st.sort) : filtered ? `<label class="sr" for="${key}GSort">Sort</label><select class="select" id="${key}GSort" data-gsort="${key}">${[['popularity.desc', 'Popular'], ['vote_average.desc', 'Top rated'], [isMovie ? 'primary_release_date.desc' : 'first_air_date.desc', 'Newest']].map(([val, l]) => `<option value="${val}"${(st.gsort || 'popularity.desc') === val ? ' selected' : ''}>${l}</option>`).join('')}</select>` : '';
  const head = pageHead(isMovie ? 'Movies' : 'TV Shows', od && mode !== 'provider' ? (isMovie ? 'Every movie, ready to play' : 'Every series, every season') : plural(providerCount, isMovie ? 'title' : 'show'),
    `<input class="input search-input" type="search" placeholder="${od ? `Search all ${isMovie ? 'movies' : 'TV shows'}` : `Filter ${isMovie ? 'movies' : 'shows'}`}" value="${esc(st.q)}" data-filter="${key}" aria-label="Search">${sortSel}`);
  if (searching) {
    draw(v, `<div class="page">${head}<div class="pick-row">${picks}</div><div class="grid" id="grid">${skeleton(14)}</div></div>`);
    const q = st.q;
    searchAll(q).then((items) => {
      if (V[key].q !== q || !$('#grid')) return;
      const list = items.filter((x) => x.type === (isMovie ? 'movie' : 'show'));
      $('#grid').outerHTML = list.length ? `<div class="grid" id="grid">${list.map((x) => tile(x)).join('')}</div>` : emptyState('No results', `Nothing matches “${esc(q)}”.`);
    });
    return;
  }
  if (mode === 'provider') {
    const { list, pick, html } = providerGrid(v, isMovie ? 'movie' : 'series', st, key, isMovie);
    draw(v, `<div class="page">${head}<div class="pick-row">${picks}${pick}</div>${html}</div>`);
    if (list.length) chunked($('#grid'), list, (x) => tile(x));
    return;
  }
  if (filtered) {
    const want = JSON.stringify([st.genre, st.net, st.gsort]);
    draw(v, `<div class="page">${head}<div class="pick-row">${picks}</div><div class="grid" id="grid">${skeleton(14)}</div><button class="btn" data-act="more-genre" data-key="${key}" style="align-self:center" hidden>Load more</button></div>`);
    st.gpage = 1;
    discover(tk, { genre: st.genre, net: st.net, sort: st.gsort }).then((r) => {
      if (JSON.stringify([V[key].genre, V[key].net, V[key].gsort]) !== want || !$('#grid')) return;
      $('#grid').outerHTML = r.items.length ? `<div class="grid" id="grid">${r.items.map((x) => tile(x)).join('')}</div>` : emptyState('Nothing found', 'No titles match those filters. Try another genre or network.');
      const more = $('[data-act="more-genre"]'); if (more) more.hidden = r.pages <= 1;
    });
    return;
  }
  // Discover: what's new first, then rows that change from visit to visit.
  const rows = isMovie ? MOVIE_ROWS : TV_ROWS;
  const nets = dealt(key + 'nets', NETWORKS[tk].slice(0, isMovie ? 8 : 12), 3);
  const gens = dealt(key + 'gens', GENRES[tk].filter(([id]) => id !== 10766), 5);
  const net = (id) => NETWORKS[tk].find((n) => n[0] === id)[1];
  const fresh = asyncShelf(`row-${key}-new`, isMovie ? 'New releases' : 'New series', async () => (await discover(tk, { recent: isMovie ? 75 : 60, lang: 'en' })).items);
  const because = watchedSeeds(isMovie ? 'movie' : 'show').map((it) => asyncShelf(`row-${key}-like${it.tmdbId}`, `Because you watched ${it.title}`, async () => (await similar(tk, it.tmdbId)).items));
  const gems = asyncShelf(`row-${key}-gems`, 'Hidden gems', async () => (await discover(tk, { sort: 'vote_average.desc', votes: 150, maxVotes: 2500, lang: 'en', page: pageOf(key + 'gemp', 6) })).items.filter((x) => x.rating >= 7));
  const std = rows.map(([id, title, path]) => asyncShelf(`row-${key}-${id}`, title, async () => (await row(tk, path, id === 'top' ? { page: pageOf(key + 'topp', 5) } : {})).items));
  draw(v, `<div class="page" style="gap:34px">${head}<div class="pick-row">${picks}</div>
    ${providerCount ? shelf(isMovie ? 'New from your provider' : 'New episodes from your provider', sortItems((isMovie ? C.movies : C.shows).filter((x) => visible(x) && !C.cats.get(x.cat)?.sportsVod), 'added').slice(0, 30), { count: false }) : ''}
    ${std[0]}${fresh}${because.join('')}${std.slice(1, 2).join('')}
    ${nets.map(([id]) => asyncShelf(`row-${key}-n${id}`, `Popular on ${net(id)}`, async () => (await discover(tk, { net: id })).items, `#${key}/net:${id}`)).join('')}
    ${EXTRA_GENRES[tk].slice(0, isMovie ? 2 : 1).map(([gid, name]) => asyncShelf(`row-${key}-${gid}`, name, async () => (await discover(tk, { genre: gid, page: pageOf(key + gid, 3) })).items, `#${key}/g:${gid}`)).join('')}
    ${std.slice(2).join('')}${gems}
    ${gens.map(([gid, name]) => asyncShelf(`row-${key}-g${gid}`, name, async () => (await discover(tk, { genre: gid, page: pageOf(key + 'gp' + gid, 3) })).items, `#${key}/g:${gid}`)).join('')}
  </div>`);
}
export async function moreGenre(key) {
  const st = V[key], tk = key === 'movies' ? 'movie' : 'tv';
  st.gpage = (st.gpage || 1) + 1;
  const r = await discover(tk, { genre: st.genre, net: st.net, sort: st.gsort, page: st.gpage });
  $('#grid')?.insertAdjacentHTML('beforeend', r.items.map((x) => tile(x)).join(''));
  const b = $('[data-act="more-genre"]'); if (b) b.hidden = st.gpage >= r.pages;
}
export const renderMovies = (v) => renderLibrary(v, 'movie');
export const renderShows = (v) => renderLibrary(v, 'series');

/* ---------- Live TV ---------- */
export function liveList(cat, q = '', pool = C.live) {
  let list = pool.filter(visible);
  if (cat === 'fav') list = data.favorites.map((id) => C.byId.get(id)).filter((x) => x?.type === 'live' && visible(x));
  else if (cat === 'recent') list = data.history.map((h) => C.byId.get(h.id)).filter((x) => x?.type === 'live' && visible(x));
  else if (cat !== 'all') list = list.filter((c) => c.cat === cat);
  if (q) { const n = norm(q); list = list.filter((c) => norm(c.name).includes(n) || norm(nowNext(c).now?.t).includes(n)); }
  return list;
}
export function renderLive(v) {
  const st = V.live;
  const list = liveList(st.cat, st.q);
  const favN = data.favorites.filter((id) => C.byId.get(id)?.type === 'live').length;
  const groups = [{ key: 'all', name: 'All channels', count: C.live.filter(visible).length }, { key: 'fav', name: 'Favorites', count: favN }, { key: 'recent', name: 'Recently watched', count: data.history.filter((h) => C.byId.get(h.id)?.type === 'live').length }];
  draw(v, `<div class="page">
    ${pageHead('Live TV', plural(list.length, 'channel'), `<input class="input search-input" type="search" placeholder="Find a channel or show" value="${esc(st.q)}" data-filter="live" aria-label="Find a channel"><button class="btn small" data-act="multiview">${icon('grid4')}Multiview</button>`)}
    <div class="split">
      <div class="side" role="group" aria-label="Channel groups">
        ${groups.map((g) => `<button data-set-live="${g.key}" aria-pressed="${st.cat === g.key}"><span>${esc(g.name)}</span><span class="n">${g.count}</span></button>`).join('')}
        <div class="side-title">Categories</div>
        ${visibleCats('live').map((c) => `<button data-set-live="${esc(c.key)}" aria-pressed="${st.cat === c.key}"><span>${esc(c.name)}</span><span class="n">${c.count}</span></button>`).join('')}
      </div>
      <div class="content">${list.length ? '<div class="chan-list" id="chanList"></div>' : emptyState(st.cat === 'fav' ? 'No favorite channels yet' : 'No channels', st.cat === 'fav' ? 'Tap the heart on any channel to keep it here and on Home.' : 'Nothing matches.')}</div>
    </div>
  </div>`);
  if (list.length) chunked($('#chanList'), list, chanRow, 80);
}

/* ---------- TV Guide ---------- */
export function guideChannels() {
  const g = V.guide;
  // Every channel is listed; ones without guide data still show (and play) with a "no listings" bar.
  let list = g.cat === 'locals' ? myLocalChannels() : liveList(g.cat === 'sports' ? 'all' : g.cat);
  if (g.cat === 'sports') list = list.filter(isSportsItem);
  if (g.cat === 'fav' && !list.length) { g.cat = 'all'; return guideChannels(); }
  return list;
}
function previewHtml() {
  const sel = V.guide.sel;
  const ch = sel && C.byId.get(sel.ch);
  const prog = ch && (C.epg.get(ch.id) || []).find((p) => p.s === sel.s);
  if (!ch || !prog) return `<section class="g-preview" id="gPreview"><span class="art wide"><span class="art-fallback" style="--h:40"><span>TV Guide</span></span></span><div><div class="eyebrow">Pick a programme</div><h2>What's on</h2><p class="muted">Select any programme to see details, watch live, catch up on past shows or set a reminder.</p></div></section>`;
  const now = Date.now(), isNow = prog.s <= now && prog.e > now, past = prog.e <= now;
  const cu = canCatchup(ch, prog);
  const left = isNow ? Math.round((prog.e - now) / 60000) : 0;
  return `<section class="g-preview" id="gPreview">
    <span style="position:relative;display:block">${art(ch, { wide: true, logo: !prog.i, src: prog.i || ch.logo, label: ch.name })}${isNow ? '<span class="tag-tl" style="color:var(--live)">● LIVE</span>' : ''}</span>
    <div style="display:flex;flex-direction:column;gap:10px;min-width:0">
      <div class="eyebrow">${esc(ch.name)}${ch.num ? ` · CH ${esc(ch.num)}` : ''}</div>
      <h2>${esc(prog.t)}</h2>
      <div class="meta"><span>${fmtDay(prog.s)}</span><span class="dotsep"></span><span>${fmtTime(prog.s)} – ${fmtTime(prog.e)}</span>${prog.c?.[0] ? `<span class="dotsep"></span><span>${esc(prog.c[0])}</span>` : ''}${isNow ? `<span class="dotsep"></span><span>${fmtDur(left * 60)} left</span>` : ''}${prog.ep ? `<span class="dotsep"></span><span>${esc(prog.ep)}</span>` : ''}${prog.nw ? '<span class="badge">NEW</span>' : ''}${prog.live ? '<span class="badge" style="color:var(--live);border-color:var(--live)">LIVE EVENT</span>' : ''}</div>
      ${prog.st ? `<b>${esc(prog.st)}</b>` : ''}
      <p class="clamp3" style="font-size:15px">${esc(prog.d || 'No description in the guide for this programme.')}</p>
      <div class="row">
        ${isNow ? `<button class="btn primary" data-play="${ch.id}">${solid.play}Watch live</button>${cu || ch.archive ? `<button class="btn" data-startover="${ch.id}|${prog.s}">${icon('restart')}Start over</button>` : ''}` : ''}
        ${past && cu ? `<button class="btn primary" data-catchup="${ch.id}|${prog.s}">${icon('replay')}Watch catch-up</button>` : ''}
        ${!isNow && !past ? `<button class="btn ${hasReminder(ch.id, prog.s) ? 'on' : 'primary'}" data-remind="${ch.id}|${prog.s}">${icon('bell')}${hasReminder(ch.id, prog.s) ? 'Reminder set' : 'Remind me'}</button>` : ''}
        ${!isNow ? `<button class="btn" data-play="${ch.id}">Watch channel</button>` : ''}
        <button class="btn${isFav(ch.id) ? ' on' : ''}" data-fav="${ch.id}">${isFav(ch.id) ? solid.heart : icon('heart')}Favorite</button>
      </div>
    </div>
  </section>`;
}
export function renderGuide(v) {
  if (!C.epg.size) {
    draw(v, `<div class="page">${pageHead('TV Guide')}${emptyState('No guide yet', C.source?.type === 'm3u' ? 'Your playlist didn\'t include a guide link. Add an XMLTV guide address in Settings.' : 'The guide hasn\'t loaded. Try reloading it in Settings.', '<a class="btn primary" href="#settings">Open Settings</a>')}</div>`);
    return;
  }
  const g = V.guide;
  const list = guideChannels();
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const base = g.day === 0 ? Math.floor((Date.now() - 30 * 60e3) / (30 * 60e3)) * 30 * 60e3 : dayStart.getTime() + g.day * 86400e3 + 17 * 3600e3;
  const start = base + g.offset * 3600e3, hours = 6, end = start + hours * 3600e3;
  const ppm = 6, x = (t) => ((t - start) / 60e3) * ppm;
  if (!g.sel) {
    const c0 = list[0]; const n0 = c0 && nowNext(c0).now;
    if (n0) g.sel = { ch: c0.id, s: n0.s };
    else { const c1 = list.find((c) => nowNext(c).now); if (c1) g.sel = { ch: c1.id, s: nowNext(c1).now.s }; }
  }
  const days = [-1, 0, 1, 2, 3].map((d) => ({ value: d, label: d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : fmtDay(dayStart.getTime() + d * 86400e3) }));
  const groups = [{ value: 'fav', label: 'Favorites' }, { value: 'locals', label: 'My locals' }, { value: 'all', label: 'All channels' }, { value: 'sports', label: 'Sports' }, ...visibleCats('live').filter((c) => C.live.some((ch) => ch.cat === c.key && C.epg.has(ch.id))).map((c) => ({ value: c.key, label: c.name }))];
  const shown = list.slice(0, V.guide.limit || 200);
  const now = Date.now();
  const rows = shown.map((c) => {
    const progs = (C.epg.get(c.id) || []).filter((p) => p.e > start && p.s < end);
    const blocks = progs.map((p) => {
      const l = Math.max(0, x(p.s)), w = Math.min(x(end), x(p.e)) - l;
      const cls = p.s <= now && p.e > now ? 'now' : p.e <= now ? 'past' : '';
      const sel = g.sel && g.sel.ch === c.id && g.sel.s === p.s ? ' sel' : '';
      const cu = p.e <= now && canCatchup(c, p);
      return `<button class="g-prog ${cls}${sel}" style="left:${l}px;width:${Math.max(w - 4, 6)}px" data-gsel="${c.id}|${p.s}" title="${esc(p.t)}"><b>${esc(p.t)}</b><small>${fmtTime(p.s)}${cu ? '<span class="cu">↺</span>' : ''}${hasReminder(c.id, p.s) ? icon('bell') : ''}</small></button>`;
    }).join('');
    return `<button class="g-chan" data-play="${c.id}" title="Watch ${esc(c.name)}"><span class="cnum">${esc(c.num)}</span>${logoBox(c)}<span class="nm">${esc(c.name)}</span></button><div class="g-row" style="width:${x(end)}px">${blocks || `<button class="g-prog" style="left:0;width:${x(end) - 4}px;background:#161418;color:var(--muted)" data-play="${c.id}"><b>${esc(c.name)}</b><small>No guide information · select to watch</small></button>`}</div>`;
  }).join('');
  draw(v, `<div class="page" style="gap:22px">
    ${previewHtml()}
    <div class="row">
      ${chips(days, g.day, 'data-set-gday', 'Day')}<span class="sep"></span>
      <button class="btn small" data-gshift="-3" aria-label="Earlier">‹ Earlier</button><button class="btn small" data-gshift="0">Now</button><button class="btn small" data-gshift="3" aria-label="Later">Later ›</button>
    </div>
    ${chips(groups, g.cat, 'data-set-gcat', 'Channel group')}
    <div class="g-wrap" id="gWrap"><div class="g-grid">
      <div class="g-corner"><span class="muted" style="font-size:13px;font-weight:700">${fmtDay(start)}</span></div>
      <div class="g-times" style="width:${x(end)}px">${Array.from({ length: hours * 2 }, (_, i) => `<span>${fmtTime(start + i * 30 * 60e3)}</span>`).join('')}</div>
      ${rows || '<div class="g-chan">No channels</div><div class="g-row"></div>'}
      ${now > start && now < end ? `<div class="g-now" style="left:${220 + x(now)}px"></div>` : ''}
    </div></div>
    ${list.length > shown.length ? `<button class="btn" data-act="guide-more" style="align-self:center">Show ${Math.min(200, list.length - shown.length)} more channels</button>` : ''}
  </div>`);
  const wrap = $('#gWrap'), nl = $('.g-now', wrap);
  if (nl) nl.style.left = $('.g-corner', wrap).offsetWidth + x(now) + 'px';
  if (now > start && now < end) wrap.scrollLeft = Math.max(0, x(now) - 120);
}
export function refreshPreview() { const p = $('#gPreview'); if (p) p.outerHTML = previewHtml(); }

/* ---------- Sports ---------- */
const refresh = () => dispatchEvent(new CustomEvent('mq:render'));
export function renderSportsLive(v) {
  const st = V.sportsLive;
  if (!T.ready) loadTeams().then((t) => t.ready && refresh());
  if (Date.now() - T.scoresAt > 60e3) loadScores().then((g) => g.length && refresh());
  const all = findGamesAll();
  const byWhen = filterGames(all, { when: st.when });
  const sportCounts = new Map(); for (const g of byWhen) sportCounts.set(g.sport, (sportCounts.get(g.sport) || 0) + 1);
  const sportList = [...sportCounts.entries()].sort((a, b) => b[1] - a[1]);
  if (st.sport !== 'all' && !sportCounts.has(st.sport)) st.sport = 'all';
  const bySport = filterGames(byWhen, { sport: st.sport });
  const leagueCounts = new Map(); for (const g of bySport) if (g.league) leagueCounts.set(g.league, (leagueCounts.get(g.league) || 0) + 1);
  if (st.league !== 'all' && !leagueCounts.has(st.league)) st.league = 'all';
  const games = filterGames(bySport, { league: st.league, q: st.q });
  const liveN = all.filter((g) => g.live).length;
  const whens = [['live', 'Live now'], ['soon', 'Next 3 hours'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['upcoming', 'Everything upcoming']];
  const pool = C.live.filter((c) => visible(c) && isSportsItem(c) && (st.cat === 'all' || c.cat === st.cat));
  draw(v, `<div class="page">
    ${pageHead('Sports Live', `${liveN} live now · ${all.length} games in the guide`, `<button class="btn small" data-act="multiview-games">${icon('grid4')}Watch 4 live games</button>`)}
    <div class="filters filters-inline">
      <div class="filter-row"><span class="label">When</span>${chips(whens.map(([value, label]) => ({ value, label, n: filterGames(all, { when: value }).length })), st.when, 'data-set-swhen', 'When')}</div>
      <div class="filter-row"><span class="label">Sport</span>${chips([{ value: 'all', label: 'All sports', n: byWhen.length }, ...sportList.map(([s, n]) => ({ value: s, label: s, n, html: sportIcon(s) }))], st.sport, 'data-set-ssport', 'Sport')}</div>
      ${leagueCounts.size ? `<div class="filter-row"><span class="label">League</span>${chips([{ value: 'all', label: 'All leagues' }, ...[...leagueCounts.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => ({ value: l, label: l, n }))], st.league, 'data-set-sleague', 'League')}</div>` : ''}
      <div class="filter-row grow"><span class="label">Search</span><input class="input search-input" type="search" placeholder="Team, title, league or channel, e.g. Browns, Lakers, UFC" value="${esc(st.q)}" data-filter="slive" aria-label="Search games"></div>
    </div>
    ${games.length ? `<div class="games">${games.slice(0, 120).map(gameCard).join('')}</div>`
      : emptyState(all.length ? 'No games match' : 'No games found yet', all.length ? 'Try a different time, sport or search.' : (C.epg.size ? 'Your guide has no games in this window.' : 'The TV guide is still loading. Games appear here as soon as it is ready.'))}
    ${games.length > 120 ? `<p class="muted">Showing the first 120 of ${games.length} games. Narrow it down with the filters.</p>` : ''}
    <section class="shelf"><div class="shelf-head"><h2>Sports channels</h2><span class="count">${pool.length}</span></div>
      ${chips([{ value: 'all', label: 'All' }, ...sportsCats('live').map((c) => ({ value: c.key, label: c.name, n: c.count }))], st.cat, 'data-set-slive', 'Channel category')}
      <div class="chan-list" id="chanList"></div></section>
  </div>`);
  if (pool.length) chunked($('#chanList'), pool, chanRow, 60);
}

/* ---------- Local channels ---------- */
const NET_TINT = { ABC: '#23252b', CBS: '#14315f', NBC: '#3b2a63', FOX: '#152a4a', CW: '#1f5a33', PBS: '#123f78', MyNetworkTV: '#1e3d73', Telemundo: '#6e1222', Univision: '#4a2370', 'UniMás': '#5a2a6e', ION: '#0d5560', Independent: '#3a3340' };
/** The Local page's team section for a market: its teams, their next games with the channels that carry them. */
function hubBand(cur) {
  // The page's only heading and its settings button: city, state and teams are all chosen in Edit settings.
  const head = `<div class="city-head"><span class="eyebrow">Local · ${esc(cur.state)}</span><h1>${esc(cur.city)}</h1></div><button class="btn small" data-act="hub-edit">${icon('gear')}Edit settings</button>`;
  if (!T.ready) { loadTeams().then((t) => t.ready && refresh()); return { theme: null, html: `<section class="city-band plain"><div class="city-top">${head}</div><p class="muted" style="margin:0">Loading teams…</p></section>` }; }
  const teams = hubTeams(cur), theme = teams.length ? cityTheme(teams) : null;
  if (!teams.length) return { theme, html: `<section class="city-band plain"><div class="city-top">${head}</div><p class="muted" style="margin:0">No teams picked for ${esc(cur.market)}. Choose Edit settings to add the ones you follow.</p></section>` };
  // Games come from the teams' ESPN schedules (the guide often has no listing for the provider's game channels),
  // each with the channels that carry it; without ESPN, from the guide.
  if (Date.now() - T.scoresAt > 60e3) loadScores().then((g) => g.length && refresh());
  const guideMine = findGamesAll().filter((g) => isCityGame(g, teams) && g.e > Date.now());
  const all = (cityGames(teams, guideMine) || guideMine).slice().sort((a, b) => (b.live - a.live) || a.s - b.s);
  const picked = teams.find((t) => teamKey(t) === V.local.team);
  const games = picked ? all.filter((g) => isCityGame(g, [picked])) : all;
  return { theme, html: `<section class="city-band">
      <div class="city-top">${head}</div>
      <div class="city-teams">${teams.map((t) => `<button class="city-team${V.local.team === teamKey(t) ? ' on' : ''}" data-cityteam="${esc(teamKey(t))}" aria-pressed="${V.local.team === teamKey(t)}" title="${esc(t.name)} · ${esc(t.league)}">${t.logo ? `<img src="${esc(imgSrc(t.logo))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span>${esc(t.nick || t.name)}</span><small>${esc(t.league)}</small></button>`).join('')}</div>
      ${games.length ? `<div class="games">${games.slice(0, 12).map(gameCard).join('')}</div>` : `<p class="muted" style="margin:0">No ${esc(picked ? picked.name : 'games for these teams')} in the next two weeks.</p>`}
    </section>` };
}

export function renderLocal(v) {
  const ms = markets();
  if (!ms.length) { draw(v, `<div class="page">${pageHead('Local Channels')}${emptyState('No local stations found', 'Your provider\'s playlist has no local stations with a city and state in the name.')}</div>`); return; }
  const cur = currentMarket();
  const list = marketStations(cur);
  const card = (s) => {
    const { now, next } = nowNext(s.ch);
    const p = now ? ((Date.now() - now.s) / (now.e - now.s)) * 100 : 0;
    const netName = s.network === 'Other' ? (s.ch.name.split('(')[0].trim() || 'Local') : s.network;
    const logo = imgSrc(s.ch.logo);
    return `<div class="net" role="button" tabindex="0" data-play="${s.ch.id}" style="--net:${NET_TINT[s.network] || `hsl(${hue(netName)} 35% 22%)`}">
      <span class="net-hero"><span class="net-word">${esc(netName)}</span>${logo ? `<img src="${esc(logo)}" alt="${esc(netName)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        ${now ? '<span class="live-dot" title="On now"></span>' : ''}</span>
      <span class="net-body">
        <span class="net-call">${esc(s.call)}<span class="muted"> · ${esc(netName)} · ${esc(s.city)}</span></span>
        ${now ? `<span class="net-now">${esc(now.t)}</span><span class="mini-bar" style="display:block"><i style="width:${p.toFixed(0)}%"></i></span><span class="muted" style="font-size:13px">${fmtTime(now.s)} – ${fmtTime(now.e)}${next ? ` · Next: ${esc(next.t)}` : ''}</span>` : `<span class="muted" style="font-size:13px">No guide information</span>`}
        <span class="row" style="gap:6px"><button class="btn primary small" data-play="${s.ch.id}">${solid.play}Watch</button><button class="icon-btn${isFav(s.ch.id) ? ' on' : ''}" data-fav="${s.ch.id}" aria-label="Favorite ${esc(s.ch.name)}">${isFav(s.ch.id) ? solid.heart : icon('heart')}</button></span>
      </span>
    </div>`;
  };
  const others = stateStations(cur.state, cur.market);
  const hub = hubBand(cur);
  draw(v, `<div class="page${hub.theme ? ' city-theme' : ''}"${hub.theme ? ` style="--city-base:${esc(hub.theme.base)};--city-accent:${esc(hub.theme.accent)}"` : ''}>
    ${hub.html}
    <div class="shelf-head"><h2>Local channels · ${esc(cur.market)}</h2><span class="count">${list.length}</span></div>
    <div class="nets">${list.map(card).join('')}</div>
    ${others.length ? `<section class="shelf"><div class="shelf-head"><h2>More in ${esc(cur.state)}</h2><span class="count">${others.length}</span></div><div class="chan-list" id="chanList"></div></section>` : ''}
  </div>`);
  if (others.length) chunked($('#chanList'), others.map((s) => s.ch), chanRow, 60);
}

/* ---------- Sports on Demand: the provider's whole replay library, searchable by team ---------- */
const RV = { groups: null, count: 0, status: null, polling: 0, cache: new Map(), loading: '' };
function replayItem([pos, g, t, u, played]) {
  const id = `rp${pos}`;
  let it = C.byId.get(id);
  if (!it) { it = { id, type: 'movie', title: t, name: t, url: `${streamBase()}/${u}`, cat: 'replays', group: g, replay: true, sportsVod: true, year: 0 }; C.byId.set(id, it); }
  if (played) { it.played = played * 1000; it.year = new Date(it.played).getFullYear(); }
  return it;
}
const playedOn = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
function replayCard(it) {
  const sport = GROUP_SPORT[it.group] || '';
  const m = matchup(it.title, GROUP_LEAGUE[it.group] || '');
  const pr = progress(it.id);
  return `<button class="tile rp" data-play="${it.id}" title="${esc(it.title)}">
    <span style="position:relative;display:block">${m ? matchupArt(m, { size: 'sm', sport }) : eventArt(it.title, sport, { size: 'sm' })}${it.played ? `<span class="tag-date">${esc(playedOn(it.played))}</span>` : ''}${pr && !pr.done ? `<span class="bar-b"><i style="width:${pct(it.id)}%"></i></span>` : ''}</span>
    <span><span class="t-title">${esc(it.title)}</span><span class="t-sub">${esc(it.group)}${it.played ? ` · Played ${esc(playedOn(it.played))}` : ''}${pr?.done ? ' · Watched' : ''}</span></span>
  </button>`;
}
async function replayGroups() {
  const r = await srv('sports.php?replays=groups');
  if (r.ok) { RV.groups = r.j.groups; RV.count = r.j.count; return true; }
  if (r.status === 409 || r.status === 400) {
    RV.status = r.j?.status || null;
    if (!RV.status?.building) { const b = await srv('sports.php?replays=build', { timeout: 300000 }); RV.status = b.j; if (b.ok && b.j?.ready && !b.j?.building) return replayGroups(); }
    if (!RV.polling) RV.polling = setInterval(async () => {
      const s = await srv('sports.php?replays=status'); RV.status = s.j;
      if (s.j?.ready && !s.j?.building) { clearInterval(RV.polling); RV.polling = 0; await replayGroups(); refresh(); }
    }, 5000);
    return false;
  }
  RV.groups = []; RV.status = { error: r.j?.error || 'unavailable' };
  return false;
}
/** Fills the results grid for the current search without redrawing the page (keeps the search box focused). */
export async function svodResults(more = false) {
  const st = V.sportsVod, grid = $('#svodGrid'); if (!grid) return;
  const k = `${st.g}|${st.q.trim().toLowerCase()}`;
  let res = RV.cache.get(k);
  if (!res || more) {
    const page = more && res ? res.page + 1 : 0;
    RV.loading = k;
    if (!more) grid.innerHTML = '<div class="muted" style="padding:20px 0"><span class="spin"></span></div>';
    const r = await srv(`sports.php?replays=search&g=${encodeURIComponent(st.g)}&q=${encodeURIComponent(st.q.trim())}&page=${page}`);
    if (RV.loading !== k) return;
    if (!r.ok) { grid.innerHTML = emptyState('Search failed', esc(r.j?.error || 'Try again in a moment.')); return; }
    const items = r.j.items.map(replayItem);
    res = { total: r.j.total, page, team: r.j.team, items: page ? [...(res?.items || []), ...items] : items };
    RV.cache.set(k, res);
  }
  if (!grid.isConnected) return;
  const dated = res.items.some((x) => x.played);
  $('#svodCount').textContent = (st.q.trim() ? `${plural(res.total, 'replay')} ${res.total === 1 ? 'matches' : 'match'} “${st.q.trim()}”` : plural(res.total, 'replay')) + (dated ? ` · newest first, dates from the ${res.team ? res.team + ' ' : ''}schedule` : '');
  grid.innerHTML = res.items.length ? res.items.map(replayCard).join('') : emptyState('No replays match', 'Try a team nickname (Steelers), a city, or pick a league.');
  $('#svodMore').hidden = res.items.length >= res.total;
}
export function renderSportsVod(v) {
  const st = V.sportsVod;
  if (listBase()) {
    if (!T.ready) loadTeams().then((t) => t.ready && route().startsWith('sports-vod') && refresh());
    if (!RV.groups) {
      draw(v, `<div class="page">${pageHead('Sports on Demand')}<div class="empty"><span class="spin"></span><h2>${RV.status?.building ? 'Building your replay library' : 'Loading replays'}</h2><p style="margin:0;max-width:60ch">${RV.status?.building ? 'Marquee is indexing every game your provider has (tens of thousands). This takes a minute or two the first time and then refreshes daily.' : 'One moment…'}</p></div></div>`);
      replayGroups().then((ok) => (ok || RV.status) && route().startsWith('sports-vod') && refresh());
      return;
    }
    if (RV.groups.length) {
      const lg = GROUP_LEAGUE[st.g];
      const teams = lg && T.ready ? T.teams.filter((t) => t.league === lg).sort((a, b) => a.name.localeCompare(b.name)) : [];
      draw(v, `<div class="page">
        ${pageHead('Sports on Demand', `${RV.count.toLocaleString()} replays · search any team`)}
        <div class="filters">
          <div class="filter-row"><span class="label">Search</span><input class="input search-input" type="search" placeholder="Any team, league or matchup: Steelers, Lakers, Real Madrid, UFC" value="${esc(st.q)}" data-filter="svod" aria-label="Search replays" style="width:min(560px,100%)"></div>
          <div class="filter-row"><span class="label">League</span>${chips([{ value: 'all', label: 'All', n: RV.count }, ...RV.groups.map(([g, n]) => ({ value: g, label: g, n, html: sportIcon(GROUP_SPORT[g] || '') }))], st.g, 'data-set-svg', 'League')}</div>
          ${teams.length && teams.length <= 140 ? `<div class="filter-row"><span class="label">Teams</span><div class="team-pick">${teams.map((t) => `<button class="team-btn${st.q.toLowerCase() === (t.nick || t.short).toLowerCase() ? ' on' : ''}" data-svod-team="${esc(t.nick || t.short)}" title="${esc(t.name)}"><span class="tlogo"><span class="tbadge" style="--tc:${esc(t.color || '#333')}">${esc(t.abbr)}</span>${t.logo ? `<img src="${esc(imgSrc(t.logo))}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span><span>${esc(t.short || t.nick)}</span></button>`).join('')}</div></div>` : ''}
        </div>
        <p class="muted" id="svodCount" style="margin:0 0 12px"></p>
        <div class="rp-grid" id="svodGrid"></div>
        <div class="row" style="justify-content:center;margin-top:18px"><button class="btn" id="svodMore" data-act="svod-more" hidden>Show more</button></div>
      </div>`);
      svodResults();
      return;
    }
  }
  // Provider without a server-side replay list: use the sports categories from its movie/series lists.
  const cats = [...sportsCats('movie'), ...sportsCats('series')];
  if (!cats.length) { draw(v, `<div class="page">${pageHead('Sports on Demand')}${emptyState('No sports replays found', 'None of your provider\'s movie or series categories look like sports. Pick them yourself in Settings → Categories.', '<a class="btn primary" href="#settings/categories">Choose sports categories</a>')}</div>`); return; }
  const keys = new Set(cats.map((c) => c.key));
  const words = norm(st.q).split(' ').filter(Boolean);
  const list = [...C.movies, ...C.shows].filter((x) => visible(x) && keys.has(x.cat) && (st.cat === 'all' || x.cat === st.cat) && (!words.length || words.every((w) => norm(`${x.title} ${catName(x.cat)}`).includes(w)))).sort((a, b) => (b.added || 0) - (a.added || 0));
  draw(v, `<div class="page">
    ${pageHead('Sports on Demand', plural(list.length, 'replay'))}
    <div class="filter-row" style="margin-bottom:12px"><input class="input search-input" type="search" placeholder="Search a team or league" value="${esc(st.q)}" data-filter="svodlocal" aria-label="Search replays" style="width:min(520px,100%)"></div>
    ${chips([{ value: 'all', label: 'All' }, ...cats.map((c) => ({ value: c.key, label: c.name, n: c.count }))], st.cat, 'data-set-svod', 'Category')}
    <div class="grid" id="grid"></div>
  </div>`);
  chunked($('#grid'), list, (x) => tile(x));
}
const route = () => decodeURIComponent(location.hash.slice(1)) || 'home';

/* ---------- My List ---------- */
export function renderMyList(v) {
  const favs = data.favorites.map((id) => C.byId.get(id)).filter((x) => x && visible(x));
  const favCh = favs.filter((x) => x.type === 'live'), favVod = favs.filter((x) => x.type !== 'live');
  const watched = Object.entries(data.progress).filter(([, p]) => p.done).sort((a, b) => b[1].ts - a[1].ts).map(([id]) => C.byId.get(id)).filter((x) => x?.type === 'movie');
  const listBlock = (id, l) => {
    const items = l.ids.map((x) => C.byId.get(x)).filter((x) => x && visible(x));
    const tools = `<span class="row" style="margin-left:auto"><button class="link-btn" data-act="list-rename" data-id="${id}">Rename</button><span class="muted">·</span><span id="del-${id}"><button class="link-btn" data-act="list-delete" data-id="${id}" style="color:var(--live)">Delete</button></span></span>`;
    return items.length ? shelf(l.name, items, { uniform: true, extra: `<span class="count">${items.length}</span>${tools}`, count: false, label: `Your list · ${l.name}` })
      : `<section class="shelf"><div class="shelf-head"><h2>${esc(l.name)}</h2>${tools}</div><p class="muted" style="margin:0">Empty. Use the + button on any channel, movie or show to add it here.</p></section>`;
  };
  draw(v, `<div class="page">
    ${pageHead('My List', `${currentProfile().name}'s favorites, lists and history`)}
    <form class="row" id="newList"><input class="input" id="newListName" placeholder="New list name, e.g. Game day" maxlength="50" aria-label="New list name" style="width:300px"><button class="btn primary small" type="submit">${icon('plus')}Create list</button></form>
    ${shelf('Continue watching', continueItems(), { uniform: true })}
    ${favCh.length ? shelf('Favorite channels', favCh, { uniform: true }) : ''}
    ${favVod.length ? shelf('Favorite movies & shows', favVod, { uniform: true }) : ''}
    ${!favs.length ? emptyState('Nothing saved yet', 'Tap the heart on a channel, movie or show to keep it here.') : ''}
    ${Object.entries(data.lists).map(([id, l]) => listBlock(id, l)).join('')}
    ${shelf('Watched', watched, { uniform: true })}
    ${data.reminders.filter((r) => r.e > Date.now()).length ? `<section class="shelf"><div class="shelf-head"><h2>Reminders</h2></div><div class="find-results">${data.reminders.filter((r) => r.e > Date.now()).sort((a, b) => a.s - b.s).map((r) => { const ch = C.byId.get(r.chId); return ch ? `<div class="find-row"><span class="mono" style="font-weight:700">${fmtDay(r.s).split(',')[0]} ${fmtTime(r.s)}</span><span><b>${esc(r.title)}</b><br><span class="muted" style="font-size:13px">${esc(ch.name)}</span></span><button class="btn small on" data-remind="${ch.id}|${r.s}">${icon('bell')}Remove</button></div>` : ''; }).join('')}</div></section>` : ''}
  </div>`);
}

/* ---------- Search ---------- */
/** Groups titles into rows by provider category, newest years first ("Movies 2025" before "Movies 2024"). */
function byCategory(list, kind) {
  const groups = new Map();
  for (const x of list) { const k = catName(x.cat) || kind; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  const yr = (k) => +(k.match(/\b(19|20)\d{2}\b/)?.[0] || 0);
  return [...groups.entries()].sort((a, b) => (yr(b[0]) - yr(a[0])) || (b[1].length - a[1].length) || a[0].localeCompare(b[0]));
}
export function renderSearch(v) {
  const q = V.search.q;
  const r = search(q, 2000);
  const total = r.live.length + r.movies.length + r.shows.length + r.progs.length;
  const rows = (list, kind) => byCategory(list, kind).map(([cat, items]) => shelf(cat, items, { label: new RegExp(kind.split(' ').pop().replace(/s$/, ''), 'i').test(cat) ? cat : `${kind} · ${cat}` })).join('');
  draw(v, `<div class="page">
    ${pageHead('Search')}
    <div class="search-bar"><input class="input" id="bigSearch" type="search" placeholder="Search channels, movies, shows and what's on TV" value="${esc(q)}" data-filter="search" aria-label="Search"${window.MQ_TV ? '' : ' autofocus'}>${window.MQAndroid?.canListen?.() ? `<button class="btn mic" data-act="voice" aria-label="Search by voice">${icon('mic')}Speak</button>` : ''}</div>
    ${!q ? `<p class="muted" style="margin:0">Searches channel names, movie and show titles, and the TV guide for the next two days. ${window.MQAndroid?.canListen?.() ? `Press <b>Speak</b>${window.MQ_TV ? ' (or the mic or search button on your remote)' : ''} and say a channel, a title, or “watch” and a channel to tune straight to it.` : 'Tip: press <b>/</b> anywhere to search.'}</p>` : !total && !onDemand() ? emptyState('No results', `Nothing matches “${esc(q)}”.`) : ''}
    ${shelf('Channels', r.live, { label: 'Live TV channels' })}
    ${r.progs.length ? `<section class="shelf"><div class="shelf-head"><h2>On TV</h2><span class="count">${r.progs.length}</span></div><div class="find-results">${r.progs.slice(0, 40).map(({ ch, p }) => `<div class="find-row"><span class="mono" style="font-weight:700">${p.s <= Date.now() && p.e > Date.now() ? '<span class="live-tag">NOW</span>' : `${fmtDay(p.s).split(',')[0]} ${fmtTime(p.s)}`}</span><span style="min-width:0"><b>${esc(p.t)}</b><br><span class="muted" style="font-size:13px">${esc(ch.name)}</span></span><button class="btn small" data-prog="${ch.id}|${p.s}">Details</button></div>`).join('')}</div></section>` : ''}
    ${rows(r.movies, 'Movies')}
    ${rows(r.shows, 'TV Shows')}
    ${q && onDemand() ? '<div id="odSearch"></div>' : ''}
  </div>`);
  // Titles your provider plays on demand, from the full movie and TV library.
  if (q && onDemand()) Promise.all([1, 2, 3].map((p) => searchAll(q, p).catch(() => []))).then((pages) => {
    const seen = new Set(), res = pages.flat().filter((x) => !seen.has(x.id) && seen.add(x.id));
    const box = $('#odSearch'); if (!box || V.search.q !== q) return;
    const mv = res.filter((x) => x.type === 'movie'), tv = res.filter((x) => x.type === 'show');
    box.outerHTML = shelf('Movies from the full library', mv, { label: 'On demand · Movies' }) + shelf('TV shows from the full library', tv, { label: 'On demand · TV Shows' }) || (total ? '' : emptyState('No results', `Nothing matches “${esc(q)}”.`));
  });
}
