// App entry: boot, routing, the side rail, and all click/keyboard/form handling.
import { $, $$, esc, icon, toast, busy, idb, saveError, debounce, fmtTime, store, norm } from './util.js';
import { configureNet, checkProxy } from './net.js';
import { C, loadCatalog, loadMoreShows, showsListOf, loadGuide, applyGuide, addEventListings, visible, isSportsItem, nowNext, catFlags, expandLinks } from './catalog.js';
import * as U from './user.js';
import { V, renderHome, renderMovies, renderShows, renderLive, renderLocal, renderGuide, renderSportsLive, renderSportsVod, renderMyList, renderSearch, refreshPreview, liveList, guideChannels } from './views.js';
import { D, S, renderDetail, renderWelcome, renderSetup, renderProfilePicker, renderSettings, programmeModal, hubEditor } from './pages.js';
import { P, openPlayer, closePlayer, playerKey, playerOpen, playerBack, openMultiview, closeMultiview, multiviewOpen, multiviewKey } from './player.js';
import { openMenu, closeMenu, modal, closeModal, modalOpen, askPin } from './ui.js';
import { showInfo } from './meta.js';
import { fillPosters, resetRows, syncRow } from './components.js';
import { G, loadServerGuide, ensureRange } from './guidesrv.js';
import { findGamesAll } from './sports.js';
import { onDemand, ensureMovieUrl, hydrate, remember, streamBase } from './library.js';
import { checkTmdbServer } from './meta.js';
import { moreGenre, svodResults } from './views.js';
import { markets, myLocalChannels } from './locals.js';
import { spatialKey, saveFocus, restoreFocus, settleFocus, typeIn } from './spatial.js';
import { isAvailable, notAvailable, markAvail } from './avail.js';
import { savedAccount, providerSignIn, forgetAccount, saveLink } from './server.js';

const view = $('#view'), main = $('#main');
// Look up missing posters (by IMDb id) for any tiles that appear, including infinite-scroll pages.
new MutationObserver(debounce(() => { settleFocus(); fillPosters(view); markAvail(view, C); for (const st of view.querySelectorAll('[data-strip]')) syncRow(st); }, 120)).observe(view, { childList: true, subtree: true });
const app = { ready: false, picked: false };

/* ---------- Rail ---------- */
const NAV = [
  ['search', 'Search', 'search'], ['home', 'Home', 'home'], ['movies', 'Movies', 'movies'], ['shows', 'TV Shows', 'shows'],
  ['live', 'Live TV', 'live'], ['local', 'Local', 'pin'], ['guide', 'TV Guide', 'guide'], ['list', 'My List', 'list'],
  ['sports-vod', 'Sports on Demand', 'trophy'], ['sports-live', 'Sports Live', 'ball'],
];
function paintRail(active) {
  $('#railItems').innerHTML = NAV.map(([r, label, ic]) => `<a class="rail-item" href="#${r}"${r === active ? ' aria-current="page"' : ''}>${icon(ic)}${r === 'sports-live' ? '<span class="dot" aria-hidden="true"></span>' : ''}${esc(label)}</a>`).join('');
  const p = U.currentProfile();
  const rp = $('#railProfile'); rp.textContent = p.name[0]; rp.style.background = p.color; rp.style.color = '#1b1405';
  rp.setAttribute('aria-current', active === 'settings' ? 'page' : 'false');
}
const bare = (on) => { $('#rail').hidden = on; };

/* ---------- Routing ---------- */
const route = () => { const h = decodeURIComponent(location.hash.slice(1)) || 'home'; const [name, arg] = h.split('/'); return { name, arg }; };
function render({ keepScroll = false } = {}) {
  const top = main.scrollTop;
  const focus = saveFocus();
  closeMenu();
  if (!app.ready) return;
  const { name, arg } = route();
  const railName = name === 'movie' ? 'movies' : name === 'show' ? 'shows' : name;
  paintRail(railName); bare(false);
  resetRows();
  const R = { home: renderHome, movies: renderMovies, shows: renderShows, live: renderLive, local: renderLocal, guide: renderGuide, list: renderMyList, 'sports-vod': renderSportsVod, 'sports-live': renderSportsLive, search: renderSearch, settings: renderSettings };
  if (name === 'movie' || name === 'show') renderDetail(view, arg);
  else (R[name] || renderHome)(view);
  document.title = name === 'home' ? 'Marquee' : `${$('#railItems [aria-current] ')?.textContent?.trim() || 'Marquee'} · Marquee`;
  if (keepScroll) main.scrollTop = top; else main.scrollTop = 0;
  restoreFocus(focus, { samePage: keepScroll });
}
// Views ask for a redraw when background data arrives (team logos, scores, replay index).
addEventListener('mq:render', () => { if (!playerOpen() && !modalOpen() && !document.activeElement?.matches('input')) render({ keepScroll: true }); });
window.addEventListener('hashchange', () => { if (playerOpen()) closePlayer(); render(); });

