// Remote-control (D-pad) navigation for TV boxes, and arrow-key navigation anywhere: arrows move focus to the
// nearest item in that direction, OK/Enter selects. Works inside dialogs, menus and the player's buttons too.
const SEL = 'a[href], button:not([disabled]), input:not([type=hidden]):not([hidden]), select, textarea, [tabindex]:not([tabindex="-1"]), [data-play], [data-open]';
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const TV = () => !!window.MQ_TV;

function scope() {
  return document.querySelector('.menu') || document.querySelector('#pChList:not([hidden])') || document.querySelector('#scrim:not([hidden])')
    || (document.querySelector('#multiview:not([hidden])')) || (document.querySelector('#player:not([hidden])')) || document.body;
}
function visible(el) {
  if (el.closest('[hidden], [aria-hidden="true"]') && !el.closest('#player')) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && +st.opacity !== 0;
}
/**
 * Focusable items with their boxes. Libraries can put thousands of tiles on a page, and measuring all of
 * them on every key press is what made the remote lag on TV boxes, so by default only items within a
 * screen of the visible area are considered.
 */
function candidates(root, near = true) {
  const W = innerWidth, H = innerHeight, out = [];
  for (const el of root.querySelectorAll(SEL)) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (el.hasAttribute('data-noremote')) continue;   // mouse and touch only (the player's channel cards)
    if (near && (r.bottom < -H || r.top > 2 * H || r.right < -W || r.left > 2 * W)) continue;
    if (visible(el)) out.push({ el, r });
  }
  return out;
}
function centre(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

/** Picks the closest item in a direction: mostly-aligned, nearest wins. */
function pick(from, dir, list) {
  const a = from.getBoundingClientRect(), ca = centre(a);
  let best = null, bestScore = Infinity;
  for (const { el, r: b } of list) {
    if (el === from || el.contains(from) || from.contains(el)) continue;
    const cb = centre(b);
    const dx = cb.x - ca.x, dy = cb.y - ca.y;
    // Must lie in the direction pressed (edges, not just centres, so rows of different heights work).
    if (dir[0] > 0 && b.left < a.right - 4) continue;
    if (dir[0] < 0 && b.right > a.left + 4) continue;
    if (dir[1] > 0 && b.top < a.bottom - 4) continue;
    if (dir[1] < 0 && b.bottom > a.top + 4) continue;
    const main = dir[0] ? Math.abs(dx) : Math.abs(dy);
    // Overlap on the cross axis counts as aligned.
    const overlap = dir[0] ? Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const cross = overlap > 0 ? 0 : (dir[0] ? Math.abs(dy) : Math.abs(dx));
    const score = main + cross * 3;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}
/** The item closest to where focus last was (after a redraw replaced the focused element). */
function nearest(list) {
  if (!lastRect) return null;
  const c = centre(lastRect);
  let best = null, bestD = Infinity;
  for (const { el, r } of list) {
    const p = centre(r), d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}
const TEXT = 'input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea';
/**
 * Devices with an on-screen keyboard (TVs, phones, tablets). On them a text box gets the keyboard only when the
 * person taps it or presses OK on it: focus that the app puts there (opening Search, a dialog, a redraw) or that
 * the arrows move there leaves it "resting", highlighted with no keyboard.
 */
const SOFT_KB = () => TV() || matchMedia('(pointer: coarse)').matches;
/** No keyboard on this box (its own inputmode, such as numeric for a PIN, is kept for later). */
function rest(el) {
  if (el.inputMode !== 'none') el.dataset.im = el.inputMode || '';
  el.inputMode = 'none';
}
let waking = null;   // the box the person just asked to type in
/** Lets the box take the keyboard and puts focus in it: a tap, OK on a resting box, or typing carrying on after a redraw. */
export function typeIn(el) {
  if (!el) return;
  waking = el;
  el.inputMode = el.dataset.im || '';
  if (document.activeElement === el && TV()) el.blur();
  el.focus({ preventScroll: true });
  setTimeout(() => { if (waking === el) waking = null; }, 0);
}
addEventListener('pointerdown', (e) => {
  const t = e.target.closest?.(TEXT);
  if (t && SOFT_KB()) { waking = t; t.inputMode = t.dataset.im || ''; setTimeout(() => { if (waking === t) waking = null; }, 600); }
}, true);
addEventListener('focusin', (e) => {
  const el = e.target;
  if (!SOFT_KB() || !el.matches?.(TEXT) || el === waking || el.inputMode === 'none') return;
  rest(el);
  window.MQAndroid?.hideKeyboard?.();
}, true);
/**
 * Puts focus on an element the way the remote would. A text box on a TV is focused "resting": highlighted, with
 * no keyboard, so the arrows still move on and OK opens the keyboard. Focusing it directly would leave it in
 * typing mode, where OK submits the form and some TV boxes pop up a keyboard that takes over the arrows.
 */
export function focusLikeRemote(el) {
  if (!el) return;
  if (TV()) document.documentElement.classList.add('kbd-nav');
  if (SOFT_KB() && el.matches(TEXT)) { el.blur(); rest(el); window.MQAndroid?.hideKeyboard?.(); }
  el.focus({ preventScroll: true });
}
/**
 * In a form of text boxes, the keyboard's Enter (Next/Done on a TV) moves on to the next box instead of sending
 * the form early; on the last one it moves to the form's main button. `fields` are the boxes in order.
 */
export function enterMovesOn(form, fields) {
  form.addEventListener('keydown', (e) => {
    const at = fields.indexOf(e.target);
    if (e.key !== 'Enter' || at < 0 || (TV() && e.target.inputMode === 'none')) return;
    e.preventDefault(); e.stopPropagation();
    focusLikeRemote(fields[at + 1] || form.querySelector('.btn.primary'));
  });
}
function go(el, dir) {
  // On a TV, passing over a text box must not pop up the on-screen keyboard; OK opens it (see spatialKey).
  if (TV() && el.matches(TEXT)) rest(el);
  el.focus({ preventScroll: true });
  // The side menu stays where it is: scrolling to its items would move the whole menu.
  if (el.closest('#rail')) return;
  // On a TV, glide there (the browser's smooth scrolling queues up and lags on TV boxes) and keep the
  // row in the middle of the screen so the rows above and below stay in view.
  if (TV()) reveal(el, !!dir?.[1]);
  else el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  // Rows load more titles as they scroll; make sure the row knows it moved.
  el.closest('[data-strip]')?.dispatchEvent(new Event('scroll'));
}

/* ---------- Gliding into view (TV) ----------
   Each scrolling box (the page, a row, the guide) eases toward where it needs to be over a fifth of a
   second. A new press while it is still moving just sets a new destination, so holding a direction
   moves steadily instead of stuttering or lagging behind. */
const glides = new Map();   // box -> { scrollLeft?: {from, to, t0}, scrollTop?: {...} }
let raf = 0;
const dest = (box, prop) => glides.get(box)?.[prop]?.to ?? box[prop];
function glide(box, prop, to) {
  const max = prop === 'scrollTop' ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth;
  to = Math.round(Math.max(0, Math.min(max, to)));
  if (to === Math.round(dest(box, prop))) return;
  const g = glides.get(box) || {};
  g[prop] = { from: box[prop], to, t0: performance.now() };
  glides.set(box, g);
  raf ||= requestAnimationFrame(frame);
}
function frame(now) {
  raf = 0;
  for (const [box, g] of glides) {
    for (const prop of Object.keys(g)) {
      const { from, to, t0 } = g[prop];
      const p = Math.min(1, (now - t0) / 200);
      box[prop] = from + (to - from) * (1 - (1 - p) ** 3);
      if (p >= 1) delete g[prop];
    }
    if (!Object.keys(g).length) glides.delete(box);
  }
  if (glides.size) raf = requestAnimationFrame(frame);
}
/**
 * What the page lines up at the top when focus moves up or down to el: the row or panel around it with its heading
 * ("Action", "Categories"), when that fits on the screen; else el itself.
 */
function rowBlock(el, box) {
  const fit = box.clientHeight * 0.8;
  for (const sel of ['tr', '.game', '.net', '.shelf', '.panel', '.filters', '.market-pick', '.city-teams', '.page-head']) {
    const b = el.closest(sel);
    if (b && box.contains(b) && b.getBoundingClientRect().height <= fit) return b;
  }
  return el;
}
/** Height of a header that stays stuck at the top over el (the category table's column names). */
const stuckOver = (el) => el.closest('table')?.querySelector('thead')?.getBoundingClientRect().height || 0;
/**
 * Brings el into view in every box that scrolls around it: rows sideways; on the page, going up or down lines the
 * row up at the top, its heading included, so nothing is left cut in half at the top of the screen. Near the start
 * of the page it scrolls right back to the top, so the page's title and menus show again.
 */
function reveal(el, centre) {
  const r = el.getBoundingClientRect();
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const st = getComputedStyle(box);
    const sx = /auto|scroll/.test(st.overflowX) && box.scrollWidth > box.clientWidth + 1;
    const sy = /auto|scroll/.test(st.overflowY) && box.scrollHeight > box.clientHeight + 1;
    if (!sx && !sy) continue;
    const b = box.getBoundingClientRect();
    if (sx) {
      const x = r.left - b.left + box.scrollLeft, t = dest(box, 'scrollLeft'), pad = 40;
      if (x - pad < t) glide(box, 'scrollLeft', x - pad);
      else if (x + r.width + pad > t + box.clientWidth) glide(box, 'scrollLeft', x + r.width + pad - box.clientWidth);
    }
    if (sy && centre && box.id === 'main') {
      const blk = rowBlock(el, box), br = blk.getBoundingClientRect();
      let y = br.top - b.top + box.scrollTop;
      const end = y + br.height;
      // While the row still fits with the top of its section showing (the guide's times, a panel's title, the
      // Local band's city), line up the section instead, so its heading stays on screen.
      const sec = blk.parentElement?.closest('.g-wrap, .city-band, .panel, .shelf');
      if (sec && box.contains(sec)) { const sy0 = sec.getBoundingClientRect().top - b.top + box.scrollTop; if (end - sy0 <= box.clientHeight - 28) y = Math.min(y, sy0); }
      glide(box, 'scrollTop', end <= box.clientHeight - 16 ? 0 : y - (stuckOver(el) || 14));
    } else if (sy) {
      const y = r.top - b.top + box.scrollTop, t = dest(box, 'scrollTop'), pad = 24;
      if (centre) glide(box, 'scrollTop', y + r.height / 2 - box.clientHeight / 2);
      else if (y - pad < t) glide(box, 'scrollTop', y - pad);
      else if (y + r.height + pad > t + box.clientHeight) glide(box, 'scrollTop', y + r.height + pad - box.clientHeight);
    }
  }
}

let lastRect = null;
const byPage = new Map();   // page (hash) -> what had focus there last, to come back to it with Back
let lastInView = null;      // the page item focus was on before going into the side menu
addEventListener('focusin', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  lastRect = t.getBoundingClientRect();
  if (t.closest('#view')) { byPage.set(location.hash, keyOf(t)); lastInView = t; }
}, true);

export function spatialKey(e) {
  const dir = DIRS[e.key];
  const active = document.activeElement;
  const resting = TV() && active?.matches?.(TEXT) && active.inputMode === 'none';
  const typing = active && /INPUT|TEXTAREA/.test(active.tagName) && !resting;
  if (e.key === 'Enter' && resting) {
    // In the Android app OK reaches the page as Enter (MainActivity), so this counts as the viewer's own action
    // and the on-screen keyboard opens.
    typeIn(active); active.click();
    return true;
  }
  // OK on a TV arrives as Enter (MainActivity), and Enter on a checkbox would send its form instead of ticking it,
  // so tick it; on a drop-down, open it.
  if (e.key === 'Enter' && active?.matches?.('input[type=checkbox], input[type=radio]')) { active.click(); return true; }
  if (e.key === 'Enter' && active?.tagName === 'SELECT') { try { active.showPicker(); } catch { active.click(); } return true; }
  if (dir) {
    if (typing && dir[0] !== 0) return false;   // let the caret move
    // A held button repeats faster than a slow TV box can draw; drop repeats that have been waiting, so
    // focus stops where it is when the button is let go instead of running on.
    if (e.repeat && performance.now() - e.timeStamp > 120) return true;
    const root = scope();
    let list = candidates(root);
    if (!list.length) list = candidates(root, false);
    if (!list.length) return false;
    document.documentElement.classList.add('kbd-nav');
    const from = active && active !== document.body && active !== document.getElementById('main') && root.contains(active) ? active : null;
    if (!from) { go(nearest(list) || list.find(({ el }) => el.closest('#view, #scrim, .menu, #player, #multiview'))?.el || list[0].el); return true; }
    // Sideways inside a row stays in the row (and stops at its end) instead of jumping to the row below.
    const strip = dir[0] && from.closest('.strip, .people, .tabs, .chips, .seg');
    if (strip) {
      const inRow = pick(from, dir, list.filter(({ el }) => strip.contains(el)));
      if (inRow) { go(inRow, dir); return true; }
      if (dir[0] > 0) return true;
    }
    // The side menu and the page are separate: up and down stay on the side you are on (so moving down a
    // page never drops into the menu), Left goes to the menu's current page and Right comes back to the
    // item you left on the page.
    const inRail = !!from.closest('#rail');
    const side = (all) => all.filter(({ el }) => !!el.closest('#rail') === inRail);
    if (dir[1]) list = side(list);
    if (dir[0] < 0 && !inRail) {
      const next = pick(from, dir, list) || pick(from, dir, candidates(root, false));
      if (next?.closest('#rail')) { go(document.querySelector('#railItems [aria-current="page"]') || next, dir); return true; }
      if (next) { go(next, dir); return true; }
      return true;
    }
    if (dir[0] > 0 && inRail) {
      const back = lastInView?.isConnected ? lastInView : byPage.has(location.hash) && find('#view', byPage.get(location.hash));
      const r = back && back.getBoundingClientRect();
      if (r && r.width && r.bottom > 0 && r.top < innerHeight) { go(back, dir); return true; }
    }
    let next = pick(from, dir, list) || pick(from, dir, dir[1] ? side(candidates(root, false)) : candidates(root, false));
    // Coming into the season tabs from above or below lands on the season being shown.
    const tabs = next?.closest('.tabs');
    if (tabs && !tabs.contains(from)) next = tabs.querySelector('[aria-selected="true"]') || next;
    if (next) { go(next, dir); return true; }
    const main = document.getElementById('main');
    if (dir[1] < 0 && root === document.body && main) { if (TV()) glide(main, 'scrollTop', 0); else main.scrollTo({ top: 0, behavior: 'smooth' }); }
    return true;
  }
  if ((e.key === 'Enter' || e.key === ' ') && active && !typing && active !== document.body
      && !/^(BUTTON|A|SUMMARY)$/.test(active.tagName) && (active.dataset.play || active.dataset.open || active.getAttribute('role') === 'button')) {
    active.click(); return true;
  }
  // OK with nothing focused (after a page change) picks up where focus would land.
  if (e.key === 'Enter' && TV() && (!active || active === document.body || active.id === 'main')) {
    const list = candidates(scope());
    if (list.length) { go(nearest(list) || list[0].el); return true; }
  }
  return false;
}

/* ---------- Keeping focus through redraws ---------- */
// Pages are redrawn by replacing their HTML (the home hero rotates, scores and guide data arrive), which
// throws away the focused element. On a remote that means losing your place, so redraws note what had
// focus and put it back on the same item.
function keyOf(el) {
  // The first class tells a tile from a button that plays the same thing (the featured Watch button).
  const parts = [el.tagName + '.' + (el.classList[0] || ''), el.id, el.getAttribute('href'), el.getAttribute('aria-label')];
  for (const a of el.attributes) if (a.name.startsWith('data-')) parts.push(a.name + '=' + a.value);
  if (parts.length === 4) parts.push(el.textContent.trim().slice(0, 40));
  return parts.join('|');
}
export function saveFocus() {
  const a = document.activeElement;
  if (!a || a === document.body || a.id === 'main' || a.closest('#player, #multiview, #scrim, .menu')) return null;
  return { key: keyOf(a), rail: !!a.closest('#rail'), strips: [...document.querySelectorAll('#view .strip')].map((s) => s.scrollLeft) };
}
const find = (root, key) => [...document.querySelectorAll(root + ' :is(' + SEL + ')')].find((x) => keyOf(x) === key);
let pending = null;
/**
 * After a redraw: the same item if it is still there; on a page visited before, the item that had focus
 * there; else (on a TV) the page's main action. Some pages finish drawing a moment later (details are
 * looked up), so the same is tried again as they arrive (settleFocus).
 */
export function restoreFocus(saved, opts = {}) {
  pending = { saved, opts, until: Date.now() + 4000 };
  place(saved, opts);
}
export function settleFocus() {
  if (!pending || Date.now() >= pending.until) return;
  // A page that only had a stand-in to focus (its Play button wasn't drawn yet) moves to Play once it is.
  const soft = pending.soft;
  if (soft && document.activeElement === soft) {
    const primary = candidates(document.getElementById('view')).find(({ el }) => el.matches('.btn.primary'))?.el;
    if (primary) { pending.soft = null; primary.focus({ preventScroll: true }); }
    return;
  }
  place(pending.saved, pending.opts);
}
function place(saved, { samePage = true } = {}) {
  const a = document.activeElement;
  if (a && a !== document.body && a.id !== 'main') return;
  if (saved && samePage) document.querySelectorAll('#view .strip').forEach((s, i) => { if (saved.strips[i]) s.scrollLeft = saved.strips[i]; });
  let el = null, back = false;
  if (saved && (samePage || saved.rail)) el = find(saved.rail ? '#rail' : '#view', saved.key);
  if (!el && !samePage && byPage.has(location.hash)) { el = find('#view', byPage.get(location.hash)); back = !!el; }
  if (!el && TV() && (saved || !samePage)) {
    const list = candidates(document.getElementById('view'));
    const pickable = list.filter(({ el: x }) => !x.matches('input, select, textarea'));
    const primary = pickable.find(({ el: x }) => x.matches('.btn.primary'))?.el;
    el = (samePage && nearest(pickable)) || primary || pickable[0]?.el;
    if (!samePage && !primary && pending) pending.soft = el;
  }
  if (!el) return;
  el.focus({ preventScroll: true });
  if (el.closest('#rail')) return;
  if (back) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  else if (samePage) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

// Leaving a text box on a TV puts it back to not opening the keyboard by itself. Only when focus really moved on:
// the on-screen keyboard opening takes focus from the page for a moment, and the box must stay in typing mode then.
addEventListener('focusout', (e) => {
  const el = e.target;
  if (SOFT_KB() && el.matches?.(TEXT)) setTimeout(() => { if (document.activeElement !== el) rest(el); }, 0);
}, true);

// Mouse use hides the focus ring again (a TV keeps it: there is nothing else to show where you are).
addEventListener('pointerdown', () => { if (!TV()) document.documentElement.classList.remove('kbd-nav'); }, true);
