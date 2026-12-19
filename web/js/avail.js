// Which on-demand movies the provider can actually play. Titles it doesn't have return a short
// placeholder video instead of a stream, so Marquee checks first (sports.php?avail) and labels them.
import { esc, toast } from './util.js';
import { srv, listBase } from './server.js';

const AV = new Map();            // item id -> true | false
const keyOf = (it) => (it.imdb ? it.imdb : it.tmdbId ? `m${it.tmdbId}` : '');
export const availKnown = (id) => AV.get(id);

/** Checks up to 40 items at once; returns nothing, results land in AV. */
async function check(items) {
  const todo = items.filter((it) => it && it.type === 'movie' && it.onDemand && !AV.has(it.id) && keyOf(it));
  if (!todo.length || !listBase()) return;
  for (let i = 0; i < todo.length; i += 40) {
    const part = todo.slice(i, i + 40);
    const r = await srv(`sports.php?avail=${part.map(keyOf).join(',')}`, { timeout: 30000 });
    if (!r.ok) return;
    for (const it of part) {
      const k = keyOf(it), v = r.j?.avail?.[k];
      if (r.j?.imdb?.[k] && !it.imdb) it.imdb = r.j.imdb[k];
      if (v === true || v === false) AV.set(it.id, v);
    }
  }
}

/** true / false, or null when it couldn't be checked (then we just try to play it). */
export async function isAvailable(it) {
  if (!it?.onDemand || it.type !== 'movie') return true;
  if (!AV.has(it.id)) await check([it]);
  return AV.has(it.id) ? AV.get(it.id) : null;
}

export function notAvailable(it) {
  toast(`${it.title} isn't available from your provider yet. Add it to My List and check back later.`);
}

/* ---------- Labels on tiles as they scroll into view ---------- */
let io, waiting = new Map(), timer = 0;
function paint(el, ok) {
  if (ok !== false || el.classList.contains('na')) return;
  el.classList.add('na');
  el.querySelector('.art')?.parentElement?.insertAdjacentHTML('beforeend', '<span class="tag-na">Not available yet</span>');
}
function flush(C) {
  timer = 0;
  const batch = [...waiting.entries()]; waiting = new Map();
  check(batch.map(([id]) => C.byId.get(id))).then(() => {
    for (const [id, els] of batch) for (const el of els) if (el.isConnected) paint(el, AV.get(id));
  });
}
export function markAvail(root, C) {
  if (!listBase()) return;
  io ??= new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const id = e.target.dataset.open;
      if (AV.has(id)) { paint(e.target, AV.get(id)); continue; }
      if (!waiting.has(id)) waiting.set(id, []);
      waiting.get(id).push(e.target);
    }
    if (waiting.size && !timer) timer = setTimeout(() => flush(C), 250);
  }, { rootMargin: '300px' });
  for (const el of root.querySelectorAll('.tile[data-open^="mt"]:not([data-av])')) { el.dataset.av = '1'; io.observe(el); }
}

/** Detail page: swaps Play for a clear "not available" note. */
export async function detailAvail(root, it) {
  const ok = await isAvailable(it);
  if (ok !== false) return;
  for (const b of root.querySelectorAll(`[data-play="${CSS.escape(it.id)}"]`)) {
    b.outerHTML = `<span class="btn na-btn" aria-disabled="true" title="${esc(it.title)} isn't in your provider's library yet">Not available yet</span>`;
  }
  root.querySelector('.d-actions, .detail-actions')?.insertAdjacentHTML('afterend', '<p class="muted" style="margin:6px 0 0;font-size:14px">Your provider doesn\'t have this title yet. New releases usually arrive a few weeks after they leave theaters. Add it to My List to find it later.</p>');
}