/* ---------- Connecting ---------- */
async function sourceText(src) { return src.type === 'm3u' && src.file ? (await idb.get('m3uText')) : undefined; }
async function connect(src, { force = false, tab = 'xtream' } = {}) {
  busy('Connecting…');
  try {
    const text = src.text ?? await sourceText(src);
    // The saved library opens at once; if it is due a refresh, that happens in the background.
    const got = await loadCatalog({ ...src, text }, { force, allowStale: !force, step: (m, s) => busy(m, s) });
    hydrate();
    const { text: _t, ...keep } = src;
    U.settings.source = keep; U.saveSettings();
    busy('');
    app.ready = true;
    if (!location.hash || location.hash === '#welcome') location.hash = '#home'; else render();
    const asked = pendingVoice || window.MQAndroid?.takeQuery?.(); pendingVoice = '';
    if (asked) heard(asked);
    if (got.stale) setTimeout(refreshLibrary, 4000);
    if (!got.fromCache && saveError()?.k === 'catalog') toast('Your list could not be saved on this device, so it downloads at every start. Settings → Your provider shows why.', { ms: 9000 });
    // Optionally open straight into the last channel watched, like turning on a TV.
    const last = !asked && U.settings.startLive && route().name === 'home' && C.byId.get(U.data.lastChannel);
    if (last && visible(last)) openPlayer(last, { list: zapList(last) });
    guideInBackground(false);
    moreShowsInBackground();
    return true;
  } catch (e) {
    busy('');
    if (app.ready) { toast(e.message || 'Loading failed'); return false; }
    bare(true); renderWelcome(view, tab, e.message || String(e));
    return false;
  }
}
// TV shows past the provider's first page arrive later; the page in view is redrawn when they do.
async function moreShowsInBackground(force = false) {
  const all = !!showsListOf(U.settings.source);
  if (force) toast(all ? 'Refreshing the full list in the background…' : 'List refreshed');
  try {
    if (!(await loadMoreShows({ force }))) return;
    if (force) toast(`List refreshed: ${C.shows.length.toLocaleString()} shows`);
    hydrate();
    if (app.ready && !playerOpen() && !multiviewOpen() && !document.activeElement?.matches('input')) render({ keepScroll: true });
  } catch { if (force) toast('The full list could not be loaded. Try Refresh List again later.'); }
}
async function guideInBackground(force = false) {
  const src = U.settings.source; if (!src) return;
  try {
    if (src.type === 'demo') { const { demoGuide } = await import('./demo.js'); applyGuide(demoGuide()); }
    else if (src.type === 'm3u' && !src.epgUrl && !C.epgUrl) {
      // No guide in the playlist: use the built-in guide served by guide.php.
      const ok = await loadServerGuide({ force, onBuilding: () => toast('Building your TV guide for the first time. This takes a few minutes; you can keep browsing.', { ms: 9000 }) });
      if (!ok) { addEventListings(); return; }
    }
    else {
      const url = src.type === 'm3u' ? (src.epgUrl || C.epgUrl) : C.epgUrl;
      if (!url) return;
      if (force) toast('Loading the TV guide…');
      await loadGuide({ url, force });
    }
    const n = route().name;
    if (['home', 'live', 'local', 'guide', 'sports-live', 'search'].includes(n) && !playerOpen() && !document.activeElement?.matches('input')) render({ keepScroll: true });
    if (force) toast(`Guide loaded for ${C.epg.size.toLocaleString()} channels`);
  } catch (e) { toast('The TV guide could not be loaded. ' + (e.message || '')); }
}

/** Loads built-in guide listings for the guide window being viewed (other days, earlier/later). */
async function guideWindow() {
  if (!G.active) return;
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const base = V.guide.day === 0 ? Date.now() - 30 * 60e3 : day0.getTime() + V.guide.day * 86400e3 + 17 * 3600e3;
  const start = base + V.guide.offset * 3600e3;
  busy('Loading listings…');
  try { await ensureRange(start - 3 * 3600e3, start + 9 * 3600e3, guideChannels().slice(0, V.guide.limit || 120)); } catch { /* keep what we have */ }
  busy('');
}

/* ---------- Context lists for channel zapping ---------- */
function zapList(ch) {
  const n = route().name;
  if (n === 'live') return liveList(V.live.cat, V.live.q);
  if (n === 'guide') return guideChannels();
  if (n === 'sports-live') return C.live.filter((c) => visible(c) && isSportsItem(c));
  if (n === 'local') return myLocalChannels();
  return C.live.filter((c) => c.cat === ch.cat && visible(c));
}
async function playEpisode(epId) {
  const p = U.progress(epId);
  let ep = C.byId.get(epId);
  const showId = ep?.show || p?.show;
  const sh = C.byId.get(showId);
  if (!sh) return toast('This show is no longer in your library');
  busy('Opening episode…');
  const info = await showInfo(sh).catch(() => null);
  busy('');
  remember(sh);
  const all = (info?.seasons || []).flatMap((s) => s.episodes);
  ep = all.find((e) => e.id === epId) || ep;
  if (!ep) return toast('Episode not found');
  openPlayer(ep, { episodes: all });
}
function updateFavButtons(id) {
  const on = U.isFav(id);
  for (const b of $$(`[data-fav="${CSS.escape(id)}"]`)) {
    const label = b.textContent.trim();
    b.classList.toggle('on', on);
    b.innerHTML = (on ? '<svg viewBox="0 0 24 24" class="solid" aria-hidden="true"><path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z"/></svg>' : icon('heart')) + esc(label);
  }
}
function listMenu(anchor, id) {
  openMenu(anchor, [
    { title: 'Save to' },
    { label: 'Favorites', checked: U.isFav(id), onSelect: () => { remember(C.byId.get(id)); U.toggleFav(id); afterListChange(id); } },
    ...Object.entries(U.data.lists).map(([lid, l]) => ({ label: l.name, checked: l.ids.includes(id), onSelect: () => { remember(C.byId.get(id)); U.toggleInList(lid, id); afterListChange(id); } })),
  ], { placeholder: 'New list', button: 'Add', onSubmit: (name) => { remember(C.byId.get(id)); U.toggleInList(U.createList(name), id); afterListChange(id); } });
}
function afterListChange(id) {
  updateFavButtons(id);
  if (['movie', 'show', 'list'].includes(route().name)) render({ keepScroll: true });
}
P.hooks = {
  addToList: listMenu,
  multiview: (chs) => openMultiview(chs),
  pickChannel: (cb) => pickChannel(cb),
  onClose: () => { if (['home', 'list'].includes(route().name) || route().name === 'show' || route().name === 'movie') render({ keepScroll: true }); },
};
function pickChannel(cb) {
  const s = modal(`<h2>Add a channel</h2><input class="input" id="pickQ" type="search" placeholder="Search channels" aria-label="Search channels"><div class="chan-list" id="pickList" style="max-height:50vh;overflow-y:auto"></div>`, { wide: true });
  const draw = () => {
    const q = $('#pickQ', s).value.toLowerCase();
    const base = C.live.filter(visible);
    const list = (q ? base.filter((c) => c.name.toLowerCase().includes(q)) : [...base.filter(isSportsItem), ...base.filter((c) => !isSportsItem(c))]).slice(0, 80);
    $('#pickList', s).innerHTML = list.map((c) => `<button class="chan" style="width:100%;border:0;text-align:left;color:inherit;grid-template-columns:52px minmax(0,1fr)" data-pick="${c.id}"><span class="cnum">${esc(c.num)}</span><span style="min-width:0"><span class="chan-name">${esc(c.name)}</span><span class="chan-now">${esc(nowNext(c).now?.t || '')}</span></span></button>`).join('');
  };
  draw();
  $('#pickQ', s).addEventListener('input', debounce(draw, 150));
  $('#pickList', s).addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { closeModal(); cb(C.byId.get(b.dataset.pick)); } });
}

