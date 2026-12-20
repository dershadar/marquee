// Player: live, movies, episodes and catch-up, with zapping, tracks, sleep timer, PiP and multiview.
import { $, $$, esc, icon, solid, fmtTime, fmtDay, fmtClock, fmtDur, toast, hue, store } from './util.js';
import { proxify, imgSrc, useProxy } from './net.js';
import { C, streamUrl, catchupUrl, nowNext, shortEpg, visible, catName, variants } from './catalog.js';
import { settings, data, saveData, isFav, toggleFav, setProgress, progress, pushHistory } from './user.js';
import { openMenu, closeMenu } from './ui.js';

/* ---------- Engine: picks hls.js, mpegts.js or native playback, falling back in order ---------- */
// A see-through 1x1 poster. Without one, Android draws its own grey box with a play icon behind every video until
// the first frame arrives.
const NO_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export class Engine {
  constructor(video) { this.v = video; this.hls = null; this.ts = null; this.mode = ''; this.onFatal = null; video.poster = NO_POSTER; }
  plan(url, live) {
    const u = url.toLowerCase().split('?')[0];
    const hlsOk = !!window.Hls?.isSupported?.();
    const tsOk = !!window.mpegts?.getFeatureList?.().mseLivePlayback;
    const q = [];
    if (/\.m3u8?$/.test(u)) { if (hlsOk) q.push('hls'); q.push('native'); }
    else if (u.endsWith('.ts') || (live && !/\.\w{2,4}$/.test(u))) { if (tsOk) q.push('mpegts'); if (hlsOk) q.push('hls'); q.push('native'); }
    else if (!/\.\w{2,4}$/.test(u)) { if (hlsOk) q.push('hls', 'hls'); q.push('native'); }   // extension-less provider links are usually HLS; a second try rides out CDN hiccups
    else { q.push('native'); if (hlsOk) q.push('hls'); }
    return q;
  }
  load(url, { live = false, start = 0 } = {}) {
    // iPhones can't play raw MPEG-TS (no MediaSource for mpegts.js), but Xtream servers hand out the same
    // channel as HLS when asked for .m3u8 instead of .ts.
    if (!window.mpegts?.getFeatureList?.().mseLivePlayback && /\/\d+\.ts(\?|$)/i.test(url)) url = url.replace(/\.ts(\?|$)/i, '.m3u8$1');
    this.url = url; this.live = live; this.start = start;
    this.t0 = performance.now(); this.startup = 0;
    this.queue = this.plan(url, live);
    this.next();
  }
  next() {
    const mode = this.queue.shift();
    this.destroy();
    if (!mode) { this.onFatal?.(); return; }
    this.mode = mode;
    const v = this.v, src = proxify(this.url), fail = () => this.next();
    // Android phones and TV boxes keep less video in memory: two and a half minutes of 1080p held there (with the
    // rest of the app) got the app closed on TV boxes after 5 to 10 minutes of watching.
    const lean = window.MQ_NATIVE === 'android' || (navigator.deviceMemory || 8) <= 2;
    if (mode === 'hls') {
      const h = this.hls = new Hls({
        enableWorker: true, backBufferLength: lean ? 30 : 120, maxBufferLength: lean ? 30 : 40, maxBufferSize: (lean ? 30 : 60) * 1e6, liveDurationInfinity: true,
        // Provider CDNs drop requests now and then: retry pieces generously before treating it as an error.
        fragLoadPolicy: { default: { maxTimeToFirstByteMs: 12000, maxLoadTimeMs: 120000, timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 8, retryDelayMs: 500, maxRetryDelayMs: 4000 } } },
        playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 12000, maxLoadTimeMs: 30000, timeoutRetry: { maxNumRetry: 3, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 5, retryDelayMs: 700, maxRetryDelayMs: 4000 } } },
      });
      let recovered = false;
      h.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; h.recoverMediaError(); }
        // The channel's playlist can't be fetched at all: if there is another copy of the channel, go to it
        // rather than trying the other playback methods on the same dead address.
        else if (d.type === Hls.ErrorTypes.NETWORK_ERROR && /manifest/i.test(d.details) && this.onDeadLink?.()) return;
        else if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !recovered && this.live) { recovered = true; h.startLoad(); }
        else fail();
      });
      h.on(Hls.Events.MANIFEST_PARSED, () => {
        // Drop decoy variants (high resolution, near-zero bitrate) that play as a green screen.
        const bad = h.levels.map((l, i) => (l.width && l.bitrate && l.bitrate < l.width * l.height * 0.25 ? i : -1)).filter((i) => i >= 0);
        if (bad.length && bad.length < h.levels.length) for (const i of bad.reverse()) { try { h.removeLevel(i); } catch { /* older hls.js */ } }
        this.onTracks?.();
      });
      h.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => this.onTracks?.());
      h.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => this.onTracks?.());
      h.loadSource(src); h.attachMedia(v);
    } else if (mode === 'mpegts') {
      this.ts = mpegts.createPlayer({ type: 'mpegts', isLive: this.live, url: src }, { enableWorker: true, liveBufferLatencyChasing: false, lazyLoad: !this.live, autoCleanupSourceBuffer: true,
        ...(lean ? { autoCleanupMaxBackwardDuration: 30, autoCleanupMinBackwardDuration: 15 } : {}),
        // Live TV: hand video to the player as it arrives instead of first collecting a few hundred KB.
        enableStashBuffer: !this.live });
      this.ts.on(mpegts.Events.ERROR, fail);
      this.ts.attachMediaElement(v); this.ts.load();
    } else {
      v.src = src;
      v.onerror = () => { v.onerror = null; fail(); };
    }
    if (this.start) v.addEventListener('loadedmetadata', () => { try { v.currentTime = this.start; } catch { /* ignore */ } }, { once: true });
    // Watchdog: if nothing has started after 25 seconds, try the next playback method.
    clearTimeout(this.watch);
    const started = () => { clearTimeout(this.watch); if (!this.startup) this.startup = (performance.now() - this.t0) / 1000; };
    v.addEventListener('playing', started, { once: true });
    this.watch = setTimeout(() => { if (v.readyState < 3) { if (this.queue.length) fail(); else this.onDeadLink?.(); } }, 25000);
    v.play().catch(() => {});
  }
  destroy() {
    clearTimeout(this.watch);
    try { this.hls?.destroy(); } catch { /* ignore */ }
    try { this.ts?.pause(); this.ts?.unload(); this.ts?.detachMediaElement(); this.ts?.destroy(); } catch { /* ignore */ }
    this.hls = this.ts = null;
    this.v.onerror = null;
    this.v.removeAttribute('src');
    try { this.v.load(); } catch { /* ignore */ }
  }
  get audioTracks() { return this.hls?.audioTracks?.map((t, i) => ({ i, label: t.name || t.lang || `Track ${i + 1}`, on: this.hls.audioTrack === i })) || []; }
  setAudio(i) { if (this.hls) this.hls.audioTrack = i; }
  get subTracks() { return this.hls?.subtitleTracks?.map((t, i) => ({ i, label: t.name || t.lang || `Subtitles ${i + 1}`, on: this.hls.subtitleTrack === i })) || []; }
  setSub(i) { if (this.hls) { this.hls.subtitleTrack = i; this.hls.subtitleDisplay = i >= 0; } }
  liveEdge() {
    if (this.hls?.liveSyncPosition) return this.hls.liveSyncPosition;
    const s = this.v.seekable; return s.length ? s.end(s.length - 1) : this.v.duration;
  }
  stats() {
    const v = this.v, q = v.getVideoPlaybackQuality?.();
    const lvl = this.hls?.levels?.[this.hls.currentLevel];
    let buf = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) buf = v.buffered.end(i) - v.currentTime;
    return { Engine: { hls: 'HLS (hls.js)', mpegts: 'MPEG-TS (mpegts.js)', native: 'Native' }[this.mode] || '—', Resolution: v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : '—', Bitrate: lvl?.bitrate ? `${(lvl.bitrate / 1e6).toFixed(1)} Mbps` : '—', Buffer: `${buf.toFixed(1)} s`, Dropped: q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}` : '—', Route: useProxy() ? 'proxy.php' : 'direct', Startup: this.startup ? `${this.startup.toFixed(1)} s` : '—' };
  }
}

/* ---------- Main player ---------- */
const el = $('#player'), video = $('#video');
const engine = new Engine(video);
export const P = { item: null, kind: '', list: [], prog: null, ctx: {}, idleT: 0, saveT: 0, numBuf: '', numT: 0, sleepAt: 0, sleepT: 0, statsT: 0, hooks: {} };

const live = () => P.kind === 'live';
const vod = () => P.kind === 'movie' || P.kind === 'episode' || P.kind === 'catchup';

function setMsg(html) { const m = $('#pMsg'); m.hidden = !html; m.innerHTML = html ? `<div>${html}</div>` : ''; }
engine.onFatal = () => { if (live() && nextCopy()) return; failed(); };
engine.onDeadLink = () => live() && nextCopy();
const failed = () => setMsg(`<b>This stream won't play.</b><p class="muted" style="margin:0">${useProxy() ? 'The channel may be offline, your connection limit may be reached, or this browser can\'t decode the format (some MKV/AC3 files).' : 'Browsers block most provider streams. Upload proxy.php next to index.html so streams go through your server.'}</p><div class="row"><button class="btn small" id="pRetry">Try again</button>${live() ? '<button class="btn small" id="pZapNext">Next channel</button>' : ''}</div>`);
engine.onTracks = () => { $('#pAudio').hidden = engine.audioTracks.length < 2; $('#pSubs').hidden = !engine.subTracks.length; };

export function openPlayer(item, opts = {}) {
  closeMenu();
  // A favorite or history entry can point at a copy that is now merged into another channel.
  if (item?.dupOf && C.byId.get(item.dupOf)) item = C.byId.get(item.dupOf);
  P.hooks.beforeOpen?.();
  const prevLive = live() ? P.item : null;
  if (vod()) saveProgress();
  P.ctx = opts;
  P.item = item;
  P.kind = item.type === 'catchup' ? 'catchup' : item.type;
  P.prog = item.type === 'catchup' ? item.prog : null;
  el.hidden = false;
  keepAwake(true);
  document.body.style.overflow = 'hidden';
  setMsg('<span class="spin"></span>');
  $('#pNextEp').hidden = true;
  $('#pAudio').hidden = $('#pSubs').hidden = true;
  video.playbackRate = 1; $('#pSpeed').textContent = '1×';

  let url, start = 0;
  if (P.kind === 'live') {
    // Merged channels have several copies (catalog.js); start with the one that last worked.
    const all = variants(item), pick = Math.max(0, all.findIndex((c) => c.id === goodCopy.get(item.id)));
    P.copies = [...all.slice(pick), ...all.slice(0, pick)]; P.copy = 0; P.recover = 0;
    url = streamUrl(P.copies[0]);
    if (prevLive && prevLive.id !== item.id) { data.prevChannel = prevLive.id; }
    data.lastChannel = item.id; saveData();
    P.list = (opts.list || P.list || C.live).filter(visible);
    if (!P.list.some((c) => c.id === item.id)) P.list = C.live.filter((c) => c.cat === item.cat && visible(c));
    shortEpg(item).then(paint);
  } else if (P.kind === 'catchup') {
    url = catchupUrl(item.ch, item.prog);
  } else {
    url = streamUrl(item);
    const p = progress(item.id);
    if (!opts.restart && p && !p.done && p.t > 20) start = p.t - 3;
  }
  pushHistory(P.kind === 'catchup' ? item.ch.id : item.id);
  if (!url) { setMsg('<b>No stream address for this title.</b>'); return; }
  P.started = false;
  P.upNextOff = false; P.skipped = false; hideUpNext(); $('#pSkip').hidden = true;
  playedTo = seekFrom = run = null;
  closeChList();
  engine.load(url, { live: P.kind === 'live', start });
  paint();
  // Changing channel shows a short now/next banner instead of all the controls.
  if (live()) { el.classList.add('idle'); clearTimeout(P.idleT); showBanner(); } else wake();
  el.focus?.();
}

/* ---------- Keeping live channels playing ---------- */
const goodCopy = new Map();   // channel id -> id of the copy that played (this session)
/** Moves to the channel's next copy. False when there is none left. */
function nextCopy() {
  if (!P.copies || P.copy + 1 >= P.copies.length) return false;
  P.copy++; P.recover = 0; P.started = false;
  toast(`That stream stopped working. Switched to another copy of ${P.item.name}.`);
  engine.load(streamUrl(P.copies[P.copy]), { live: true });
  return true;
}
// A live stream that freezes (the picture stops but no error is reported) is restarted quietly; if it
// keeps freezing, the next copy of the channel is tried.
let lastT = -1, stuck = 0;
setInterval(() => {
  if (!live() || !P.started || video.paused || document.hidden) { stuck = 0; lastT = -1; return; }
  if (video.currentTime !== lastT) { lastT = video.currentTime; stuck = 0; return; }
  if ((stuck += 2) < 12) return;
  stuck = 0; lastT = -1;
  if (P.recover++ < 2) { P.started = false; engine.load(engine.url, { live: true }); }
  else if (!nextCopy()) { P.recover = 0; P.started = false; engine.load(engine.url, { live: true }); }
}, 2000);

/* Keep the screen on while something plays (TV boxes and phones dim otherwise). */
let wakeLock = null;
function keepAwake(on) {
  try { window.MQAndroid?.keepAwake?.(on); } catch { /* not in the Android app */ }
  if (on && 'wakeLock' in navigator && !wakeLock) navigator.wakeLock.request('screen').then((l) => { wakeLock = l; l.addEventListener?.('release', () => { wakeLock = null; }); }).catch(() => {});
  if (!on && wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}
export function closePlayer() {
  if (el.hidden) return;
  keepAwake(false);
  saveProgress();
  engine.destroy();
  cancelSleep();
  closeChList(); closeAbout(); $('#pBanner').hidden = true; el.classList.remove('dim'); clearTimeout(P.dimT); clearTimeout(P.awakeT);
  hideUpNext(); $('#pSkip').hidden = true;
  el.hidden = true; P.item = null; P.kind = '';
  document.body.style.overflow = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  $('#pStats').hidden = true;
  P.hooks.onClose?.();
}
export const playerOpen = () => !el.hidden;

function saveProgress() {
  if (!P.item || !(P.kind === 'movie' || P.kind === 'episode') || !video.duration) return;
  const it = P.item;
  const extra = it.type === 'episode' ? { show: it.show, s: it.season, e: it.episode, title: it.title } : {};
  setProgress(it.id, video.currentTime, video.duration, extra);
}

function logoHtml(item) {
  const src = imgSrc(item.logo);
  return src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : esc((item.name || '').slice(0, 4).toUpperCase());
}

/** Repaints titles, timeline labels and the channel strip. */
function paint() {
  const it = P.item; if (!it) return;
  let title = '', sub = '';
  $('#pLive').hidden = !live();
  $('#pCatchup').hidden = P.kind !== 'catchup';
  $('#pMulti').hidden = !live();
  $('#pLast').hidden = !(live() && data.prevChannel && data.prevChannel !== it.id);
  $('#pStripHead').hidden = $('#pStrip').hidden = !live();
  $('#pChans').hidden = !live();
  $('#pRew').hidden = $('#pFwd').hidden = live() && engine.mode === 'mpegts';
  $('#pSpeed').hidden = !vod();
  if (live()) {
    const { now, next } = nowNext(it);
    title = now?.t || it.name;
    sub = [`${it.name}${it.num ? ` · CH ${it.num}` : ''}`, now ? `${fmtTime(now.s)} – ${fmtTime(now.e)}` : catName(it.cat), next ? `Next: ${next.t} at ${fmtTime(next.s)}` : ''].filter(Boolean).join(' · ');
    $('#pLogo').innerHTML = logoHtml(it);
    P.prog = now || null;
    paintStrip();
    if (!$('#pBanner').hidden) fillBanner();
  } else if (P.kind === 'catchup') {
    title = it.prog.t; sub = `${it.ch.name} · ${new Date(it.prog.s).toLocaleDateString([], { weekday: 'long' })} ${fmtTime(it.prog.s)} – ${fmtTime(it.prog.e)}`;
    $('#pLogo').innerHTML = logoHtml(it.ch);
  } else if (P.kind === 'episode') {
    const sh = C.byId.get(it.show);
    title = sh?.title || 'Episode'; sub = `S${it.season} E${it.episode}${it.title ? ' · ' + it.title : ''}`;
    $('#pLogo').innerHTML = '';
  } else {
    title = it.title || it.name; sub = [it.year, catName(it.cat)].filter(Boolean).join(' · ');
    $('#pLogo').innerHTML = '';
  }
  $('#pTitle').textContent = title;
  $('#pSub').textContent = sub;
  const favId = P.kind === 'episode' ? it.show : P.kind === 'catchup' ? it.ch.id : it.id;
  $('#pFav').innerHTML = isFav(favId) ? solid.heart : icon('heart');
  $('#pFav').classList.toggle('on', isFav(favId));
  // An open What's on panel follows the channel when zapping.
  if (!about.hidden) fillAbout();
  tick();
}

function paintStrip() {
  const i = Math.max(0, P.list.findIndex((c) => c.id === P.item.id));
  const n = P.list.length, cards = [];
  for (let k = -2; k <= 2 && cards.length < Math.min(5, n); k++) {
    const c = P.list[(i + k + n * 3) % n];
    if (cards.some((x) => x.id === c.id)) continue;
    cards.push(c);
  }
  $('#pStrip').innerHTML = cards.map((c) => {
    const { now } = nowNext(c);
    const pc = now ? ((Date.now() - now.s) / (now.e - now.s)) * 100 : 0;
    // The channel cards are for mouse and touch: on a remote, Up/Down change channel and the arrows skip them.
    return `<button class="p-card${c.id === P.item.id ? ' cur' : ''}" data-zap="${c.id}" data-noremote><span class="logo-box">${logoHtml(c)}</span><span class="tx"><b>${esc(c.name)}</b><small>${esc(now?.t || catName(c.cat))}</small>${now ? `<span class="mini-bar" style="margin-top:2px"><i style="width:${pc.toFixed(0)}%"></i></span>` : ''}</span></button>`;
  }).join('');
}

/* ---------- Channel banner: logo, number, now and next, for a few seconds after changing channel ---------- */
function fillBanner() {
  const it = P.item, { now, next } = nowNext(it);
  const pc = now ? Math.min(100, ((Date.now() - now.s) / (now.e - now.s)) * 100) : 0;
  $('#pBanner').innerHTML = `<span class="logo-box">${logoHtml(it)}</span><div class="tx">
    <div class="b-top">${it.num ? `<span class="b-num">${esc(it.num)}</span>` : ''}<b>${esc(it.name)}</b></div>
    <div class="b-now"><b>${esc(now?.t || catName(it.cat))}</b>${now ? `<span class="muted">${fmtTime(now.s)} – ${fmtTime(now.e)}</span>` : ''}</div>
    ${now ? `<span class="mini-bar"><i style="width:${pc}%"></i></span>` : ''}
    ${next ? `<div class="muted b-next">Next · ${esc(next.t)} at ${fmtTime(next.s)}</div>` : ''}
    ${window.MQ_TV ? '<div class="muted b-next">OK · buttons  ·  Menu · channel list</div>' : ''}</div>`;
}
function showBanner() {
  if (!live()) return;
  fillBanner();
  $('#pBanner').hidden = false;
  clearTimeout(P.bannerT);
  P.bannerT = setTimeout(() => { $('#pBanner').hidden = true; }, 4500);
}

/* ---------- What's on: the info button (or I / the remote's Info key) explains what is playing ---------- */
const about = $('#pAbout');
export const aboutOpen = () => !about.hidden;
function minsLeft(e) { const m = Math.max(0, Math.round((e - Date.now()) / 60e3)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min left` : `${m} min left`; }
function progHtml(p, { onNow = false } = {}) {
  const pc = onNow ? Math.min(100, Math.max(0, ((Date.now() - p.s) / (p.e - p.s)) * 100)) : 0;
  const meta = [`${fmtDay(p.s)}, ${fmtTime(p.s)} – ${fmtTime(p.e)}`, p.ep, p.c?.length ? p.c.join(', ') : '', p.r ? `Rated ${p.r}` : ''].filter(Boolean);
  return `${p.i ? `<img class="ab-pic" src="${esc(imgSrc(p.i))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <h3>${esc(p.t)}</h3>${p.st ? `<b class="ab-st">${esc(p.st)}</b>` : ''}
    <div class="ab-meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('<span class="dotsep"></span>')}</div>
    ${onNow ? `<div class="ab-prog"><span class="mini-bar"><i style="width:${pc.toFixed(0)}%"></i></span><span class="muted">${minsLeft(p.e)}</span></div>` : ''}
    <p>${esc(p.d || 'No description in the guide for this programme.')}</p>`;
}
function fillAbout() {
  const it = P.item; if (!it) return;
  let head = '', body = '';
  if (live() || P.kind === 'catchup') {
    const ch = live() ? it : it.ch;
    const prog = live() ? nowNext(ch).now : it.prog;
    // What follows this programme on the channel.
    const next = live() ? nowNext(ch).next : (C.epg.get(ch.id) || []).find((p) => p.s >= prog.e);
    head = `<span class="logo-box">${logoHtml(ch)}</span><div class="ab-ch">${ch.num ? `<span class="b-num">${esc(ch.num)}</span>` : ''}<b>${esc(ch.name)}</b>
      ${live() ? '<span class="live-pill">LIVE</span>' : '<span class="pill">CATCH-UP</span>'}</div>`;
    body = prog ? progHtml(prog, { onNow: live() }) : `<h3>${esc(ch.name)}</h3><p class="muted">The guide has nothing for this channel right now.</p>`;
    if (next) body += `<div class="ab-next"><span class="eyebrow">Up next · ${fmtTime(next.s)}</span><b>${esc(next.t)}</b>${next.d ? `<p>${esc(next.d)}</p>` : ''}</div>`;
  } else {
    const sh = P.kind === 'episode' ? C.byId.get(it.show) : null;
    const title = sh?.title || it.title || it.name;
    const meta = [sh ? `Season ${it.season}, episode ${it.episode}` : '', it.year || sh?.year, catName(it.cat), it.genre || sh?.genre, (it.rating || sh?.rating) ? `★ ${it.rating || sh?.rating}` : ''].filter(Boolean);
    const plot = it.plot || it.info?.plot || sh?.plot || '';
    head = `<div class="ab-ch"><b>${esc(P.kind === 'episode' ? 'Episode' : 'Movie')}</b></div>`;
    body = `<h3>${esc(title)}</h3>${sh && it.title ? `<b class="ab-st">${esc(it.title)}</b>` : ''}
      <div class="ab-meta">${meta.map((m) => `<span>${esc(String(m))}</span>`).join('<span class="dotsep"></span>')}</div>
      ${video.duration ? `<div class="ab-prog"><span class="mini-bar"><i style="width:${((video.currentTime / video.duration) * 100).toFixed(0)}%"></i></span><span class="muted">${fmtDur(video.duration - video.currentTime)} left</span></div>` : ''}
      ${plot ? `<p>${esc(plot)}</p>` : ''}`;
  }
  about.innerHTML = `<div class="ab-head">${head}</div><div class="ab-body">${body}</div>
    <div class="row"><button class="pbtn text" id="pAboutClose">Close</button><button class="pbtn text" id="pAboutStats">${$('#pStats').hidden ? 'Stream details' : 'Hide stream details'}</button></div>`;
}
function openAbout() {
  fillAbout();
  about.hidden = false;
  $('#pBanner').hidden = true;
  closeChList();
  // On a TV the remote lands on Close, so OK or Back puts it away.
  if (document.documentElement.classList.contains('kbd-nav') || window.MQ_TV) $('#pAboutClose')?.focus({ preventScroll: true });
}
function closeAbout() {
  if (about.hidden) return;
  if (about.contains(document.activeElement)) document.activeElement.blur();
  about.hidden = true; about.innerHTML = '';
}
const toggleAbout = () => (about.hidden ? openAbout() : closeAbout());

/* ---------- Channel list: OK during live TV, or the Channels button ---------- */
const chl = $('#pChList');
export const chListOpen = () => !chl.hidden;
function openChList() {
  const list = P.list.length ? P.list : C.live.filter(visible);
  const i = Math.max(0, list.findIndex((c) => c.id === P.item.id));
  const from = Math.max(0, Math.min(i - 150, list.length - 300));
  const row = (c) => {
    const { now } = nowNext(c);
    const pc = now ? Math.min(100, ((Date.now() - now.s) / (now.e - now.s)) * 100) : 0;
    return `<button class="chl-row${c.id === P.item.id ? ' cur' : ''}" data-zap="${c.id}"><span class="cnum">${esc(c.num || '')}</span><span class="logo-box">${logoHtml(c)}</span><span class="tx"><b>${esc(c.name)}</b><small>${esc(now?.t || catName(c.cat))}</small>${now ? `<span class="mini-bar"><i style="width:${pc}%"></i></span>` : ''}</span></button>`;
  };
  chl.innerHTML = `<div class="chl-head"><b>Channels</b><span class="muted">${list.length}</span><button class="pbtn text" id="pShowControls">Player controls</button></div>
    <div class="chl-list">${list.slice(from, from + 300).map(row).join('')}</div>`;
  chl.hidden = false;
  $('#pBanner').hidden = true;
  el.classList.add('idle'); clearTimeout(P.idleT);
  document.documentElement.classList.add('kbd-nav');
  const cur = $('.chl-row.cur', chl) || $('.chl-row', chl);
  cur?.focus({ preventScroll: true });
  cur?.scrollIntoView({ block: 'center' });
}
function closeChList() { if (chl.hidden) return; chl.hidden = true; chl.innerHTML = ''; if (chl.contains(document.activeElement)) document.activeElement.blur(); }
/** Back during playback: close the channel list, then leave the buttons, then close the player. */
export function playerBack() {
  if (!about.hidden) { closeAbout(); return; }
  if (!chl.hidden) { closeChList(); return; }
  if (!$('#pUpNext').hidden) { P.upNextOff = true; hideUpNext(); return; }
  if (document.activeElement?.closest?.('#player button, #player a')) { document.activeElement.blur(); el.classList.add('idle'); return; }
  closePlayer();
}
function showControls() {
  closeChList();
  ($('#pPlay') || $('#player button'))?.focus();
  document.documentElement.classList.add('kbd-nav');
  wake();
}

/** Updates the timeline and state pill (runs 4×/second while visible). */
function tick() {
  if (!P.item) return;
  const v = video;
  $('#pPlay').innerHTML = v.paused ? solid.play : solid.pause;
  $('#pVol').innerHTML = icon(v.muted ? 'mute' : 'vol');
  let a = '', b = '', fill = 0, buf = 0, state = '';
  if (live()) {
    const p = P.prog;
    if (p) { a = fmtTime(p.s); b = fmtTime(p.e); fill = Math.min(100, ((Date.now() - p.s) / (p.e - p.s)) * 100); }
    const behind = Math.max(0, (engine.liveEdge() || 0) - v.currentTime);
    const isBehind = v.paused || behind > 25;
    $('#pGoLive').hidden = !isBehind || engine.mode === 'mpegts';
    state = v.paused ? `Paused${behind > 5 ? ` · ${fmtClock(behind)} behind live` : ''}` : isBehind ? `${fmtClock(behind)} behind live` : 'Live';
  } else {
    const d = v.duration || 0;
    a = fmtClock(v.currentTime); b = d && isFinite(d) ? '−' + fmtClock(d - v.currentTime) : '';
    fill = d ? (v.currentTime / d) * 100 : 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime) buf = (v.buffered.end(i) / (d || 1)) * 100;
    state = v.paused ? 'Paused' : v.playbackRate !== 1 ? `${v.playbackRate}×` : '';
    $('#pGoLive').hidden = true;
  }
  if (P.sleepAt) state += `${state ? ' · ' : ''}Sleep in ${fmtClock((P.sleepAt - Date.now()) / 1000)}`;
  $('#pTimeA').textContent = a; $('#pTimeB').textContent = b;
  $('#pFill').style.width = fill + '%'; $('#pKnob').style.left = fill + '%'; $('#pBuf').style.width = buf + '%';
  $('#pState').textContent = state; $('#pState').hidden = !state;
  if (!$('#pStats').hidden) $('#pStats').innerHTML = Object.entries(engine.stats()).map(([k, val]) => `<div><span class="muted">${k}</span> ${esc(val)}</div>`).join('');
  if (P.kind === 'episode') {
    const n = nextEpisode();
    $('#pNextEp').hidden = !(n && v.duration && v.duration - v.currentTime < 60);
  }
}
setInterval(() => { if (P.item && !el.classList.contains('idle')) tick(); }, 250);
setInterval(() => { if (live()) { const before = P.prog; const { now } = nowNext(P.item); if (now !== before) paint(); } }, 20000);

/* ---------- Behaviour ---------- */
function wake() {
  el.classList.remove('dim');
  if (!chl.hidden) return;   // the channel list stays on its own
  $('#pBanner').hidden = true;
  el.classList.remove('idle');
  clearTimeout(P.idleT);
  // The buttons fade after a few seconds of watching, but stay up longer while someone is moving between them.
  const onButton = document.activeElement?.closest?.('#player .p-top, #player .p-bottom');
  P.idleT = setTimeout(() => {
    if (video.paused || $('.menu')) return;
    el.classList.add('idle');
    // Hidden buttons give up the remote, so Up/Down change channel again and OK brings the buttons back.
    if (document.activeElement?.closest?.('#player .p-top, #player .p-bottom')) document.activeElement.blur();
  }, onButton ? 8000 : 3500);
}
el.addEventListener('mousemove', wake);
el.addEventListener('touchstart', wake, { passive: true });

video.addEventListener('playing', () => {
  setMsg(''); tick();
  P.started = true;
  if (live() && P.copies?.[P.copy]) goodCopy.set(P.item.id, P.copies[P.copy].id);
});
// Paused for a while: dim the picture (TVs can burn in) and, after longer, let the screen sleep.
video.addEventListener('play', () => { el.classList.remove('dim'); clearTimeout(P.dimT); clearTimeout(P.awakeT); keepAwake(true); });
video.addEventListener('pause', () => {
  clearTimeout(P.dimT); clearTimeout(P.awakeT);
  P.dimT = setTimeout(() => { if (P.item && video.paused) el.classList.add('dim'); }, 3 * 60e3);
  P.awakeT = setTimeout(() => { if (P.item && video.paused) keepAwake(false); }, 20 * 60e3);
});
video.addEventListener('waiting', () => { if (!$('#pMsg').hidden) return; setMsg('<span class="spin"></span>'); });
video.addEventListener('canplay', () => { if ($('#pMsg .spin')) setMsg(''); });
video.addEventListener('pause', () => { saveProgress(); wake(); tick(); });
video.addEventListener('timeupdate', () => { if (Date.now() - P.saveT > 5000) { P.saveT = Date.now(); saveProgress(); } });
video.addEventListener('ended', () => {
  saveProgress();
  const n = nextEpisode();
  // The Up next card already counted down: go straight on.
  if (n && settings.autoplayNext && !$('#pUpNext').hidden) { openPlayer(n, P.ctx); return; }
  hideUpNext();
  if (n && settings.autoplayNext) {
    let left = 8;
    const countdown = () => setMsg(`<b>Up next: S${n.season} E${n.episode} ${esc(n.title || '')}</b><p class="muted" style="margin:0">Starting in ${left} seconds</p><div class="row"><button class="btn primary small" id="pPlayNext">Play now</button><button class="btn small" id="pCancelNext">Cancel</button></div>`);
    countdown();
    P.nextT = setInterval(() => { left--; if (left <= 0) { clearInterval(P.nextT); openPlayer(n, P.ctx); } else countdown(); }, 1000);
  }
});

/* ---------- Skip intro ----------
   Providers don't say where intros are, so Marquee learns it: when someone fast-forwards through the
   start of an episode (one jump or several quick ones, 20 seconds to 3 minutes, in the first 10 minutes),
   that span is remembered for the show, and later episodes offer "Skip intro" there. */
const INTROS = 'mq.intros';
const introFor = (showId) => (store.get(INTROS, {}) || {})[showId];
// Where playback was before a jump: the browser reports the new position before it says the jump is
// done, so the old one is noted when the jump starts.
let playedTo = null, seekFrom = null, run = null;
video.addEventListener('timeupdate', () => { if (!video.seeking) playedTo = video.currentTime; });
video.addEventListener('seeking', () => { if (seekFrom == null) seekFrom = playedTo; });
video.addEventListener('seeked', () => {
  const from = seekFrom, to = video.currentTime;
  seekFrom = null; playedTo = to;
  if (P.kind !== 'episode' || from == null) return;
  if (P.skipped || to <= from) { run = null; return; }
  if (run && Math.abs(from - run.to) < 4 && Date.now() - run.at < 6000) { run.to = to; run.at = Date.now(); }
  else run = { from, to, at: Date.now() };
  clearTimeout(run.t);
  const r = run;
  r.t = setTimeout(() => {
    const len = r.to - r.from;
    if (r.from > 600 || len < 20 || len > 180 || !P.item?.show) return;
    const all = store.get(INTROS, {}) || {};
    all[P.item.show] = { s: Math.round(r.from), e: Math.round(r.to) };
    store.set(INTROS, all);
  }, 6000);
});
function skipIntro() {
  const i = P.item?.show && introFor(P.item.show); if (!i) return;
  P.skipped = true;
  video.currentTime = i.e;
  $('#pSkip').hidden = true;
}

/* ---------- Up next: a card near the end of an episode, then straight on to the next one ---------- */
function hideUpNext() { const u = $('#pUpNext'); if (u) { u.hidden = true; u.innerHTML = ''; } }
function showUpNext(n, left) {
  const u = $('#pUpNext');
  const sh = C.byId.get(n.show);
  const pic = imgSrc(n.still || sh?.backdrop || sh?.logo || '');
  const auto = settings.autoplayNext;
  if (u.hidden) {
    u.innerHTML = `<span class="un-pic"${pic ? ` style="background-image:url('${esc(pic)}')"` : ''}></span>
      <div class="un-tx"><span class="eyebrow">Up next</span><b>S${n.season} E${n.episode}${n.title ? ` · ${esc(n.title)}` : ''}</b>
      <span class="muted un-when"></span>
      <div class="row"><button class="btn primary small" id="pUpPlay">${solid.play}Play now</button><button class="btn small" id="pUpHide">Watch credits</button></div></div>`;
    u.hidden = false;
    // On a TV the card takes focus so OK plays the next episode.
    if (window.MQ_TV && !document.activeElement?.closest?.('#player .p-controls, #player .p-top')) $('#pUpPlay', u)?.focus({ preventScroll: true });
  }
  $('.un-when', u).textContent = auto ? `Starts in ${Math.max(0, Math.ceil(left))} seconds` : 'Next episode';
}
// Checked as the video plays, whether or not the controls are showing.
video.addEventListener('timeupdate', () => {
  if (P.kind !== 'episode') return;
  const t = video.currentTime, d = video.duration;
  const i = P.item.show && introFor(P.item.show);
  $('#pSkip').hidden = !(i && !P.skipped && t >= i.s - 2 && t < i.e - 3);
  const n = d > 300 && !P.upNextOff ? nextEpisode() : null;
  if (n && d - t <= 20 && !video.paused) showUpNext(n, d - t);
  else if (!$('#pUpNext').hidden && d - t > 20) hideUpNext();
});

function nextEpisode() {
  const it = P.item; if (!it || it.type !== 'episode') return null;
  const eps = (P.ctx.episodes || []);
  const i = eps.findIndex((e) => e.id === it.id);
  return i >= 0 ? eps[i + 1] || null : null;
}

export function zap(dir) {
  if (!live() || !P.list.length) return;
  const i = P.list.findIndex((c) => c.id === P.item.id);
  openPlayer(P.list[(i + dir + P.list.length) % P.list.length], P.ctx);
}
function tuneNumber(d) {
  P.numBuf = (P.numBuf + d).slice(-4);
  $('#pNum').hidden = false; $('#pNum').textContent = P.numBuf;
  clearTimeout(P.numT);
  P.numT = setTimeout(() => {
    const n = +P.numBuf; P.numBuf = ''; $('#pNum').hidden = true;
    const ch = C.live.find((c) => +c.num === n && visible(c));
    if (ch) openPlayer(ch, { list: C.live.filter(visible) }); else toast(`No channel ${n}`);
  }, 1400);
}

function seekBy(s) { if (vod() || engine.mode === 'hls') video.currentTime = Math.max(0, video.currentTime + s); }
function togglePlay() { video.paused ? video.play().catch(() => {}) : video.pause(); }
function goLive() { const e = engine.liveEdge(); if (e) video.currentTime = e - 3; video.play().catch(() => {}); }
function toggleFull() {
  // iPhones only let the video itself go full screen, in the system player.
  if (!document.fullscreenEnabled && video.webkitEnterFullscreen) { video.webkitEnterFullscreen(); return; }
  (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())?.catch?.(() => {});
}
async function togglePip() {
  try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await video.requestPictureInPicture(); }
  catch { toast('Picture in picture is not available in this browser'); }
}
function cancelSleep() { clearTimeout(P.sleepT); P.sleepAt = 0; $('#pSleep').classList.remove('on'); }
function setSleep(min) {
  cancelSleep();
  if (!min) { toast('Sleep timer off'); return; }
  P.sleepAt = Date.now() + min * 60e3;
  P.sleepT = setTimeout(() => { video.pause(); closePlayer(); toast('Sleep timer: playback stopped'); }, min * 60e3);
  $('#pSleep').classList.add('on');
  toast(`Playback will stop in ${fmtDur(min * 60)}`);
}

el.addEventListener('click', (e) => {
  if (!chl.hidden && !e.target.closest('#pChList')) { closeChList(); wake(); return; }
  const b = e.target.closest('button'); wake();
  if (b?.id === 'pShowControls') return showControls();
  if (b?.id === 'pSkip') return skipIntro();
  if (b?.id === 'pUpPlay') { const n = nextEpisode(); if (n) openPlayer(n, P.ctx); return; }
  if (b?.id === 'pUpHide') { P.upNextOff = true; hideUpNext(); return; }
  if (b?.id === 'pChans') return openChList();
  if (!b) { if (e.target === video || e.target.classList.contains('p-scrim')) togglePlay(); return; }
  const id = b.id;
  if (b.dataset.zap) return openPlayer(C.byId.get(b.dataset.zap), P.ctx);
  if (id === 'pBack') return closePlayer();
  if (id === 'pPlay') return togglePlay();
  if (id === 'pRew') return seekBy(-10);
  if (id === 'pFwd') return seekBy(30);
  if (id === 'pGoLive') return goLive();
  if (id === 'pFull') return toggleFull();
  if (id === 'pPip') return togglePip();
  if (id === 'pVol') { video.muted = !video.muted; return tick(); }
  if (id === 'pRetry') return openPlayer(P.item, P.ctx);
  if (id === 'pZapNext') return zap(1);
  if (id === 'pLast') return openPlayer(C.byId.get(data.prevChannel), P.ctx);
  if (id === 'pNextEp' || id === 'pPlayNext') { clearInterval(P.nextT); const n = nextEpisode(); if (n) openPlayer(n, P.ctx); return; }
  if (id === 'pCancelNext') { clearInterval(P.nextT); return setMsg(''); }
  if (id === 'pInfo' || id === 'pAboutClose') return toggleAbout();
  if (id === 'pAboutStats') { $('#pStats').hidden = !$('#pStats').hidden; b.textContent = $('#pStats').hidden ? 'Stream details' : 'Hide stream details'; return tick(); }
  if (id === 'pMulti') { const it = P.item; closePlayer(); return P.hooks.multiview?.([it]); }
  if (id === 'pFav') {
    const it = P.item; toggleFav(P.kind === 'episode' ? it.show : P.kind === 'catchup' ? it.ch.id : it.id); return paint();
  }
  if (id === 'pAdd') { const it = P.item; return P.hooks.addToList?.(b, P.kind === 'episode' ? it.show : P.kind === 'catchup' ? it.ch.id : it.id); }
  if (id === 'pSpeed') return openMenu(b, [0.75, 1, 1.25, 1.5, 2].map((r) => ({ label: `${r}×`, checked: video.playbackRate === r, onSelect: () => { video.playbackRate = r; b.textContent = `${r}×`; tick(); } })));
  if (id === 'pAudio') return openMenu(b, [{ title: 'Audio' }, ...engine.audioTracks.map((t) => ({ label: t.label, checked: t.on, onSelect: () => engine.setAudio(t.i) }))]);
  if (id === 'pSubs') return openMenu(b, [{ title: 'Subtitles' }, { label: 'Off', checked: !engine.subTracks.some((t) => t.on), onSelect: () => engine.setSub(-1) }, ...engine.subTracks.map((t) => ({ label: t.label, checked: t.on, onSelect: () => engine.setSub(t.i) }))]);
  if (id === 'pSleep') {
    const endMin = live() && P.prog ? Math.ceil((P.prog.e - Date.now()) / 60e3) : vod() && video.duration ? Math.ceil((video.duration - video.currentTime) / 60) : 0;
    return openMenu(b, [{ title: 'Sleep timer' }, ...[15, 30, 60, 90].map((m) => ({ label: `${m} minutes`, onSelect: () => setSleep(m) })), ...(endMin > 0 ? [{ label: live() ? 'End of this programme' : 'End of this title', hint: fmtDur(endMin * 60), onSelect: () => setSleep(endMin) }] : []), { label: 'Off', checked: !P.sleepAt, onSelect: () => setSleep(0) }]);
  }
});
$('#pBar').addEventListener('click', (e) => {
  if (!vod() || !video.duration) return;
  const r = e.currentTarget.getBoundingClientRect();
  video.currentTime = ((e.clientX - r.left) / r.width) * video.duration;
});

/** Keyboard while the player is open. Returns true when handled. */
export function playerKey(e) {
  if (el.hidden) return false;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return false;
  const k = e.key;
  // What's on: Info or I closes it, Escape too; arrows and OK work its buttons.
  if (!about.hidden && (k === 'Info' || k === 'i' || k === 'Escape')) { closeAbout(); return true; }
  // The channel list: arrows move through it and OK tunes (spatial.js and the button do that).
  if (!chl.hidden) {
    if (k === 'Escape' || k === 'ContextMenu') { closeChList(); return true; }
    return false;
  }
  // A focused player button (reached from the channel list): arrows move between buttons, OK presses it.
  const onControl = document.activeElement?.closest?.('#player') && /BUTTON|A/.test(document.activeElement.tagName);
  // Changing channel shows the banner, not the whole control bar.
  const zapping = live() && !onControl && /^(ArrowUp|ArrowDown|PageUp|PageDown|ChannelUp|ChannelDown|MediaTrackNext|MediaTrackPrevious|[0-9])$/.test(k);
  if (!zapping) wake();
  if (onControl && (k.startsWith('Arrow') || k === 'Enter' || k === ' ')) return false;
  if (k === 'Enter' && !$('#pSkip').hidden) { skipIntro(); return true; }
  // OK brings up the player buttons (live TV too), with Play/Pause picked; the arrows then reach every button,
  // Favorite and Info included. The channel list is the remote's Menu or Guide key, or the Channels button.
  if (k === 'Enter') { showControls(); return true; }
  if (k === 'Info') { openAbout(); return true; }
  if (k === 'ContextMenu' || k === 'Guide') { if (live()) openChList(); else showControls(); return true; }
  if (k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause') { togglePlay(); return true; }
  if (k === 'MediaFastForward') { seekBy(30); return true; }
  if (k === 'MediaRewind') { seekBy(-30); return true; }
  if ((k === 'ChannelUp' || k === 'MediaTrackNext') && live()) { zap(-1); return true; }
  if ((k === 'ChannelDown' || k === 'MediaTrackPrevious') && live()) { zap(1); return true; }
  if (k === 'Escape') { if ($('.menu')) closeMenu(); else if (!document.fullscreenElement) { if (window.MQ_TV) playerBack(); else closePlayer(); } return true; }
  if (k === ' ' || k === 'k') { togglePlay(); return true; }
  if (k === 'ArrowRight') { seekBy(10); return true; }
  if (k === 'ArrowLeft') { seekBy(-10); return true; }
  if (k === 'ArrowUp' && live()) { zap(-1); return true; }
  if (k === 'ArrowDown' && live()) { zap(1); return true; }
  if (k === 'PageUp' && live()) { zap(-1); return true; }
  if (k === 'PageDown' && live()) { zap(1); return true; }
  if (/^[0-9]$/.test(k) && live()) { tuneNumber(k); return true; }
  if (k === 'f') { toggleFull(); return true; }
  if (k === 'm') { video.muted = !video.muted; tick(); return true; }
  if (k === 'p') { togglePip(); return true; }
  if (k === 'i') { toggleAbout(); return true; }
  if (k === 'l' && data.prevChannel) { openPlayer(C.byId.get(data.prevChannel), P.ctx); return true; }
  return false;
}

/* ---------- Multiview: up to four live channels at once ---------- */
const mv = { cells: [], layout: 4, active: 0 };
const mvEl = $('#multiview'), mvGrid = $('#mvGrid');

export function openMultiview(initial = []) {
  mvEl.hidden = false;
  document.body.style.overflow = 'hidden';
  mv.cells = Array.from({ length: 4 }, (_, i) => mv.cells[i] || { ch: null, engine: null, video: null });
  initial.filter(Boolean).forEach((ch, i) => { if (!mv.cells.some((c) => c.ch?.id === ch.id)) mv.cells[i].ch = ch; });
  renderMv();
}
export function closeMultiview() {
  for (const c of mv.cells) { c.engine?.destroy(); c.engine = null; c.video = null; }
  mvEl.hidden = true;
  document.body.style.overflow = '';
}
export const multiviewOpen = () => !mvEl.hidden;

function renderMv() {
  mvGrid.className = `mv-grid l${mv.layout}`;
  $$('[data-mv-layout]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.mvLayout === mv.layout)));
  for (const c of mv.cells) { c.engine?.destroy(); c.engine = null; }
  mvGrid.innerHTML = mv.cells.slice(0, mv.layout).map((c, i) => c.ch
    ? `<div class="mv-cell${i === mv.active ? ' active' : ''}" data-cell="${i}"><video playsinline muted></video><span class="mv-label">${esc(c.ch.name)}${nowNext(c.ch).now ? ` · <span class="muted">${esc(nowNext(c.ch).now.t)}</span>` : ''}</span><button class="pbtn round mv-x" data-mv-remove="${i}" aria-label="Remove ${esc(c.ch.name)}">${icon('x')}</button>${i === mv.active ? '<span class="mv-audio">AUDIO</span>' : ''}</div>`
    : `<div class="mv-cell" data-cell="${i}"><div class="mv-empty"><button class="btn" data-mv-add="${i}">${icon('plus')}Add channel</button></div></div>`).join('');
  mv.cells.slice(0, mv.layout).forEach((c, i) => {
    if (!c.ch) return;
    const v = $(`[data-cell="${i}"] video`, mvGrid);
    v.muted = i !== mv.active;
    c.video = v; c.engine = new Engine(v);
    c.engine.load(streamUrl(c.ch), { live: true });
  });
}
mvEl.addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('#mvClose')) return closeMultiview();
  const lay = t.closest('[data-mv-layout]'); if (lay) { mv.layout = +lay.dataset.mvLayout; if (mv.active >= mv.layout) mv.active = 0; return renderMv(); }
  const rm = t.closest('[data-mv-remove]'); if (rm) { const i = +rm.dataset.mvRemove; mv.cells[i].engine?.destroy(); mv.cells[i] = { ch: null }; return renderMv(); }
  const add = t.closest('[data-mv-add]'); if (add) { const i = +add.dataset.mvAdd; return P.hooks.pickChannel?.((ch) => { mv.cells[i].ch = ch; renderMv(); }); }
  const cell = t.closest('[data-cell]');
  if (cell && mv.cells[+cell.dataset.cell]?.video) {
    mv.active = +cell.dataset.cell;
    mv.cells.forEach((c, i) => { if (c.video) c.video.muted = i !== mv.active; });
    $$('.mv-cell', mvGrid).forEach((x) => { x.classList.toggle('active', +x.dataset.cell === mv.active); $('.mv-audio', x)?.remove(); });
    cell.insertAdjacentHTML('beforeend', '<span class="mv-audio">AUDIO</span>');
  }
});
mvEl.addEventListener('dblclick', (e) => {
  const cell = e.target.closest('[data-cell]');
  const ch = cell && mv.cells[+cell.dataset.cell]?.ch;
  if (ch) { closeMultiview(); openPlayer(ch, { list: C.live.filter((c) => c.cat === ch.cat && visible(c)) }); }
});
export function multiviewKey(e) {
  if (mvEl.hidden) return false;
  if (e.key === 'Escape' && !document.querySelector('#scrim')) { closeMultiview(); return true; }
  return false;
}
window.addEventListener('pagehide', saveProgress);
