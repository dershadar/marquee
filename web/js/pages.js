// Detail pages, programme dialog, settings, sign-in and profile picker.
import { draw } from './morph.js';
import { $, esc, icon, solid, fmtTime, fmtDay, fmtDur, fmtDate, plural, saveError, toast } from './util.js';
import { imgSrc, net } from './net.js';
import { C, catName, catFlags, nowNext, canCatchup, sniffXtream, expandLinks } from './catalog.js';
import { settings, data, isFav, inAnyList, progress, pct, hasReminder, getProfiles, currentProfile, pinSet, isUnlocked, saveData } from './user.js';
import { art, shelf, emptyState } from './components.js';
import { movieInfo, showInfo, similar } from './meta.js';
import { modal, closeModal } from './ui.js';
import { focusLikeRemote, enterMovesOn } from './spatial.js';
import { G } from './guidesrv.js';
import { onDemand, toItem, remember } from './library.js';
import { detailAvail } from './avail.js';
import { APP_VERSION } from './native/version.js';
import { hubMarket, hubTeams, autoTeams, allTeams, homeOf, teamKey, hubColorsFrom, saveHub } from './hometeams.js';
import { markets } from './locals.js';
import { T, loadTeams } from './teams.js';

export const D = { id: null, season: null, info: null };
const acctUser = (src) => { const m = (src?.urls?.[0] || src?.url || '').match(/\/api\/list\/([^/]+)\//); return m ? decodeURIComponent(m[1]) : ''; };

/* ---------- Movie & show detail ---------- */
// One sliding row (it used to wrap into a tall grid); each face can be reached with a remote to scroll it.
const people = (list) => list?.length ? `<div class="people">${list.slice(0, 30).map((p) => `<div class="person" tabindex="0"><span class="face">${p.photo ? `<img src="${esc(imgSrc(p.photo))}" alt="" loading="lazy">` : esc(p.name.split(' ').map((w) => w[0]).join('').slice(0, 2))}</span><b>${esc(p.name)}</b>${p.role ? `<span>${esc(p.role)}</span>` : ''}</div>`).join('')}</div>` : '';

function facts(item, i) {
  const isShow = item.type === 'show';
  const rows = [
    [isShow ? 'Created by' : 'Director', isShow ? i.creators?.join(', ') : i.crew?.filter((c) => /Director/.test(c.role)).map((c) => c.name).join(', ')],
    ['Network', isShow ? i.network : ''], ['Studio', !isShow ? i.network : ''],
    ['Genres', i.genres?.join(', ')],
    [isShow ? 'First aired' : 'Released', i.released ? (i.released.length > 4 ? fmtDate(i.released) : i.released) : item.year],
    ['Last aired', isShow && i.lastAired ? fmtDate(i.lastAired) : ''], ['Status', isShow ? i.status : ''],
    ['Episodes', isShow && i.seasons?.length ? `${plural(i.seasons.length, 'season')} · ${plural(i.seasons.reduce((n, s) => n + s.episodes.length, 0), 'episode')}` : ''],
    ['Runtime', i.runtime ? (isShow ? `About ${i.runtime} min` : fmtDur(i.runtime * 60)) : ''],
    ['Language', i.language], ['Country', i.country], ['Rated', i.cert], ['Video & audio', i.tech],
    ['Category', catName(item.cat)],
  ].filter(([, val]) => val);
  return `<aside class="about" aria-label="About"><h2 class="h2" style="font-size:24px">About</h2>
    <dl>${rows.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('')}</dl>
    ${i.keywords?.length ? `<div style="display:flex;flex-direction:column;gap:10px"><span class="muted" style="font-size:14px">Keywords</span><div class="tags">${i.keywords.map((k) => `<span>${esc(k)}</span>`).join('')}</div></div>` : ''}
    <span class="muted" style="font-size:12px">${settings.tmdbKey ? 'Details from your provider and TMDB' : 'Details from your provider · add a TMDB key in Settings for cast photos, ratings and more'}</span></aside>`;
}

function episodesHtml(sh, i) {
  if (!i.seasons?.length) return `<p class="muted">${D.loading ? 'Loading episodes…' : 'No episodes listed.'}</p>`;
  const cur = i.seasons.find((s) => s.n === D.season) || i.seasons[0];
  D.season = cur.n;
  return `<div class="tabs" role="tablist" aria-label="Seasons">${i.seasons.map((s) => `<button role="tab" aria-selected="${s.n === cur.n}" data-season="${s.n}">${esc(s.name.match(/season/i) ? s.name : `Season ${s.n}`)}</button>`).join('')}</div>
    <div class="eps">${cur.episodes.map((e) => {
      const p = progress(e.id), done = p?.done, left = p && !done ? Math.round((p.d - p.t) / 60) : 0;
      return `<button class="ep${left ? ' current' : ''}" data-ep="${e.id}">
        <span style="position:relative;display:block">${art(e, { wide: true, src: e.still || i.backdrop || sh.logo, label: `E${e.episode}` })}<span class="bar-b"><i style="width:${pct(e.id)}%"></i></span></span>
        <span style="display:flex;flex-direction:column;gap:6px;min-width:0"><span><span class="n">E${e.episode}</span> <span class="ttl">${esc(e.title || `Episode ${e.episode}`)}</span></span>
          <span class="muted" style="font-size:13px">${[e.released ? fmtDate(e.released) : '', e.duration ? fmtDur(e.duration) : ''].filter(Boolean).join(' · ')}</span>
          ${e.plot ? `<span class="d">${esc(e.plot)}</span>` : ''}</span>
        <span class="st" style="color:${done ? 'var(--ok)' : left ? 'var(--accent)' : 'var(--muted)'}">${done ? 'Watched' : left ? `${left} min left` : e.duration ? fmtDur(e.duration) : ''}</span>
      </button>`;
    }).join('')}</div>`;
}
export function nextUp(i) {
  const eps = (i.seasons || []).flatMap((s) => s.episodes);
  const started = eps.filter((e) => progress(e.id)).sort((a, b) => progress(b.id).ts - progress(a.id).ts)[0];
  if (started) {
    const p = progress(started.id);
    if (!p.done) return { ep: started, resume: true, all: eps };
    const nx = eps[eps.indexOf(started) + 1];
    if (nx) return { ep: nx, resume: false, all: eps };
  }
  return { ep: eps[0], resume: false, all: eps };
}

export function detailHtml(item, i) {
  const isShow = item.type === 'show';
  const p = progress(item.id);
  const resume = !isShow && p && !p.done && p.t > 30;
  const nu = isShow ? nextUp(i) : null;
  const stars = (i.cast || []).slice(0, 4).map((c) => c.name).join(', ');
  const director = isShow ? i.creators?.join(', ') : (i.crew || []).filter((c) => /Director/.test(c.role)).map((c) => c.name).join(', ');
  const techBadges = [...(i.tech?.match(/\b(2160p|1080p|720p)\b/) ? [i.tech.match(/2160p/) ? '4K' : 'HD'] : []), ...(/5\.1/.test(i.tech || '') ? ['5.1'] : [])];
  const year = (i.released || '').slice(0, 4) || item.year;
  const yearRange = isShow && i.lastAired && i.lastAired.slice(0, 4) !== year ? `${year}–${i.lastAired.slice(0, 4)}` : year;
  const sim = item.onDemand || (onDemand() && i.similarRaw?.length) ? (i.similarRaw || []).map((r) => toItem(r, isShow ? 'tv' : 'movie')) : similar(item, i);
  return `<section class="detail-hero">
    <div class="backdrop-art" style="background-image:url('${esc(imgSrc(i.backdrop || ''))}')"></div>
    <button class="back-link" data-act="back">${icon('back')}Back</button>
    <div class="wrap">
      <div class="poster">${art(item, { src: i.poster || item.logo })}</div>
      <div class="detail-main">
        <span class="eyebrow">${isShow ? 'Series' : 'Movie'} · ${esc(catName(item.cat))}</span>
        <h1 class="detail-title">${esc(item.title)}</h1>
        <div class="meta" style="color:var(--fg-2)">
          ${i.rating ? `<span class="rating">${solid.star}${(+i.rating).toFixed(1)}${settings.tmdbKey && i.tmdbId ? ' TMDB' : ''}</span>` : ''}
          ${[yearRange, isShow && i.seasons?.length ? plural(i.seasons.length, 'season') : '', !isShow && i.runtime ? fmtDur(i.runtime * 60) : '', i.genres?.slice(0, 3).join(', ')].filter(Boolean).map((x, k) => `${k ? '<span class="dotsep"></span>' : ''}<span>${esc(x)}</span>`).join('')}
          ${[i.cert, ...techBadges].filter(Boolean).map((b) => `<span class="badge">${esc(b)}</span>`).join('')}
        </div>
        ${i.tagline ? `<em class="muted">${esc(i.tagline)}</em>` : ''}
        <p class="clamp3" style="-webkit-line-clamp:4">${esc(i.plot || (D.loading ? 'Loading details…' : 'No description available.'))}</p>
        ${stars || director ? `<div class="credits-line">${stars ? `<b>Starring</b> ${esc(stars)}` : ''}${stars && director ? ' · ' : ''}${director ? `<b>${isShow ? 'Created by' : 'Directed by'}</b> ${esc(director)}` : ''}</div>` : ''}
        <div class="row d-actions" style="margin-top:4px">
          ${isShow ? (nu?.ep ? `<button class="btn primary" data-ep="${nu.ep.id}">${solid.play}${nu.resume ? 'Resume' : 'Play'} S${nu.ep.season} E${nu.ep.episode}</button>` : '')
            : `<button class="btn primary" data-play="${item.id}">${solid.play}${resume ? `Resume · ${Math.round((p.d - p.t) / 60)} min left` : 'Play'}</button>`}
          ${i.trailer ? `<a class="btn" href="${esc(i.trailer)}" target="_blank" rel="noopener">${icon('trailer')}Trailer</a>` : ''}
          ${!isShow && (resume || p?.done) ? `<button class="btn" data-play="${item.id}" data-restart="1">${icon('restart')}Start over</button>` : ''}
          <button class="btn${inAnyList(item.id) ? ' on' : ''}" data-add="${item.id}">${inAnyList(item.id) ? icon('check') : icon('plus')}${inAnyList(item.id) ? 'In My List' : 'My List'}</button>
          <button class="btn icon${isFav(item.id) ? ' on' : ''}" data-fav="${item.id}" aria-label="Favorite">${isFav(item.id) ? solid.heart : icon('heart')}</button>
          ${!isShow ? `<button class="btn icon" data-watched="${item.id}" aria-label="${p?.done ? 'Mark as unwatched' : 'Mark as watched'}" title="${p?.done ? 'Mark as unwatched' : 'Mark as watched'}">${icon('check')}</button>` : ''}
        </div>
        ${resume ? `<div class="progress-line"><i style="width:${pct(item.id)}%"></i></div>` : ''}
      </div>
    </div>
  </section>
  <div class="detail-body">
    <section>${isShow ? episodesHtml(item, i) : `<h2 class="h2">Cast &amp; crew</h2>${people([...(i.cast || []), ...(i.crew || [])]) || `<p class="muted">${D.loading ? 'Loading…' : 'No cast information.'}</p>`}`}</section>
    ${facts(item, i)}
  </div>
  <div class="rows" style="padding-top:44px">
    ${isShow && (i.cast?.length || i.crew?.length) ? `<section class="shelf"><div class="shelf-head"><h2>Cast &amp; crew</h2></div>${people([...(i.cast || []), ...(i.crew || [])])}</section>` : ''}
    ${shelf('More like this', sim, { count: false })}
  </div>`;
}

export async function renderDetail(v, id) {
  let item = C.byId.get(id);
  const od = id.match(/^(mt|st)(\d+)$/);
  if (!item && od) item = toItem({ id: +od[2], title: '' }, od[1] === 'st' ? 'tv' : 'movie');
  if (!item) { draw(v, `<div class="page">${emptyState('Title not found', 'It may have been removed from your provider\'s library.', '<a class="btn" href="#home">Go home</a>')}</div>`); return; }
  if (D.id !== id) { D.id = id; D.season = null; D.info = null; }
  D.loading = !D.info;
  const base = { plot: item.plot, poster: item.logo, backdrop: item.backdrop, rating: item.rating, genres: item.genre ? String(item.genre).split(/\s*,\s*/) : [], cast: [], crew: [], seasons: item.episodes ? [] : [] };
  draw(v, detailHtml(item, D.info || base));
  if (item.onDemand && item.type === 'movie') detailAvail(v, item);
  if (D.info) return;
  const info = await (item.type === 'show' ? showInfo(item) : movieInfo(item)).catch(() => base);
  if (D.id !== id) return;
  D.info = info; D.loading = false;
  if (item.onDemand) {
    if (!item.title || item.title === 'Untitled') item.title = item.name = info.title || item.title;
    if (!item.logo && info.poster) item.logo = info.poster;
    if (!item.year && info.released) item.year = +String(info.released).slice(0, 4) || 0;
    if (!item.backdrop) item.backdrop = info.backdrop;
    remember(item);
  }
  const keep = $('#main').scrollTop;
  draw(v, detailHtml(item, info));
  $('#main').scrollTop = keep;
  if (item.onDemand && item.type === 'movie') detailAvail(v, item);
}

/* ---------- Programme dialog (from Live TV, Search, Sports) ---------- */
export function programmeModal(ch, prog) {
  const now = Date.now(), isNow = prog.s <= now && prog.e > now, past = prog.e <= now;
  const cu = canCatchup(ch, prog);
  modal(`<span class="eyebrow">${esc(ch.name)}${isNow ? ' · <span style="color:var(--live)">ON NOW</span>' : ''}</span>
    <h2>${esc(prog.t)}</h2>${prog.st ? `<b>${esc(prog.st)}</b>` : ''}
    <div class="meta"><span>${fmtDay(prog.s)}</span><span class="dotsep"></span><span>${fmtTime(prog.s)} – ${fmtTime(prog.e)}</span>${prog.c?.length ? `<span class="dotsep"></span><span>${esc(prog.c.join(', '))}</span>` : ''}${prog.ep ? `<span class="dotsep"></span><span>${esc(prog.ep)}</span>` : ''}</div>
    ${prog.i ? `<img src="${esc(imgSrc(prog.i))}" alt="" style="border-radius:8px;max-height:240px;object-fit:cover">` : ''}
    <p>${esc(prog.d || 'No description in the guide for this programme.')}</p>
    <div class="row">
      ${isNow ? `<button class="btn primary" data-play="${ch.id}">${solid.play}Watch live</button>${cu || ch.archive ? `<button class="btn" data-startover="${ch.id}|${prog.s}">${icon('restart')}Start over</button>` : ''}` : ''}
      ${past && cu ? `<button class="btn primary" data-catchup="${ch.id}|${prog.s}">${icon('replay')}Watch catch-up</button>` : ''}
      ${!isNow && !past ? `<button class="btn ${hasReminder(ch.id, prog.s) ? 'on' : 'primary'}" data-remind="${ch.id}|${prog.s}">${icon('bell')}${hasReminder(ch.id, prog.s) ? 'Reminder set' : 'Remind me'}</button><button class="btn" data-play="${ch.id}">Watch channel</button>` : ''}
    </div>`);
}

/* ---------- First-run setup ---------- */
// A new install asks for the viewer's name and their own M3U link (no build carries one), plus an optional guide
// link and whether this is a kids profile. Everything is kept on this device. Other ways to sign in (provider login,
// another provider, the demo) are one step away on the regular welcome screen.
export function renderSetup(v, err = '') {
  const p = currentProfile();
  draw(v, `<div class="welcome"><div class="welcome-card">
    <span class="bulbs" aria-hidden="true" style="align-self:flex-start"><i></i><i></i><i></i><i></i><i></i><i></i></span>
    <h1>Marquee</h1>
    <p class="muted" style="margin:0;font-size:17px">Welcome. Tell Marquee who you are and where your TV comes from. This is saved on this device only.</p>
    ${window.MQ_TV ? '<p class="muted" style="margin:0;font-size:15px">With the remote: move with the arrows, press OK on a box to type in it, then Next or Done on the keyboard to go on.</p>' : ''}
    ${err ? `<div class="panel" style="border-color:var(--live);padding:16px"><b>That didn't work</b><p style="color:var(--fg-2)">${esc(err)}</p></div>` : ''}
    <form class="panel" id="setupForm" autocomplete="off">
      <div class="field"><label for="suName">Your name</label><input class="input" id="suName" maxlength="20" required value="${esc(p.name === 'Me' ? '' : p.name)}" autocapitalize="words" spellcheck="false"></div>
      <div class="field"><label for="suUrl">Your M3U link</label><input class="input" id="suUrl" required placeholder="https://provider.example/get.php?username=…" autocapitalize="off" spellcheck="false"></div>
      <p id="suSniff" class="muted" style="margin:0" hidden>Found your provider's Live TV, Movies and TV Shows lists. All three will be loaded.</p>
      <div class="field"><label for="suEpg">Guide link (optional)</label><input class="input" id="suEpg" placeholder="https://…/guide.xml" autocapitalize="off" spellcheck="false"></div>
      <label class="check"><input type="checkbox" id="suKids"${p.kids ? ' checked' : ''}> Kids profile (family and kids categories only)</label>
      <button class="btn primary" type="submit" style="align-self:flex-start">${solid.play}Start watching</button>
    </form>
    <p class="muted" style="margin:0;font-size:14px">No M3U link? <button class="link-btn" type="button" data-act="setup-other">Sign in another way or try the demo</button></p>
  </div></div>`);
  $('#suUrl').addEventListener('input', (e) => { $('#suSniff').hidden = !expandLinks(e.target.value); });
  enterMovesOn($('#setupForm'), [$('#suName'), $('#suUrl'), $('#suEpg')]);
  focusLikeRemote($('#suName'));
}

/* ---------- Sign in ---------- */
export function renderWelcome(v, tab = 'login', err = '') {
  const s = settings.source || {};
  const lm = (s.urls?.[0] || s.url || '').match(/^(https?:\/\/[^/]+).*\/api\/list\/([^/]+)\//);
  draw(v, `<div class="welcome"><div class="welcome-card">
    <span class="bulbs" aria-hidden="true" style="align-self:flex-start"><i></i><i></i><i></i><i></i><i></i><i></i></span>
    <h1>Marquee</h1>
    <p class="muted" style="margin:0;font-size:17px">Live TV, a full guide, movies, shows and sports from your own TV provider. Everything you save stays in this browser.</p>
    <div class="seg" role="group" aria-label="How to connect">
      <button data-wtab="login" aria-pressed="${tab === 'login'}">Sign in</button>
      <button data-wtab="m3u" aria-pressed="${tab === 'm3u'}">M3U link</button>
      <button data-wtab="xtream" aria-pressed="${tab === 'xtream'}">Other provider</button>
      <button data-wtab="demo" aria-pressed="${tab === 'demo'}">Try the demo</button>
    </div>
    ${err ? `<div class="panel" style="border-color:var(--live);padding:16px"><b>That didn't work</b><p style="color:var(--fg-2)">${esc(err)}</p></div>` : ''}
    ${tab === 'login' ? `<form class="panel" id="loginForm" autocomplete="on">
      <p>Sign in once with your provider username and password. Marquee builds your links for you.</p>
      <div class="form-grid">
        <div class="field"><label for="lUser">Username</label><input class="input" id="lUser" name="username" value="${esc(lm ? decodeURIComponent(lm[2]) : '')}" required autocomplete="username" autocapitalize="off" spellcheck="false"></div>
        <div class="field"><label for="lPass">Password</label><input class="input" id="lPass" name="password" type="password" required autocomplete="current-password"></div>
      </div>
      <label class="check web-only"><input type="checkbox" id="lRemember" checked> Remember on this server, so every device opens already signed in</label>
      <div class="field"><label for="lHost">Provider address</label><input class="input" id="lHost" value="${esc(lm ? lm[1] : '')}" placeholder="https://provider.example" required autocomplete="off" autocapitalize="off" spellcheck="false"></div>
      <button class="btn primary" type="submit" style="align-self:flex-start">Sign in</button>
    </form>` : tab === 'xtream' ? `<form class="panel" id="xtreamForm" autocomplete="on">
      <p>Use the same details as your Startup Show or other IPTV app: the server address, username and password from your provider.</p>
      <div class="field"><label for="xServer">Server address</label><input class="input" id="xServer" name="server" placeholder="http://provider.example:8080" value="${esc(s.server || '')}" required autocomplete="url"></div>
      <div class="form-grid">
        <div class="field"><label for="xUser">Username</label><input class="input" id="xUser" name="username" value="${esc(s.username || '')}" required autocomplete="username"></div>
        <div class="field"><label for="xPass">Password</label><input class="input" id="xPass" name="password" type="password" value="${esc(s.password || '')}" required autocomplete="current-password"></div>
      </div>
      <div class="field"><label for="xPaste">Or paste your M3U link and we'll fill these in</label><input class="input" id="xPaste" placeholder="https://provider.example/get.php?username=…" autocomplete="off"></div>
      <button class="btn primary" type="submit" style="align-self:flex-start">Sign in</button>
    </form>` : tab === 'm3u' ? `<form class="panel" id="m3uForm">
      <p>Paste a playlist link, or open a playlist file. Provider logins give richer details, so use that when you can.</p>
      <div class="field"><label for="mUrl">M3U link</label><input class="input" id="mUrl" value="${esc(s.url || '')}" placeholder="https://…/playlist.m3u" autocomplete="off"></div>
      <p id="mSniff"${expandLinks(s.url || '') ? '' : ' hidden'}>${expandLinks(s.url || '') ? 'Found your provider\'s Live TV, Movies and TV Shows lists. All three will be loaded.' : ''}</p>
      <label class="check web-only"><input type="checkbox" id="mRemember" checked> Remember on this server, so every device opens already signed in</label>
      <div class="field"><label for="mEpg">Guide link (optional)</label><input class="input" id="mEpg" value="${esc(s.epgUrl || '')}" placeholder="https://…/guide.xml" autocomplete="off"></div>
      <div class="row"><button class="btn primary" type="submit">Load playlist</button><button class="btn" type="button" data-act="pick-file">Open a file</button></div>
    </form>` : `<div class="panel"><p>The demo uses free sample streams and a generated guide so you can try every feature: live channels, guide, catch-up, sports, movies, shows, lists and multiview.</p><button class="btn primary" data-act="demo" style="align-self:flex-start">${solid.play}Start the demo</button></div>`}
    ${!net.proxy.available && location.protocol !== 'file:' ? '<p class="muted" style="margin:0;font-size:13px">proxy.php was not found next to this page. Most providers only work through it, so upload it to the same folder.</p>' : ''}
  </div></div>`);
  const paste = $('#xPaste') || $('#mUrl');
  paste?.addEventListener('input', (e) => {
    const lists = expandLinks(e.target.value);
    if (lists) {
      if (e.target.id === 'xPaste') { settings.source = { type: 'm3u', url: e.target.value.trim() }; return renderWelcome(v, 'm3u'); }
      const m = $('#mSniff'); m.hidden = false; m.textContent = 'Found your provider\'s Live TV, Movies and TV Shows lists. All three will be loaded.';
      return;
    }
    const x = sniffXtream(e.target.value);
    if (!x) { if ($('#mSniff')) $('#mSniff').hidden = true; return; }
    if (e.target.id === 'xPaste') { $('#xServer').value = x.server; $('#xUser').value = x.username; $('#xPass').value = x.password; e.target.value = ''; }
    else { const m = $('#mSniff'); m.hidden = false; m.innerHTML = `This link contains a provider login. <button class="link-btn" type="button" data-act="use-login" data-x="${esc(JSON.stringify(x))}">Sign in with it instead</button> for posters, plots, cast, catch-up and the full guide.`; }
  });
}

// "Who's watching?": big friendly faces, the person who watched last already picked, so on a TV it is
// usually just OK. Adding someone happens right here, without leaving the screen.
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export function renderProfilePicker(v, adding = false) {
  const cur = currentProfile();
  const face = (p) => `<button class="who-card" data-profile="${p.id}"${p.id === cur.id ? ' data-last="1"' : ''}>
      <span class="who-av" style="--c:${p.color}">${esc(initials(p.name))}</span>
      <span class="who-name">${esc(p.name)}</span>${p.kids ? '<span class="who-kids">Kids</span>' : ''}</button>`;
  draw(v, `<div class="who">
    <span class="bulbs who-logo" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
    <h1>Who's watching?</h1>
    <div class="who-list">${getProfiles().map(face).join('')}
      ${adding ? '' : `<button class="who-card" data-act="pick-add"><span class="who-av add">${icon('plus')}</span><span class="who-name">Add profile</span></button>`}</div>
    ${adding ? `<form class="who-add" id="pickForm">
      <h2>Add a profile</h2>
      <input class="input" id="pickName" placeholder="Name" aria-label="Name" maxlength="20" autocomplete="off" required>
      <label class="check"><input type="checkbox" id="pickKids"> Kids profile (family and kids categories only)</label>
      <div class="row"><button class="btn primary" type="submit">Add</button><button class="btn" type="button" data-act="pick-cancel">Cancel</button></div>
    </form>` : '<p class="who-hint">Profiles keep their own lists, favorites and progress. Manage them in Settings.</p>'}
  </div>`);
  // Focus straight away so a TV remote's OK works without hunting for the cursor first.
  if (adding) focusLikeRemote(v.querySelector('#pickName'));
  else (v.querySelector('.who-card[data-last]') || v.querySelector('.who-card'))?.focus();
}

// What this device keeps: whether the list was saved (so it opens without downloading), why not, and the
// facts that explain it on TV boxes (an old WebView, little memory or storage).
let storeInfo = null;
navigator.storage?.estimate?.().then((e) => { storeInfo = e; }).catch(() => {});
function storageLine() {
  const err = saveError(), mb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB');
  const engine = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1];
  const saved = err && err.k === 'catalog' ? `<b style="color:var(--live)">No, so it downloads at every start (${esc(err.e)})</b>`
    : err && err.k === 'shows-more' ? `<b style="color:var(--live)">Only the first TV page (${esc(err.e)})</b>`
    : `<b>Yes${C.fromSaved ? ', opened from it' : ''}</b>`;
  return `<div class="stats"><span>Saved on this device ${saved}</span>${storeInfo?.quota ? `<span>Space for the app <b>${mb(Math.max(0, storeInfo.quota - (storeInfo.usage || 0)))}</b></span>` : ''}${engine ? `<span>WebView <b>Chrome ${engine}</b></span>` : ''}${navigator.deviceMemory ? `<span>Memory <b>${navigator.deviceMemory} GB</b></span>` : ''}</div>`;
}
/* ---------- Settings ---------- */
export const S = { catKind: 'live', catQ: '', tab: 'account' };
// Settings is split into tabs, one group of panels at a time, so the page stays short and scrolls one way only.
const SET_TABS = [['account', 'Provider'], ['people', 'Profiles & PIN'], ['categories', 'Categories'], ['viewing', 'Viewing'], ['app', 'App']];
/**
 * Local → Edit settings: the city (state, city, or find it by name), then the teams to show for it: tick them, add
 * any other team, and pick whose colors the page takes. Teams are saved per market and profile (data.hub);
 * "Use automatic picks" goes back to the city-and-state choice. A new city applies at once and the window
 * redraws with that city's teams.
 */
export function hubEditor(state) {
  const m = hubMarket();
  if (!m) return;
  if (!T.ready) { loadTeams().then((t) => t.ready && hubEditor(state)); return; }
  const ms = markets(), st = state || m.state;
  const states = [...new Set(ms.map((x) => x.state))].sort(), inState = ms.filter((x) => x.state === st);
  const current = hubTeams(m), auto = autoTeams(m);
  const pool = [...current];
  for (const t of [...auto, ...allTeams().filter((x) => homeOf(x)?.[0] === m.state)]) if (!pool.includes(t)) pool.push(t);
  const on = new Set(current.map(teamKey));
  const box = (t, checked = on.has(teamKey(t))) => `<label class="hub-pick"><input type="checkbox" value="${esc(teamKey(t))}"${checked ? ' checked' : ''}>${t.logo ? `<img src="${esc(imgSrc(t.logo))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span>${esc(t.name)}</span><small>${esc(t.league)}</small></label>`;
  const boxes = () => [...document.querySelectorAll('#hubList input')];
  const checked = () => boxes().filter((i) => i.checked);
  const drawColors = (sel) => {
    const list = checked().map((i) => T.teams.find((t) => teamKey(t) === i.value)).filter(Boolean);
    $('#hubColors').innerHTML = list.map((t) => `<option value="${esc(teamKey(t))}"${teamKey(t) === sel ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
  };
  const everyone = allTeams();
  modal(`<span class="eyebrow">Local</span><h2>Edit settings</h2>
    <h3 class="hub-sub">Your city</h3>
    <div class="market-pick">
      <label class="label" for="hubState">State</label><select class="select" id="hubState">${states.map((s) => `<option${s === st ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <label class="label" for="hubCity">City</label><select class="select" id="hubCity">${st !== m.state ? '<option value="" selected disabled>Choose a city</option>' : ''}${inState.map((x) => `<option value="${esc(x.market)}"${x.market === m.market ? ' selected' : ''}>${esc(x.city)} (${x.stations.length})</option>`).join('')}</select>
      <input class="input" list="hubFindAll" id="hubFind" placeholder="Find your city" aria-label="Find your city" style="flex:1;min-width:160px">
      <datalist id="hubFindAll">${ms.map((x) => `<option value="${esc(x.market)}"></option>`).join('')}</datalist>
    </div>
    <h3 class="hub-sub">Your teams for ${esc(m.market)}</h3>
    <p class="muted" style="margin-top:0">Their games go at the top of Local, with the channels that carry them. The list starts with ${esc(m.city)}'s teams and the rest of ${esc(m.state)} for leagues the city has no team in.</p>
    <div class="hub-list" id="hubList">${pool.map((t) => box(t)).join('')}</div>
    <div class="row"><label class="sr" for="hubAdd">Add a team</label><input class="input" id="hubAdd" list="hubAll" placeholder="Add a team, e.g. Ohio State or Yankees" style="flex:1;min-width:0">
      <datalist id="hubAll">${everyone.map((t) => `<option value="${esc(t.name)} (${esc(t.league)})"></option>`).join('')}</datalist><button class="btn small" type="button" id="hubAddBtn">${icon('plus')}Add</button></div>
    <div class="row"><label class="label" for="hubColors">Colors from</label><select class="select" id="hubColors"></select></div>
    <div class="row"><button class="btn primary" type="button" id="hubSave">Save</button><button class="btn" type="button" id="hubAuto">Use automatic picks</button><button class="btn" type="button" data-close>Cancel</button></div>`, { wide: true });
  drawColors(hubColorsFrom(m) || (current[0] && teamKey(current[0])));
  // A new city applies at once: the page behind redraws and this window reopens with that city's teams.
  const moveTo = (market) => {
    if (!market || market === m.market) return;
    data.localMarket = market; saveData();
    closeModal(); dispatchEvent(new CustomEvent('mq:render'));
    toast(`Local set to ${market}`);
    hubEditor();
    focusLikeRemote($('#hubCity'));
  };
  $('#hubState').addEventListener('change', (e) => { closeModal(); hubEditor(e.target.value); focusLikeRemote($('#hubCity')); });
  $('#hubCity').addEventListener('change', (e) => moveTo(e.target.value));
  $('#hubFind').addEventListener('change', (e) => { const x = ms.find((y) => y.market.toLowerCase() === e.target.value.trim().toLowerCase()); if (x) moveTo(x.market); });
  $('#hubList').addEventListener('change', () => drawColors($('#hubColors').value));
  const add = () => {
    const v = $('#hubAdd').value.trim(); if (!v) return;
    const t = everyone.find((x) => `${x.name} (${x.league})`.toLowerCase() === v.toLowerCase()) || everyone.find((x) => x.name.toLowerCase() === v.toLowerCase());
    if (!t) { toast('Pick a team from the list'); return; }
    const k = teamKey(t), have = boxes().find((i) => i.value === k);
    if (have) have.checked = true; else $('#hubList').insertAdjacentHTML('beforeend', box(t, true));
    $('#hubAdd').value = ''; drawColors($('#hubColors').value);
  };
  $('#hubAddBtn').addEventListener('click', add);
  $('#hubAdd').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  const done = (msg) => { closeModal(); toast(msg); dispatchEvent(new CustomEvent('mq:render')); };
  $('#hubSave').addEventListener('click', () => { saveHub(m, { teams: checked().map((i) => i.value), colors: $('#hubColors').value }); done('Your teams are saved'); });
  $('#hubAuto').addEventListener('click', () => { saveHub(m, { teams: null }); done(`Back to the automatic picks for ${m.city}`); });
}

export function renderSettings(v) {
  const src = settings.source || {};
  const ui = C.account?.user_info || {};
  const exp = ui.exp_date ? new Date(+ui.exp_date * 1000) : null;
  const daysLeft = exp ? Math.ceil((exp - Date.now()) / 86400e3) : null;
  const kindCats = C.catList[S.catKind] || [];
  const q = S.catQ.toLowerCase();
  if (location.hash === '#settings/categories') S.tab = 'categories';
  const html = `<div class="page">
    <header class="page-head"><h1>Settings</h1><span class="sub">Profile: ${esc(currentProfile().name)}</span></header>
    <div class="seg set-tabs" role="tablist" aria-label="Settings sections">${SET_TABS.map(([k, l]) => `<button role="tab" data-settab="${k}" aria-selected="${S.tab === k}" aria-pressed="${S.tab === k}">${esc(l)}</button>`).join('')}</div>

    <section data-tab="account" class="panel"><h2>Your provider</h2>
      <div class="stats">
        <span>Connection <b>${src.type === 'xtream' ? 'Provider login' : src.type === 'demo' ? 'Demo' : 'M3U playlist'}</b></span>
        ${src.type === 'xtream' ? `<span>Server <b>${esc(C.base)}</b></span><span>User <b>${esc(src.username)}</b></span>` : ''}
        ${acctUser(src) ? `<span>User <b>${esc(acctUser(src))}</b></span><span class="web-only">Saved on this server <b>${src.saved ? 'Yes, every device signs in automatically' : 'No'}</b></span>` : ''}
        ${ui.status ? `<span>Status <b>${esc(ui.status)}</b></span>` : ''}
        ${exp ? `<span>Renews <b style="color:${daysLeft < 8 ? 'var(--live)' : 'inherit'}">${fmtDate(exp)}${daysLeft != null ? ` (${daysLeft} days)` : ''}</b></span>` : ''}
        ${ui.max_connections ? `<span>Streams <b>${esc(ui.active_cons ?? 0)} of ${esc(ui.max_connections)} in use</b></span>` : ''}
      </div>
      <div class="stats"><span>Channels <b>${C.live.length.toLocaleString()}</b></span><span>Movies <b>${C.movies.length.toLocaleString()}</b></span><span>Shows <b>${C.shows.length.toLocaleString()}</b></span><span>Guide <b>${C.epg.size.toLocaleString()} channels</b></span><span>Library updated <b>${C.loadedAt ? fmtDay(C.loadedAt) + ' ' + fmtTime(C.loadedAt) : '—'}</b></span></div>
      ${storageLine()}
      ${G.active ? `<div class="stats"><span>Built-in guide <b>${G.matched.toLocaleString()} of ${G.total.toLocaleString()} channels matched</b></span>${G.status?.builtAt ? `<span>Guide data from <b>${fmtDay(G.status.builtAt * 1000)} ${fmtTime(G.status.builtAt * 1000)}</b></span>` : ''}${G.status?.building ? '<span><b>Rebuilding now…</b></span>' : ''}</div>` : ''}
      <div class="row"><button class="btn small" data-act="refresh">Refresh List</button><button class="btn small" data-act="reload-guide">Reload guide</button><button class="btn small" data-act="signout">Sign out</button>${src.saved ? '<button class="btn small web-only" data-act="forget-account">Forget on this server</button>' : src.type === 'm3u' && (src.url || src.urls?.[0]) ? '<button class="btn small primary web-only" data-act="save-account">Remember on this server</button>' : ''}</div>
      ${src.type !== 'demo' && !src.file ? `<form class="row" id="linkForm"><input class="input" id="sLink" style="flex:1 1 320px" placeholder="https://provider.example/api/list/USER/PASS" value="${esc(src.type === 'm3u' ? src.url || '' : '')}" aria-label="M3U link" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn small" type="submit">Switch link</button></form>` : ''}
      ${src.type === 'm3u' ? `<form class="row" id="epgForm"><input class="input" id="sEpg" style="flex:1 1 320px" placeholder="Guide (XMLTV) link" value="${esc(src.epgUrl || '')}" aria-label="Guide link"><button class="btn small" type="submit">Save guide link</button><button class="btn small" type="button" data-act="pick-epg">Open guide file</button></form>` : ''}
    </section>

    <section data-tab="account" class="panel web-only"><h2>Privacy &amp; access</h2>
      <p>Marquee is private: until someone signs in at your secret address, every page on this site shows "Not Found". Devices stay signed in for 30 days.</p>
      <div class="row"><a class="btn small" href="logout">Sign out of this device</a><button class="btn small" data-act="logout-all">Sign out everywhere</button></div>
      <form class="row" id="pwForm" autocomplete="on"><input type="text" autocomplete="username" value="me" hidden>
        <input class="input" id="pwOld" type="password" placeholder="Current password" autocomplete="current-password" aria-label="Current password" style="flex:1 1 200px" required>
        <input class="input" id="pwNew" type="password" placeholder="New password (10+ characters)" autocomplete="new-password" aria-label="New password" minlength="10" style="flex:1 1 200px" required>
        <button class="btn small" type="submit">Change password</button></form>
    </section>

    <section data-tab="people" class="panel"><h2>Profiles</h2>
      <p>Each profile keeps its own favorites, lists, reminders and watch progress. Kids profiles only show family and kids categories.</p>
      <div class="row">${getProfiles().map((p) => `<span class="pill" style="padding:6px 6px 6px 12px"><b>${esc(p.name)}</b>${p.kids ? ' <span class="muted">Kids</span>' : ''}${p.id === currentProfile().id ? ' <span class="muted">· current</span>' : `<button class="link-btn" data-profile="${p.id}" style="margin-left:8px">Switch</button><button class="icon-btn" data-act="profile-remove" data-id="${p.id}" aria-label="Remove ${esc(p.name)}" style="width:28px;height:28px">${icon('x')}</button>`}</span>`).join('')}</div>
      <form class="row" id="profileForm"><input class="input" id="pName" placeholder="Name" maxlength="20" aria-label="Profile name" style="width:200px"><label class="row" style="gap:6px"><input type="checkbox" id="pKids"> Kids profile</label><button class="btn small" type="submit">${icon('plus')}Add profile</button></form>
    </section>

    <section data-tab="categories" class="panel" id="categories"><h2>Categories</h2>
      <p>Choose which categories appear in Sports Live and Sports on Demand, hide categories you never watch, and lock categories behind your PIN. Sports and adult categories are detected automatically.</p>
      <div class="row"><div class="seg">${[['live', 'Live TV'], ['movie', 'Movies'], ['series', 'TV Shows']].map(([k, l]) => `<button data-catkind="${k}" aria-pressed="${S.catKind === k}">${l}</button>`).join('')}</div><input class="input" type="search" placeholder="Filter categories" value="${esc(S.catQ)}" data-filter="cats" aria-label="Filter categories" style="width:240px"></div>
      <div class="cat-table"><table style="width:100%;border-collapse:collapse;font-size:14px">
        <thead><tr style="position:sticky;top:0;background:var(--raised)"><th style="text-align:left;padding:10px 12px">Category</th><th style="padding:10px">Sports</th><th style="padding:10px">Hide</th><th style="padding:10px">Lock</th></tr></thead>
        <tbody>${kindCats.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => { const f = catFlags(c); return `<tr style="border-top:1px solid var(--line)"><td style="padding:8px 12px">${esc(c.name)} <span class="muted">${c.count}</span></td>
          ${['sports', 'hidden', 'locked'].map((k) => `<td style="text-align:center"><input type="checkbox" aria-label="${k} ${esc(c.name)}" data-catflag="${k}" data-key="${esc(c.key)}"${f[k] ? ' checked' : ''} style="width:18px;height:18px;accent-color:var(--accent)"></td>`).join('')}</tr>`; }).join('') || '<tr><td style="padding:12px" class="muted">No categories</td></tr>'}</tbody>
      </table></div>
    </section>

    <section data-tab="people" class="panel"><h2>Parental PIN</h2>
      <p>${pinSet() ? `Locked categories are ${isUnlocked() ? 'unlocked until you close Marquee or lock them again' : 'hidden'}.` : 'Set a PIN to unlock categories marked Lock. Without a PIN they stay hidden.'}</p>
      <div class="row">${pinSet() ? `${isUnlocked() ? '<button class="btn small" data-act="relock">Lock now</button>' : `<button class="btn small" data-act="unlock">${icon('lock')}Unlock</button>`}<button class="btn small" data-act="pin-change">Change PIN</button><button class="btn small danger" data-act="pin-remove">Remove PIN</button>` : `<button class="btn small" data-act="pin-change">${icon('lock')}Set a PIN</button>`}</div>
    </section>

    <section data-tab="viewing" class="panel"><h2>Details &amp; artwork</h2>
      <p>Your provider supplies posters and plots. A free TMDB key adds cast photos, ratings, trailers, keywords and better artwork.</p>
      <form class="row" id="tmdbForm"><input class="input" id="sTmdb" type="password" style="flex:1 1 320px" value="${esc(settings.tmdbKey)}" placeholder="TMDB API key or read access token" aria-label="TMDB key" autocomplete="off"><button class="btn small" type="submit">Save</button><a class="btn small" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Get a free key</a></form>
    </section>

    ${window.MQ_TV ? `<section data-tab="viewing" class="panel"><h2>Screen size</h2>
      <p>How big menus, rows and text look on this TV.</p>
      <div class="row"><div class="seg">${[['small', 'Smaller'], ['medium', 'Standard'], ['large', 'Larger']].map(([k, l]) => `<button data-act="tv-size" data-size="${k}" aria-pressed="${window.MQ_TV_SIZE === k}">${l}</button>`).join('')}</div></div>
    </section>` : ''}

    <section data-tab="viewing" class="panel"><h2>Playback</h2>
      <label class="row"><input type="checkbox" data-setting="preferHls"${settings.preferHls ? ' checked' : ''} style="accent-color:var(--accent);width:18px;height:18px"> Prefer HLS for live channels (smoother on shared hosting; allows pause and rewind)</label>
      <label class="row"><input type="checkbox" data-setting="autoplayNext"${settings.autoplayNext ? ' checked' : ''} style="accent-color:var(--accent);width:18px;height:18px"> Play the next episode automatically</label>
      <label class="row"><input type="checkbox" data-setting="startLive"${settings.startLive ? ' checked' : ''} style="accent-color:var(--accent);width:18px;height:18px"> Open Marquee on the last channel I watched</label>
      <label class="row"><input type="checkbox" data-setting="mergeChannels"${settings.mergeChannels !== false ? ' checked' : ''} style="accent-color:var(--accent);width:18px;height:18px"> Show each channel once (copies like “HD” and “Backup” are merged, and used when a stream fails)</label>
    </section>

    <section data-tab="account" class="panel web-only"><h2>Connection</h2>
      <p>${net.proxy.available ? 'proxy.php is running. Provider requests and streams go through your server.' : 'proxy.php was not found. Upload it next to index.html; most providers block browsers without it.'}</p>
      <form class="form-grid" id="connForm">
        <div class="field"><label for="sProxy">Use proxy</label><select class="select" id="sProxy">${[['auto', 'Automatic'], ['always', 'Always'], ['never', 'Never']].map(([k, l]) => `<option value="${k}"${settings.proxyMode === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="sKey">Proxy key${net.proxy.keyRequired ? ' (required)' : ''}</label><input class="input" id="sKey" type="password" value="${esc(settings.proxyKey)}" autocomplete="off"></div>
        <button class="btn small" type="submit" style="align-self:end">Save</button>
      </form>
    </section>

    <section data-tab="app" class="panel"><h2>App</h2>
      <div class="stats"><span>Version <b>${esc(APP_VERSION)}</b></span>${window.MQ_NATIVE ? `<span>Platform <b>${window.MQ_NATIVE === 'android' ? (window.MQ_TV ? 'Android TV' : 'Android') : 'Windows'}</b></span>` : ''}</div>
      ${window.MQ_NATIVE ? `<p>${window.MQ_NATIVE === 'android' ? 'Updates download from GitHub and install straight from here.' : 'Updates download from GitHub.'}</p>
      <div class="row"><button class="btn small" data-act="check-update">Check for updates</button></div>` : ''}
    </section>

    ${window.MQ_NATIVE ? `<section data-tab="app" class="panel"><h2>Exit</h2>
      <p>Stops playback and closes Marquee completely, so nothing keeps running in the background. On a TV you can also press Back on Home.</p>
      <div class="row"><button class="btn small" data-act="ask-exit">Exit Marquee</button></div>
    </section>` : ''}

    <section data-tab="app" class="panel"><h2>Backup</h2>
      <p>Profiles, lists, favorites, progress and settings live in this browser. Export them to move to another computer (your provider password is not included).</p>
      <div class="row"><button class="btn small" data-act="export">Export backup</button><button class="btn small" data-act="import">Import backup</button><span id="resetWrap"><button class="btn small danger" data-act="reset">Erase everything</button></span></div>
    </section>

    <section data-tab="app" class="panel"><h2>${window.MQ_TV ? 'Remote' : 'Keyboard'}</h2>
      <div class="stats" style="gap:8px 28px">${(window.MQ_TV ? [['OK', 'Select · show player buttons'], ['← →', 'Back / forward 10s'], ['↑ ↓', 'Change channel (buttons hidden)'], ['Menu / Guide', 'Channel list'], ['Info', 'What\x27s on'], ['CH + / −', 'Change channel'], ['0–9', 'Tune by number'], ['▶❚❚', 'Play / pause'], ['Back', 'Close · go back · menu']] : [['/', 'Search'], ['Space', 'Play / pause'], ['← →', 'Back / forward 10s'], ['↑ ↓', 'Change channel'], ['0–9', 'Tune by number'], ['L', 'Last channel'], ['F', 'Fullscreen'], ['P', 'Picture in picture'], ['M', 'Mute'], ['I', 'What\x27s on'], ['G', 'TV Guide'], ['Esc', 'Back']]).map(([k, l]) => `<span><b>${k}</b> ${l}</span>`).join('')}</div>
    </section>
  </div>`;
  draw(v, html.replace(/<section data-tab="(\w+)" class="panel/g, (m, tab) => `<section data-tab="${tab}" class="panel${tab === S.tab ? '' : ' off'}`));
}