/* ---------- Clicks ---------- */
/** Applies a filter picked in a dropdown (see chips() in components.js). Returns true when d named one. */
async function setFilter(d) {
  if (d.setMovies !== undefined) { V.movies.cat = d.setMovies; render(); return true; }
  for (const k of ['movies', 'shows']) {
    const K = k[0].toUpperCase() + k.slice(1);
    // Picking a genre or network opens Discover filtered by it; going back to the provider's titles clears both.
    if (d['mode' + K] !== undefined) { Object.assign(V[k], { mode: d['mode' + K] }, d['mode' + K] === 'provider' ? { genre: '', net: '' } : {}); render(); return true; }
    if (d['genre' + K] !== undefined) { Object.assign(V[k], { mode: 'featured', genre: d['genre' + K] }); render({ keepScroll: true }); return true; }
    if (d['net' + K] !== undefined) { Object.assign(V[k], { mode: 'featured', net: d['net' + K] }); render({ keepScroll: true }); return true; }
  }
  if (d.setShows !== undefined) { V.shows.cat = d.setShows; render(); return true; }
  if (d.setLive !== undefined) { V.live.cat = d.setLive; render(); return true; }
  if (d.setSlive !== undefined) { V.sportsLive.cat = d.setSlive; render({ keepScroll: true }); return true; }
  if (d.setSwhen !== undefined) { V.sportsLive.when = d.setSwhen; render({ keepScroll: true }); return true; }
  if (d.setSsport !== undefined) { V.sportsLive.sport = d.setSsport; V.sportsLive.league = 'all'; render({ keepScroll: true }); return true; }
  if (d.setSleague !== undefined) { V.sportsLive.league = d.setSleague; render({ keepScroll: true }); return true; }
  if (d.setSvod !== undefined) { V.sportsVod.cat = d.setSvod; render({ keepScroll: true }); return true; }
  if (d.setSvg !== undefined) { V.sportsVod.g = d.setSvg; if (d.setSvg === 'all') V.sportsVod.q = ''; render({ keepScroll: true }); return true; }
  if (d.setGday !== undefined) { V.guide.day = +d.setGday; V.guide.offset = 0; V.guide.sel = null; await guideWindow(); render({ keepScroll: true }); return true; }
  if (d.setGcat !== undefined) { V.guide.cat = d.setGcat; V.guide.limit = 0; render({ keepScroll: true }); return true; }
  return false;
}
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a, [data-play], [data-open]');
  if (!t || t.closest('#player') || t.closest('#multiview .mv-grid')) return;
  const d = t.dataset;
  const inModal = !!t.closest('#scrim');

  if (d.play) {
    e.preventDefault(); e.stopPropagation();
    const it = C.byId.get(d.play); if (!it) return;
    if (inModal) closeModal();
    if (it.type === 'live') return openPlayer(it, { list: zapList(it) });
    if (it.type === 'episode') return playEpisode(it.id);
    if (!it.url && (it.onDemand || (it.imdb && streamBase()))) {
      busy('Opening…');
      const ok = await ensureMovieUrl(it).catch(() => false);
      busy('');
      if (!ok) return toast('This title is not available to play');
    }
    if (it.onDemand && it.type === 'movie') {
      busy('Checking your provider…');
      const avail = await isAvailable(it).catch(() => null);
      busy('');
      if (avail === false) { remember(it); return notAvailable(it); }
    }
    remember(it);
    return openPlayer(it, { restart: !!d.restart });
  }
  if (d.open) {
    e.preventDefault();
    const it = C.byId.get(d.open); if (!it) return;
    if (it.type === 'live') return openPlayer(it, { list: zapList(it) });
    location.hash = `#${it.type === 'show' ? 'show' : 'movie'}/${it.id}`;
    return;
  }
  if (d.resume) return playEpisode(d.resume);
  if (d.ep) { const all = (D.info?.seasons || []).flatMap((s) => s.episodes); const ep = all.find((x) => x.id === d.ep); if (ep) openPlayer(ep, { episodes: all }); return; }
  if (d.season) { D.season = +d.season; return render({ keepScroll: true }); }
  if (d.fav) { e.stopPropagation(); U.toggleFav(d.fav); updateFavButtons(d.fav); if (['movie', 'show'].includes(route().name)) render({ keepScroll: true }); return; }
  if (d.add) { e.stopPropagation(); return listMenu(t, d.add); }
  if (d.watched) { const p = U.progress(d.watched); U.markWatched(d.watched, !p?.done); toast(p?.done ? 'Marked as unwatched' : 'Marked as watched'); return render({ keepScroll: true }); }
  if (d.prog) { e.stopPropagation(); const [c, s] = d.prog.split('|'); const ch = C.byId.get(c); const p = (C.epg.get(c) || []).find((x) => x.s === +s); if (ch && p) programmeModal(ch, p); return; }
  if (d.gsel) {
    const [c, s] = d.gsel.split('|'); V.guide.sel = { ch: c, s: +s };
    $$('.g-prog.sel').forEach((x) => x.classList.remove('sel')); t.classList.add('sel');
    refreshPreview(); return;
  }
  if (d.remind || d.catchup || d.startover) {
    const [c, s] = (d.remind || d.catchup || d.startover).split('|');
    // A scheduled game (ESPN) may have no guide listing on its channel: remind with the game's own time and title.
    const ch = C.byId.get(c); const p = (C.epg.get(c) || []).find((x) => x.s === +s) || (d.remind && d.rtitle ? { s: +s, e: +d.rend || +s + 3 * 3600e3, t: d.rtitle } : null);
    if (!ch || !p) return;
    if (d.remind) {
      U.toggleReminder(c, p);
      if (inModal) programmeModal(ch, p); else if (route().name === 'guide') { refreshPreview(); render({ keepScroll: true }); } else render({ keepScroll: true });
      return;
    }
    if (inModal) closeModal();
    if (C.source?.type !== 'xtream' || !ch.archive) return toast('Catch-up is not available on this channel');
    return openPlayer({ type: 'catchup', ch, prog: p }, {});
  }
  if (d.go) { location.hash = d.go; return; }
  if (d.cityteam !== undefined) { V.local.team = V.local.team === d.cityteam ? '' : d.cityteam; return render({ keepScroll: true }); }
  if (d.gmore) {
    e.stopPropagation();
    const g = findGamesAll().find((x) => x.key === d.gmore); if (!g) return;
    return openMenu(t, [{ title: 'Watch on' }, ...g.channels.map((c) => ({ label: c.name, onSelect: () => openPlayer(c, { list: g.channels }) }))]);
  }
  if (d.svodTeam !== undefined) { V.sportsVod.q = V.sportsVod.q.toLowerCase() === d.svodTeam.toLowerCase() ? '' : d.svodTeam; return render({ keepScroll: true }); }
  if (d.gshift !== undefined) { V.guide.offset = +d.gshift === 0 ? 0 : V.guide.offset + +d.gshift; if (+d.gshift === 0) V.guide.day = 0; await guideWindow(); return render({ keepScroll: true }); }
  if (d.heroI !== undefined) { V.heroI = +d.heroI; heroTimer(); return render({ keepScroll: true }); }
  if (d.profile) { U.switchProfile(d.profile); app.picked = true; store.set('mq.picked', 1); V.guide.sel = null; toast(`Switched to ${U.currentProfile().name}`); if (!app.ready) return connect(U.settings.source); location.hash = '#home'; return render(); }
  if (d.wtab) return renderWelcome(view, d.wtab);
  if (d.catkind) { S.catKind = d.catkind; return render({ keepScroll: true }); }
  if (d.settab) { S.tab = d.settab; if (location.hash !== '#settings') history.replaceState(null, '', '#settings'); render({ keepScroll: true }); main.scrollTop = 0; return; }
  if (d.act) return act(d.act, t, e);
});

