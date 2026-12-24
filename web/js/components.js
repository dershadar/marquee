// Reusable markup: artwork, tiles, shelves, channel rows, infinite grids.
import { $, esc, hue, icon, solid, fmtTime } from './util.js';
import { imgSrc } from './net.js';
import { C, nowNext, catName, canCatchup } from './catalog.js';
import { isFav, pct, progress, hasReminder } from './user.js';
import { posterFor } from './meta.js';
import { matchup, matchupArt, eventArt, scoreFor } from './teams.js';

export function art(item, { wide = false, logo = false, src, label, cls = '' } = {}) {
  const url = imgSrc(src ?? item?.logo);
  const name = label ?? item?.title ?? item?.name ?? '';
  const lookup = !url && item?.imdb && !wide ? ` data-imdb="${esc(item.imdb)}" data-kind="${item.type === 'show' ? 'tv' : 'movie'}"` : '';
  return `<span class="art${wide ? ' wide' : ''}${logo ? ' logo' : ''} ${cls}"${lookup}>
    <span class="art-fallback" style="--h:${hue(name)}"><span>${esc(name.slice(0, 48))}</span></span>
    ${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
  </span>`;
}
export const logoBox = (ch) => {
  const url = imgSrc(ch.logo);
  // Short brand-like first word (ABC, ESPN, HBO) reads better than initials of every word.
  const words = ch.name.replace(/^\s*\([^)]*\)\s*/, '').replace(/[^A-Za-z0-9& ]/g, ' ').split(' ').filter(Boolean);
  const ini = (/^[A-Z0-9&]{2,5}$/.test(words[0] || '') ? words[0] : words.slice(0, 2).map((w) => w[0]).join('')).toUpperCase();
  return `<span class="logo-box" style="background:hsl(${hue(ch.name)} 25% 14%)"><span>${esc(ini)}</span>${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
};

/** Poster tile (movie/show), wide tile (live channel or continue-watching episode). */
export function tile(item, { sub, wideArt, href } = {}) {
  if (!item) return '';
  if (item.type === 'live') {
    const { now, next } = nowNext(item);
    const p = now ? ((Date.now() - now.s) / (now.e - now.s)) * 100 : 0;
    return `<button class="tile" data-play="${item.id}" title="${esc(item.name)}">
      <span style="position:relative;display:block">${art(item, { wide: true, logo: true, label: item.name })}
        <span class="tag-tl">${esc(item.name)}</span>${now ? `<span class="bar-b live"><i style="width:${p.toFixed(0)}%"></i></span>` : ''}
        ${isFav(item.id) ? `<span class="tag-tr">${solid.heart}</span>` : ''}</span>
      <span><span class="t-title">${esc(now?.t || item.name)}</span><span class="t-sub">${esc(sub ?? (now ? `${fmtTime(now.s)}–${fmtTime(now.e)}${next ? ' · Next: ' + next.t : ''}` : catName(item.cat)))}</span></span>
    </button>`;
  }
  if (item.type === 'episode' || wideArt) {
    const show = item.type === 'episode' ? C.byId.get(item.show) : null;
    const pr = progress(item.id);
    const label = show ? show.title : item.title;
    return `<button class="tile" data-${item.type === 'episode' ? 'resume' : item.type === 'show' ? 'open' : 'play'}="${item.id}">
      <span style="position:relative;display:block">${art(show || item, { wide: true, src: item.still || item.backdrop || (show || item).logo, label })}
        <span class="bar-b"><i style="width:${pct(item.id)}%"></i></span>
        ${pr && !pr.done ? `<span class="tag-br">${Math.max(1, Math.round((pr.d - pr.t) / 60))} min left</span>` : ''}</span>
      <span><span class="t-title">${esc(label)}</span><span class="t-sub">${esc(sub ?? (item.type === 'episode' ? `S${item.season} E${item.episode}${item.title ? ' · ' + item.title : ''}` : item.year || ''))}</span></span>
    </button>`;
  }
  const p = pct(item.id);
  return `<${href ? `a href="${href}"` : 'button'} class="tile" data-open="${item.id}" title="${esc(item.title || item.name)}">
    <span style="position:relative;display:block">${art(item)}
      ${p ? `<span class="bar-b"><i style="width:${p}%"></i></span>` : ''}
      ${isFav(item.id) ? `<span class="tag-tr">${solid.heart}</span>` : ''}
      ${item.rating ? `<span class="tag-br">★ ${(+item.rating).toFixed(1)}</span>` : ''}</span>
    <span class="t-sub">${esc(sub ?? [item.year || '', catName(item.cat)].filter(Boolean).join(' · '))}</span>
  </${href ? 'a' : 'button'}>`;
}

/* ---------- Rows that slide left/right and keep loading more as you scroll ---------- */
const ROWS = new Map(); let rowSeq = 0;
const PAGE = 24;
export const resetRows = () => ROWS.clear();
// A row is drawn one shape throughout: in a row of wide tiles (episodes, channels) a movie or show gets wide art too,
// or its poster would stand twice as tall as everything beside it.
const rowTile = (r, x) => (r.uniform ? card(x) : tile(x, { sub: r.sub, wideArt: x._wide || (r.wide && x.type !== 'live') }));
/**
 * A titled row. Shows 24 items, adds more as you slide right, has arrow buttons, and a label
 * under the row with the category and which items you're looking at.
 */
export function shelf(title, items, { more, count = true, extra = '', sub, label, uniform = false } = {}) {
  if (!items?.length) return '';
  const wide = uniform || items[0].type === 'live' || items.some((x) => x.type === 'episode') || items[0]._wide;
  const id = `row${++rowSeq}`;
  const r = { items, sub, uniform, wide, shown: Math.min(PAGE, items.length), label: label ?? title };
  ROWS.set(id, r);
  return `<section class="shelf" data-row="${id}">
    <div class="shelf-head"><h2>${esc(title)}</h2>${extra}${count ? `<span class="count">${items.length.toLocaleString()}</span>` : ''}
      ${more ? `<a class="more" href="${more}">See all</a>` : ''}</div>
    <div class="strip-wrap">
      <button class="strip-nav prev" data-snav="-1" aria-label="Scroll ${esc(title)} left" disabled>${icon('chevL')}</button>
      <div class="strip${wide ? ' wide' : ''}" data-strip="${id}">${items.slice(0, r.shown).map((x) => rowTile(r, x)).join('')}</div>
      <button class="strip-nav next" data-snav="1" aria-label="Scroll ${esc(title)} right"${items.length <= 7 ? ' data-few="1"' : ''}>${icon('chevR')}</button>
    </div>
    <div class="row-foot"><span class="row-label">${esc(r.label)}</span><span class="row-pos" data-pos="${id}">${items.length > 1 ? `1–${Math.min(items.length, wide ? 4 : 7)} of ${items.length.toLocaleString()}` : '1 title'}</span></div>
  </section>`;
}
/** Keeps a row's arrows, position label and lazy loading in step with its scroll position. */
export function syncRow(strip) {
  const id = strip.dataset.strip, r = ROWS.get(id); if (!r) return;
  const { scrollLeft: x, clientWidth: w, scrollWidth: sw } = strip;
  if (r.shown < r.items.length && x + w > sw - w * 1.5) {
    const next = r.items.slice(r.shown, r.shown + PAGE);
    r.shown += next.length;
    strip.insertAdjacentHTML('beforeend', next.map((it) => rowTile(r, it)).join(''));
  }
  const first = strip.firstElementChild; if (!first) return;
  const step = first.getBoundingClientRect().width + parseFloat(getComputedStyle(strip).columnGap || 14);
  const from = Math.min(r.items.length, Math.round(x / step) + 1), perView = Math.max(1, Math.round((w + 14) / step));
  const pos = strip.closest('.shelf')?.querySelector(`[data-pos="${id}"]`);
  if (pos && r.items.length > 1) pos.textContent = `${from.toLocaleString()}–${Math.min(r.items.length, from + perView - 1).toLocaleString()} of ${r.items.length.toLocaleString()}`;
  const wrap = strip.parentElement;
  wrap.querySelector('.prev').disabled = x <= 2;
  wrap.querySelector('.next').disabled = r.shown >= r.items.length && x + w >= strip.scrollWidth - 2;
}
document.addEventListener('scroll', (e) => { if (e.target?.dataset?.strip) syncRow(e.target); }, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-snav]'); if (!b) return;
  const strip = b.parentElement.querySelector('.strip');
  strip.scrollBy({ left: +b.dataset.snav * strip.clientWidth * 0.92, behavior: 'smooth' });
});

/** Same-size 16:9 card for any item (channels, movies, shows, episodes, replays) — used where kinds are mixed. */
export function card(item) {
  if (!item) return '';
  if (item.type === 'live') return tile(item);
  const show = item.type === 'episode' ? C.byId.get(item.show) : null;
  const action = item.type === 'episode' ? `data-resume="${item.id}"` : item.replay ? `data-play="${item.id}"` : `data-open="${item.id}"`;
  const pr = progress(item.id);
  const title = show ? show.title : item.title || item.name;
  const sub = item.type === 'episode' ? `S${item.season} E${item.episode}${item.title ? ' · ' + item.title : ''}` : item.replay ? item.group : [item.year || '', item.type === 'show' ? 'Series' : 'Movie'].filter(Boolean).join(' · ');
  let pic;
  if (item.replay) { const m = matchup(item.title); pic = m ? matchupArt(m, { size: 'sm' }) : eventArt(item.title, '', { size: 'sm' }); }
  else pic = art(show || item, { wide: true, src: item.still || item.backdrop || (show || item).backdrop || (show || item).logo, label: title });
  return `<button class="tile card" ${action} title="${esc(title)}">
    <span style="position:relative;display:block">${pic}
      ${pr && !pr.done ? `<span class="bar-b"><i style="width:${pct(item.id)}%"></i></span>` : ''}
      ${isFav(item.id) ? `<span class="tag-tr">${solid.heart}</span>` : ''}</span>
    <span><span class="t-title one">${esc(title)}</span><span class="t-sub">${esc(sub)}</span></span>
  </button>`;
}

export function chanRow(c) {
  const { now, next } = nowNext(c);
  const p = now ? ((Date.now() - now.s) / (now.e - now.s)) * 100 : 0;
  return `<div class="chan" role="button" tabindex="0" data-play="${c.id}">
    <span class="cnum">${esc(c.num)}</span>${logoBox(c)}
    <span style="min-width:0"><span class="chan-name">${esc(c.name)}${c.archive ? '<span class="cu-badge" title="Catch-up available">CATCH-UP</span>' : ''}</span>
      <span class="chan-now">${now ? `<span class="mono">${fmtTime(now.s)}</span> ${esc(now.t)}${next ? ` · Next ${esc(next.t)}` : ''}` : esc(catName(c.cat))}</span>
      ${now ? `<span class="mini-bar" style="display:block"><i style="width:${p.toFixed(1)}%"></i></span>` : ''}</span>
    <span class="row" style="gap:2px;flex-wrap:nowrap">
      ${now ? `<button class="icon-btn" data-prog="${c.id}|${now.s}" aria-label="What's on" title="What's on">${icon('info')}</button>` : ''}
      <button class="icon-btn${isFav(c.id) ? ' on' : ''}" data-fav="${c.id}" aria-label="Favorite ${esc(c.name)}">${isFav(c.id) ? solid.heart : icon('heart')}</button>
      <button class="icon-btn" data-add="${c.id}" aria-label="Add ${esc(c.name)} to a list">${icon('plus')}</button>
    </span>
  </div>`;
}

/** Renders a long array in pages of `size` as the user scrolls. */
export function chunked(container, items, render, size = 90) {
  let i = 0;
  const sentinel = document.createElement('div'); sentinel.className = 'sentinel';
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root: $('#main'), rootMargin: '900px' });
  function more() {
    container.insertAdjacentHTML('beforeend', items.slice(i, i + size).map(render).join(''));
    i += size;
    if (i >= items.length) io.disconnect();
  }
  more();
  container.after(sentinel);
  if (i < items.length) io.observe(sentinel);
}

// Filter pickers: a dropdown (pills did not fit long lists such as movie categories). The <select> carries the
// filter's data attribute (data-set-movies, data-mode-shows…) set to the chosen value; main.js reads it on change.
export const chips = (list, active, attr, label = 'Filter') => {
  const id = 'pk-' + attr.replace(/^data-/, '');
  return `<div class="pick"><label class="sr" for="${id}">${esc(label)}</label><select class="select pick-select" id="${id}" data-chip="${attr}" ${attr}="${esc(active)}">${list.map((c) => `<option value="${esc(c.value)}"${String(c.value) === String(active) ? ' selected' : ''}>${esc(c.label)}${c.n != null ? ` (${c.n.toLocaleString()})` : ''}</option>`).join('')}</select></div>`;
};

export const emptyState = (title, body, actions = '') => `<div class="empty"><h2>${esc(title)}</h2><p style="margin:0;max-width:60ch">${body}</p>${actions ? `<div class="row">${actions}</div>` : ''}</div>`;

export const catchupOk = canCatchup;

/** A game: matchup, league, time or LIVE progress, and a button per channel showing it. */
export function gameCard(g) {
  const now = Date.now();
  const p = g.live ? Math.min(100, ((now - g.s) / (g.e - g.s)) * 100) : 0;
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const when = g.live ? '' : g.s < day0.getTime() + 86400e3 ? `Today ${fmtTime(g.s)}` : `${new Date(g.s).toLocaleDateString([], { weekday: 'short' })} ${fmtTime(g.s)}`;
  const main = g.channels[0];
  if (!main) return gameCardNoChannel(g, when);
  const shown = g.channels.slice(0, 3), extra = g.channels.length - shown.length;
  const m = matchup(g.title, g.league);
  const score = m ? scoreFor(m) : null;
  return `<article class="game${g.live ? ' is-live' : ''}">
    ${m ? matchupArt(m, { score, sport: g.sport, live: g.live }) : eventArt(g.title, g.sport, { live: g.live })}
    <div class="game-body">
    <div class="game-top"><span class="eyebrow">${esc(g.league || g.sport)}</span>${g.live ? (score?.detail ? `<span class="game-when">${esc(score.detail)}</span>` : '') : `<span class="game-when">${esc(when)}</span>`}</div>
    <h3 class="game-title${m ? ' small' : ''}">${esc(g.title)}</h3>
    ${g.sub ? `<div class="game-sub">${esc(g.sub)}</div>` : ''}
    ${g.live ? `<div class="mini-bar"><i style="width:${p.toFixed(0)}%"></i></div><div class="game-sub">${fmtTime(g.s)} – ${fmtTime(g.e)}</div>` : ''}
    <div class="game-ch">${shown.map((c) => `<button class="ch-btn" data-play="${c.id}" title="Watch on ${esc(c.name)}">${logoBox(c)}<span>${esc(c.name)}</span></button>`).join('')}
      ${extra > 0 ? `<button class="ch-btn more" data-gmore="${esc(g.key)}">+${extra} more</button>` : ''}</div>
    <div class="row" style="gap:8px">
      ${g.live ? `<button class="btn primary small" data-play="${main.id}">${solid.play}Watch</button>` : `<button class="btn small${hasReminder(main.id, g.s) ? ' on' : ''}" data-rtitle="${esc(g.title)}" data-rend="${g.e}" data-remind="${main.id}|${(C.epg.get(main.id) || []).find((x) => Math.abs(x.s - g.s) < 30 * 60e3)?.s ?? g.s}">${icon('bell')}${hasReminder(main.id, g.s) ? 'Reminder set' : 'Remind me'}</button>`}
      <button class="btn small" data-prog="${main.id}|${(C.epg.get(main.id) || []).find((x) => Math.abs(x.s - g.s) < 30 * 60e3)?.s ?? g.s}">Details</button>
    </div>
    </div>
  </article>`;
}

/** A scheduled game (ESPN) that no channel in the list carries: when and where it airs, nothing to press. */
function gameCardNoChannel(g, when) {
  const m = matchup(g.title, g.league);
  return `<article class="game no-ch">
    ${m ? matchupArt(m, { sport: g.sport, live: g.live }) : eventArt(g.title, g.sport, { live: g.live })}
    <div class="game-body">
    <div class="game-top"><span class="eyebrow">${esc(g.league || g.sport)}</span><span class="game-when">${esc(g.live ? 'On now' : when)}</span></div>
    <h3 class="game-title small">${esc(g.title)}</h3>
    <div class="game-sub">${g.tv?.length ? `On ${esc(g.tv.join(', '))}. ` : ''}Not found in your channels; look in your provider's game channels (Live TV → Events).</div>
    </div>
  </article>`;
}

/* ---------- Posters looked up from TMDB by IMDb id as tiles scroll into view ---------- */
let posterIO, queue = [], active = 0;
function pump() {
  while (active < 4 && queue.length) {
    const el = queue.shift();
    if (!el.isConnected) continue;
    active++;
    posterFor(el.dataset.imdb, el.dataset.kind).then((src) => {
      if (src && el.isConnected && !el.querySelector('img')) el.insertAdjacentHTML('beforeend', `<img src="${esc(src)}" alt="" decoding="async" onerror="this.remove()">`);
    }).finally(() => { active--; pump(); });
  }
}
export function fillPosters(root = document) {
  posterIO ??= new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { posterIO.unobserve(e.target); queue.push(e.target); }
    pump();
  }, { rootMargin: '600px' });
  for (const el of root.querySelectorAll('.art[data-imdb]:not([data-watched])')) { el.dataset.watched = '1'; posterIO.observe(el); }
}
