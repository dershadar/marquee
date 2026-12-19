// Redraws a page in place. Pages are written as HTML strings; replacing the whole page every time
// something changes (a score, the guide arriving, the featured title) threw away focus, row scroll
// positions and loaded pictures, which showed as flicker and a lost place on the remote. draw() instead
// updates only what differs when the same page is drawn again.

/** Puts html into v: in place if v already shows this page, fresh otherwise. */
export function draw(v, html) {
  const page = location.hash;
  if (v.dataset.page === page && v.firstChild) morph(v, html);
  else { v.innerHTML = html; v.dataset.page = page; }
}

export function morph(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  children(el, t.content, false);
}

// Items are matched by tag, id and what they open or play, so a row that gained or lost a title shifts
// instead of every tile after it being rewritten.
const KEYS = ['id', 'data-play', 'data-open', 'data-resume', 'data-strip', 'data-ch', 'data-cell', 'href'];
function same(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a.nodeType !== 1) return true;
  for (const k of KEYS) if (a.getAttribute(k) !== b.getAttribute(k)) return false;
  return true;
}
// Scripts add pictures and notes to tiles after they are drawn (posters looked up by IMDb id, "not
// available yet"); those parts are left alone.
const decorated = (a) => a.nodeType === 1 && (a.hasAttribute('data-watched') || a.hasAttribute('data-av'));

function children(a, b, keep) {
  let ac = a.firstChild, bc = b.firstChild;
  while (bc) {
    const next = bc.nextSibling;
    let m = ac;
    for (let i = 0; m && i < 12 && !same(m, bc); i++) m = m.nextSibling;
    if (m && same(m, bc)) {
      while (ac !== m) { const n = ac.nextSibling; if (!keep) ac.remove(); ac = n; }
      patch(ac, bc, keep);
      ac = ac.nextSibling;
    } else a.insertBefore(bc, ac);
    bc = next;
  }
  if (keep) return;
  while (ac) { const n = ac.nextSibling; ac.remove(); ac = n; }
}

function patch(a, b, keep) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  const deco = keep || decorated(a);
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name) && !deco) a.removeAttribute(at.name);
  for (const at of b.attributes) {
    if (a.getAttribute(at.name) === at.value) continue;
    if (deco && at.name === 'class' && at.value.split(' ').every((c) => !c || a.classList.contains(c))) continue;
    a.setAttribute(at.name, at.value);
  }
  const typing = a === document.activeElement;
  if (a.tagName === 'INPUT') {
    if (!typing && a.value !== b.value) a.value = b.value;
    if (a.checked !== b.checked) a.checked = b.checked;
    return;
  }
  if (a.tagName === 'TEXTAREA') { if (!typing && a.value !== b.value) a.value = b.value; return; }
  children(a, b, deco);
  if (a.tagName === 'SELECT' && !typing && a.value !== b.value) a.value = b.value;
}