async function act(a, t, e) {
  const d = t.dataset;
  switch (a) {
    case 'back': if (history.length > 1) history.back(); else location.hash = '#home'; return;
    case 'multiview': return openMultiview(U.data.favorites.map((id) => C.byId.get(id)).filter((x) => x?.type === 'live').slice(0, 4));
    case 'multiview-sports': return openMultiview(C.live.filter((c) => visible(c) && isSportsItem(c) && nowNext(c).now).slice(0, 4));
    case 'multiview-games': { const live = findGamesAll().filter((g) => g.live); if (!live.length) return toast('No live games right now'); return openMultiview(live.slice(0, 4).map((g) => g.channels[0])); }
    case 'demo': return connect({ type: 'demo' }, { force: true, tab: 'demo' });
    case 'pick-add': return renderProfilePicker(view, true);
    case 'pick-cancel': return renderProfilePicker(view);
    case 'setup-other': {
      // The name is still wanted; the sign-in itself happens on the regular welcome screen.
      if (!saveSetupProfile()) return;
      return renderWelcome(view, 'm3u');
    }
    case 'pick-file': return $('#fileInput').click();
    case 'pick-epg': return $('#epgFileInput').click();
    case 'use-login': { const x = JSON.parse(d.x); U.settings.source = { type: 'xtream', ...x }; return renderWelcome(view, 'xtream'); }
    // Refresh List: the whole library again, then every TV page in the background.
    case 'hub-edit': return hubEditor();
    case 'refresh': { if (await connect(U.settings.source, { force: true })) moreShowsInBackground(true); return; }
    case 'reload-guide': return guideInBackground(true);
    case 'logout-all': {
      if (!confirm('Sign out every device, including this one?')) return;
      await fetch('logout-all', { method: 'POST' }); location.href = './'; return;
    }
    case 'save-account': {
      const src = U.settings.source;
      try { const r = await saveLink(src.url || src.urls[0], true); if (!r) return toast('account.php is missing on the server'); src.saved = !!r.saved; U.saveSettings(); toast('Saved. Every device will open signed in.'); } catch (err) { toast(err.message); }
      return render({ keepScroll: true });
    }
    case 'forget-account': { const r = await forgetAccount(); toast(r.ok ? 'This server no longer remembers your sign-in' : (r.j?.error || 'Could not forget the sign-in')); if (U.settings.source) { U.settings.source.saved = false; U.saveSettings(); } return render({ keepScroll: true }); }
    case 'signout': U.settings.noAuto = true; U.saveSettings(); app.ready = false; await idb.del('catalog'); await idb.del('guide'); bare(true); location.hash = '#welcome'; return renderWelcome(view, U.settings.source?.type === 'xtream' ? 'xtream' : 'login');
    case 'profile-remove': U.removeProfile(d.id); return render({ keepScroll: true });
    case 'relock': U.relock(); toast('Locked categories are hidden again'); return render({ keepScroll: true });
    case 'unlock': { const pin = await askPin('Enter your PIN'); if (pin && U.unlock(pin)) { toast('Unlocked for this session'); render({ keepScroll: true }); } else if (pin) toast('That PIN is not right'); return; }
    case 'pin-change': {
      if (U.pinSet()) { const old = await askPin('Enter your current PIN'); if (!old || !U.checkPin(old)) return old && toast('That PIN is not right'); }
      const pin = await askPin('Choose a new PIN', '4 to 8 digits');
      if (!pin) return;
      if (!/^\d{4,8}$/.test(pin)) return toast('Use 4 to 8 digits');
      U.setPin(pin); toast('PIN saved'); return render({ keepScroll: true });
    }
    case 'pin-remove': { const old = await askPin('Enter your PIN to remove it'); if (old && U.checkPin(old)) { U.setPin(''); U.relock(); toast('PIN removed'); render({ keepScroll: true }); } else if (old) toast('That PIN is not right'); return; }
    case 'export': {
      const blob = new Blob([U.exportBackup()], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `marquee-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000); return;
    }
    case 'import': return $('#importInput').click();
    case 'reset': $('#resetWrap').innerHTML = '<span class="row" style="gap:8px">Erase profiles, lists, progress and your login from this browser? <button class="btn small danger" data-act="reset-yes">Erase</button><button class="btn small" data-act="reset-no">Cancel</button></span>'; return;
    case 'reset-no': return render({ keepScroll: true });
    case 'tv-size': return window.MQ_SET_TV_SIZE?.(d.size);
    case 'exit': return exitApp();
    case 'check-update': return import('./native/update.js').then((m) => m.checkNow());
    case 'ask-exit': return askExit();
    case 'voice': return listen();
    case 'reset-yes': { try { Object.keys(localStorage).filter((k) => k.startsWith('mq.')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ } await idb.del('catalog'); await idb.del('guide'); await idb.del('m3uText'); location.hash = ''; location.reload(); return; }
    case 'list-rename': {
      const l = U.data.lists[d.id];
      return openMenu(t, [{ title: 'Rename list' }], { placeholder: l.name, button: 'Save', onSubmit: (v) => { l.name = v.slice(0, 50); U.saveData(); render({ keepScroll: true }); } });
    }
    case 'list-delete': $(`#del-${d.id}`).innerHTML = `Delete? <button class="link-btn" data-act="list-delete-yes" data-id="${d.id}" style="color:var(--live)">Yes</button> <button class="link-btn" data-act="reset-no">No</button>`; return;
    case 'list-delete-yes': delete U.data.lists[d.id]; U.saveData(); toast('List deleted'); return render({ keepScroll: true });
    case 'more-genre': t.disabled = true; await moreGenre(d.key); t.disabled = false; return;
    case 'svod-more': t.disabled = true; await svodResults(true); t.disabled = false; return;
    case 'guide-more': V.guide.limit = (V.guide.limit || 200) + 200; return render({ keepScroll: true });
  }
}

/* ---------- Forms, inputs, toggles ---------- */
// First-run setup: the name and kids choice go to the install's first profile, and setup is not shown again.
function saveSetupProfile() {
  const name = $('#suName').value.trim().slice(0, 20);
  if (!name) { $('#suName').focus(); toast('Enter your name first'); return false; }
  U.updateProfile(U.currentProfile().id, { name, kids: $('#suKids').checked });
  store.set('mq.setup', 1); store.set('mq.picked', 1); app.picked = true;
  return true;
}

document.addEventListener('submit', async (e) => {
  const f = e.target; e.preventDefault();
  if (f.id === 'setupForm') {
    const url = $('#suUrl').value.trim();
    if (!saveSetupProfile()) return;
    if (!url) { $('#suUrl').focus(); return toast('Paste your M3U link'); }
    const urls = expandLinks(url);
    // Kept in memory first so the welcome screen can show the link again if loading it fails.
    U.settings.source = { type: 'm3u', url, ...(urls ? { urls } : {}), epgUrl: $('#suEpg').value.trim() };
    U.settings.noAuto = false; U.saveSettings();
    return connect(U.settings.source, { force: true, tab: 'm3u' });
  }
  if (f.id === 'loginForm') {
    const user = $('#lUser').value.trim(), pass = $('#lPass').value, host = $('#lHost').value.trim().replace(/\/+$/, '');
    const remember = $('#lRemember').checked;
    busy('Signing in…');
    try {
      const r = await providerSignIn({ user, pass, host, remember });
      busy('');
      U.settings.noAuto = false; U.saveSettings();
      if (r.saved) toast('Signed in. This server will remember you on every device.');
      return connect({ type: 'm3u', url: r.link, urls: expandLinks(r.link), saved: !!r.saved }, { force: true, tab: 'login' });
    } catch (err) { busy(''); return renderWelcome(view, 'login', err.message); }
  }
  if (f.id === 'xtreamForm') return connect({ type: 'xtream', server: $('#xServer').value.trim(), username: $('#xUser').value.trim(), password: $('#xPass').value }, { force: true });
  if (f.id === 'm3uForm') {
    const url = $('#mUrl').value.trim(); if (!url) return toast('Paste a playlist link first');
    const urls = expandLinks(url);
    let saved = false;
    if ($('#mRemember')?.checked) {
      busy('Saving your link…');
      try { saved = !!(await saveLink(url, true))?.saved; } catch (err) { busy(''); return renderWelcome(view, 'm3u', err.message); }
      busy('');
      if (saved) toast('Saved. Every device will open signed in.');
    }
    U.settings.noAuto = false; U.saveSettings();
    return connect({ type: 'm3u', url, ...(urls ? { urls } : {}), epgUrl: $('#mEpg').value.trim(), saved }, { force: true, tab: 'm3u' });
  }
  if (f.id === 'newList') { const n = $('#newListName').value.trim(); if (!n) return; U.createList(n); toast(`Created ${n}`); return render({ keepScroll: true }); }
  if (f.id === 'pickForm') {
    const n = $('#pickName').value.trim(); if (!n) return;
    const p = U.addProfile(n, $('#pickKids').checked);
    U.switchProfile(p.id); app.picked = true; store.set('mq.picked', 1);
    toast(`Welcome, ${p.name}`);
    return app.ready ? (location.hash = '#home', render()) : connect(U.settings.source);
  }
  if (f.id === 'profileForm') { const n = $('#pName').value.trim(); if (!n) return; U.addProfile(n, $('#pKids').checked); toast(`Added ${n}`); return render({ keepScroll: true }); }
  if (f.id === 'tmdbForm') { U.settings.tmdbKey = $('#sTmdb').value.trim(); U.saveSettings(); D.id = null; return toast('TMDB key saved. Details refresh as you open titles.'); }
  if (f.id === 'pwForm') {
    const r = await fetch('password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old: $('#pwOld').value, new: $('#pwNew').value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return toast(j.error || 'Could not change the password');
    f.reset(); return toast('Password changed. Other devices were signed out.');
  }
  if (f.id === 'connForm') { U.settings.proxyMode = $('#sProxy').value; U.settings.proxyKey = $('#sKey').value; U.saveSettings(); configureNet(U.settings); await checkProxy(); toast('Connection saved'); return render({ keepScroll: true }); }
  if (f.id === 'linkForm') {
    // Switch to another M3U link from Settings. The current library stays if the new link doesn't load.
    const url = $('#sLink').value.trim(), cur = U.settings.source || {};
    if (!/^https?:\/\//i.test(url)) return toast('Paste a link that starts with http:// or https://');
    if (cur.type === 'm3u' && url === cur.url) return toast('That is the link you are using now');
    const urls = expandLinks(url);
    U.settings.noAuto = false; U.saveSettings();
    if (await connect({ type: 'm3u', url, ...(urls ? { urls } : {}), epgUrl: cur.type === 'm3u' ? cur.epgUrl || '' : '' }, { force: true, tab: 'm3u' })) return toast('Switched to the new link');
    // It failed (connect showed why): put the current sign-in back, opening the library saved for it.
    await loadCatalog(cur, { allowStale: true }).catch(() => {}); hydrate();
    return;
  }
  if (f.id === 'epgForm') { U.settings.source.epgUrl = $('#sEpg').value.trim(); U.saveSettings(); return guideInBackground(true); }
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.catflag) {
    const map = { sports: 'sportsCats', hidden: 'hiddenCats', locked: 'lockedCats' }[t.dataset.catflag];
    const cat = C.cats.get(t.dataset.key);
    if (t.dataset.catflag === 'locked' && !t.checked && !U.pinSet() && catFlags(cat).auto.locked) toast('Tip: set a PIN instead to keep adult categories locked but viewable');
    U.settings[map][t.dataset.key] = t.checked; U.saveSettings(); return;
  }
  if (t.dataset.setting) {
    U.settings[t.dataset.setting] = t.checked; U.saveSettings(); toast('Saved');
    // Merging channels is done when the library is indexed: index the saved library again.
    if (t.dataset.setting === 'mergeChannels') { await loadCatalog(U.settings.source, { allowStale: true }).catch(() => {}); render({ keepScroll: true }); }
    return;
  }
  if (t.dataset.chip) { t.setAttribute(t.dataset.chip, t.value); if (await setFilter({ ...t.dataset })) return; }
  if (t.matches('[data-gsort]')) { V[t.dataset.gsort].gsort = t.value; return render(); }
  if (t.matches('[data-sort]')) { const k = t.id.replace('Sort', ''); V[k].sort = t.value; return render(); }
  if (t.matches('[data-local-state]')) { V.local.state = t.value; const first = markets().find((m) => m.state === t.value); if (first) { U.data.localMarket = first.market; U.saveData(); } return render(); }
  if (t.matches('[data-local-market]')) { U.data.localMarket = t.value; V.local.state = ''; V.local.team = ''; U.saveData(); toast(`Local channels set to ${t.value}`); return render(); }
  if (t.matches('[data-local-find]')) { const m = markets().find((x) => x.market.toLowerCase() === t.value.trim().toLowerCase()); if (m) { U.data.localMarket = m.market; V.local.state = ''; U.saveData(); toast(`Local channels set to ${m.market}`); render(); } else toast('Pick a city from the list'); return; }
});
const onFilter = debounce((t) => {
  const k = t.dataset.filter, val = t.value;
  if (k === 'svod') { V.sportsVod.q = val; return svodResults(); }
  if (k === 'svodlocal') V.sportsVod.q = val;
  if (k === 'movies' || k === 'shows' || k === 'live') V[k].q = val;
  else if (k === 'slive') V.sportsLive.q = val;
  else if (k === 'search') V.search.q = val;
  else if (k === 'cats') S.catQ = val;
  const pos = t.selectionStart;
  render({ keepScroll: k !== 'search' });
  const again = $(`[data-filter="${k}"]`);
  if (again) { if (again.inputMode === 'none') again.focus(); else typeIn(again); try { again.setSelectionRange(pos, pos); } catch { /* ignore */ } }
}, 220);
document.addEventListener('input', (e) => { if (e.target.dataset?.filter) onFilter(e.target); });

$('#fileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  const text = await f.text();
  await idb.set('m3uText', text);
  connect({ type: 'm3u', file: f.name, url: '', text, epgUrl: $('#mEpg')?.value?.trim() || '' }, { force: true, tab: 'm3u' });
});
$('#epgFileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  busy('Reading guide…');
  try {
    const buf = await f.arrayBuffer();
    const u8 = new Uint8Array(buf);
    const text = u8[0] === 0x1f && u8[1] === 0x8b ? await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(u8);
    await loadGuide({ text, force: true });
    toast(`Guide loaded for ${C.epg.size} channels`);
  } catch { toast('That file is not a readable XMLTV guide'); }
  busy(''); render({ keepScroll: true });
});
$('#importInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  try { U.importBackup(await f.text()); toast('Backup imported'); render(); } catch { toast('That file is not a Marquee backup'); }
});
$('#railProfile').addEventListener('click', (e) => {
  openMenu(e.currentTarget, [
    { title: 'Profiles' },
    ...U.getProfiles().map((p) => ({ label: p.name + (p.kids ? ' (Kids)' : ''), checked: p.id === U.currentProfile().id, onSelect: () => { U.switchProfile(p.id); toast(`Switched to ${p.name}`); render(); } })),
    { label: 'Settings', onSelect: () => { location.hash = '#settings'; } },
    ...(window.MQ_NATIVE ? [{ label: 'Exit Marquee', onSelect: askExit }] : []),
  ]);
});

/* ---------- Keyboard ---------- */
document.addEventListener('keydown', (e) => {
  if (playerKey(e) || multiviewKey(e) || spatialKey(e)) { e.preventDefault(); return; }
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') { if ($('.menu')) return closeMenu(); if (modalOpen()) return closeModal(); if (['movie', 'show'].includes(route().name)) return history.back(); }
  if (typing || !app.ready) return;
  if (e.key === '/') { e.preventDefault(); location.hash = '#search'; setTimeout(() => $('#bigSearch')?.focus(), 30); }
  else if (e.key === 'g') location.hash = '#guide';
  else if ((e.key === 'Enter' || e.key === ' ') && document.activeElement?.classList.contains('chan')) { e.preventDefault(); document.activeElement.click(); }
});

/* ---------- Timers: clock, hero rotation, reminders ---------- */
let heroT;
function heroTimer() {
  clearInterval(heroT);
  // On a TV or a phone the featured title stays put: a carousel that changes on its own is too busy there.
  if (window.MQ_TV || matchMedia('(hover: none)').matches) return;
  heroT = setInterval(() => {
    if (route().name !== 'home' || playerOpen() || modalOpen() || main.scrollTop > 300 || !V.heroItems?.length) return;
    // Don't redraw the rows under someone browsing them with a remote or the keyboard.
    if (document.activeElement?.closest('#view .strip')) return;
    V.heroI = (V.heroI + 1) % V.heroItems.length;
    render({ keepScroll: true });
  }, 10000);
}
// Live scores on Sports Live and Home refresh every minute.
setInterval(() => { if (app.ready && route().name === 'sports-live' && !document.hidden) dispatchEvent(new CustomEvent('mq:render')); }, 60e3);
setInterval(() => { for (const c of $$('[data-clock]')) c.textContent = fmtTime(Date.now()); }, 15000);
// Refreshes the library without blocking anyone: after opening with a saved copy that was due a refresh,
// and every 30 minutes for section-list providers (event channels are renamed per game). Not while
// something is playing; it tries again a minute later.
let refreshing = false;
async function refreshLibrary() {
  const src = U.settings.source;
  if (!app.ready || refreshing || !src || src.type === 'demo' || src.file) return;
  if (playerOpen() || multiviewOpen()) { setTimeout(refreshLibrary, 60e3); return; }
  refreshing = true;
  try { await loadCatalog(src, {}); hydrate(); if (!document.activeElement?.matches('input')) render({ keepScroll: true }); moreShowsInBackground(); }
  catch { /* the saved library stays; try again next time */ }
  finally { refreshing = false; }
}
setInterval(() => { const src = U.settings.source; if (src?.urls?.length || expandLinks(src?.url || '')) refreshLibrary(); }, 30 * 60e3);
setInterval(() => {
  const now = Date.now();
  for (const r of U.data.reminders) {
    if (r.notified || r.s - now > 60e3 || r.e < now) continue;
    r.notified = true; U.saveData();
    const ch = C.byId.get(r.chId); if (!ch) continue;
    toast(`${r.title} is starting on ${ch.name}`, { action: 'Watch now', onAction: () => openPlayer(ch, { list: zapList(ch) }) });
    try { if (document.hidden && Notification.permission === 'granted') new Notification('Starting now on ' + ch.name, { body: r.title }); } catch { /* ignore */ }
  }
}, 20000);

/* ---------- Voice (Android: the Speak button on Search, or the remote's mic or search button) ---------- */
// Android's own speech recogniser hears it (DevicePlugin.java); this decides what was meant:
// "watch ESPN" or "channel 205" tunes in, a page name ("TV guide") opens it, an exact title opens it,
// and anything else is searched for.
let listening = false, pendingVoice = '';
async function listen() {
  if (!window.MQAndroid?.canListen?.()) { toast('Voice search is not available on this device'); return; }
  if (listening) return;
  listening = true;
  try { const r = await window.Capacitor.nativePromise('MQDevice', 'listen', {}); if (r?.text) heard(r.text); }
  catch (e) { toast(e?.message || 'Voice search did not work. Try again.'); }
  finally { listening = false; }
}
window.mqVoice = () => { if (app.ready) listen(); return true; };
window.mqHeard = (text) => { if (app.ready) heard(text); else pendingVoice = text; };

const VOICE_PAGES = { home: 'home', search: 'search', movies: 'movies', films: 'movies', shows: 'shows', 'tv shows': 'shows', 'live tv': 'live', live: 'live', channels: 'live', local: 'local', 'local channels': 'local', guide: 'guide', 'tv guide': 'guide', 'my list': 'list', list: 'list', sports: 'sports-live', 'sports live': 'sports-live', 'live sports': 'sports-live', 'sports on demand': 'sports-vod', settings: 'settings' };
// Channel names without the extras providers add ("US: ESPN HD" -> "espn").
const chanKey = (s) => norm(s).replace(/^[a-z]{2,3}\s*[:|]\s*/, '').replace(/\b(hd|fhd|uhd|sd|4k|hevc|east|usa?|channel|tv)\b/g, '').replace(/[^a-z0-9]/g, '');
const titleKey = (s) => norm(s).replace(/^the\s+/, '').replace(/\(\d{4}\)/, '').replace(/[^a-z0-9]/g, '');
function bestChannel(q) {
  const k = chanKey(q); if (!k) return null;
  const live = C.live.filter(visible);
  return live.find((c) => chanKey(c.name) === k) || live.filter((c) => chanKey(c.name).startsWith(k)).sort((a, b) => a.name.length - b.name.length)[0] || null;
}
function bestTitle(q) {
  const k = titleKey(q); if (!k) return null;
  return [...C.movies, ...C.shows].find((x) => visible(x) && titleKey(x.title) === k) || null;
}
function heard(said) {
  said = said.trim(); if (!said) return;
  toast(`“${said}”`);
  let q = norm(said).replace(/^(ok(ay)?|hey|marquee)[, ]+/, '').replace(/\s+(on marquee|please)$/, '').trim();
  const verb = /^(watch|play|tune to|tune in to|turn on|put on|switch to|go to channel|channel)\s+/.exec(q);
  if (verb) q = q.slice(verb[0].length).replace(/^channel\s+/, '');
  else q = q.replace(/^(search for|search|find|look for|show me|open|go to)\s+/, '');
  if (!q) return;
  const page = !verb && VOICE_PAGES[q.replace(/^the\s+/, '').replace(/\s+page$/, '')];
  if (page) { location.hash = '#' + page; return; }
  if (/^\d{1,5}$/.test(q)) {
    const ch = C.live.find((c) => +c.num === +q && visible(c));
    if (ch) return openPlayer(ch, { list: zapList(ch) });
    return toast(`No channel ${q}`);
  }
  const ch = bestChannel(q), title = bestTitle(q);
  if (verb && ch && chanKey(ch.name) === chanKey(q)) return openPlayer(ch, { list: zapList(ch) });
  if (title) {
    location.hash = `#${title.type}/${title.id}`;
    // "Play <movie>" starts it once its page is up (a show opens on its episodes).
    if (verb && title.type === 'movie') setTimeout(() => $(`#view [data-play="${title.id}"]`)?.click(), 400);
    return;
  }
  if (ch && (verb || chanKey(ch.name) === chanKey(q))) return openPlayer(ch, { list: zapList(ch) });
  V.search.q = q;
  if (route().name === 'search') render(); else location.hash = '#search';
}

/* ---------- Back button (Android phone/TV remote): close what's open, else go back a page ---------- */
window.mqBack = () => {
  if (playerOpen()) { playerBack(); return true; }
  if (multiviewOpen()) { closeMultiview(); return true; }
  if (modalOpen()) { closeModal(); return true; }
  if (document.querySelector('.menu')) { closeMenu(); return true; }
  if (app.ready && route().name !== 'home') { if (history.length > 1) history.back(); else location.hash = '#home'; return true; }
  // On Home, Back first returns to the menu at the side; pressed again there, it asks whether to exit.
  const onRail = document.activeElement?.closest?.('#rail');
  const home = $('#railItems [aria-current="page"]');
  if (app.ready && home && !onRail && !$('#rail').hidden && getComputedStyle($('#rail')).display !== 'none') {
    main.scrollTo({ top: 0 }); home.focus({ preventScroll: true }); document.documentElement.classList.add('kbd-nav'); return true;
  }
  if (window.MQAndroid?.exit) { askExit(); return true; }
  return false;
};

/* ---------- Exiting ---------- */
// Leaving Marquee closes it completely (Android otherwise keeps apps waiting in the background), and it
// never plays on in the background: going to another app or the TV's home screen stops playback.
function askExit() {
  modal(`<h2>Exit Marquee?</h2><p>Playback stops and Marquee closes completely. Nothing keeps running in the background.</p>
    <div class="row"><button class="btn primary" data-act="exit">Exit</button><button class="btn" data-close>Stay</button></div>`);
}
function exitApp() {
  window.mqStop();
  if (window.MQAndroid?.exit) window.MQAndroid.exit();
  else window.close();   // the desktop app quits when its window closes
}
window.mqStop = () => { if (playerOpen()) closePlayer(); if (multiviewOpen()) closeMultiview(); };

/* ---------- Boot ---------- */
(async function boot() {
  configureNet(U.settings);
  view.innerHTML = '<div class="welcome"><span class="spin"></span></div>';
  bare(true);
  await checkProxy();
  await checkTmdbServer();
  heroTimer();
  // The desktop and Android apps look for a newer build shortly after starting.
  if (window.MQ_NATIVE) import('./native/update.js').then((m) => setTimeout(m.checkForUpdate, 5000)).catch(() => {});
  // No build carries a provider link. A new install asks for the viewer's name and their own M3U link first;
  // installs that already have a sign-in or profiles skip that.
  if (!store.get('mq.setup')) {
    if (U.settings.source || store.get('mq.profiles')) store.set('mq.setup', 1);
    else { renderSetup(view); return; }
  }
  if (!U.settings.source || (U.settings.noAuto && U.settings.source.type !== 'demo')) {
    // A sign-in saved on this server lets any device open straight into the app.
    const acct = U.settings.noAuto ? null : await savedAccount().catch(() => null);
    if (!acct) { renderWelcome(view, 'login'); return; }
    U.settings.source = { type: 'm3u', url: acct.link, urls: expandLinks(acct.link), saved: true }; U.saveSettings();
  }
  // Ask who's watching on the very first run (so each person can add themselves), and whenever there is a choice.
  if ((U.getProfiles().length > 1 || !store.get('mq.picked')) && !app.picked) { renderProfilePicker(view); return; }
  connect(U.settings.source, { tab: U.settings.source.type === 'xtream' ? 'xtream' : U.settings.source.type === 'm3u' ? 'login' : 'demo' });
})();
