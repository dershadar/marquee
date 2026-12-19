// Menus and dialogs (no browser alert/confirm/prompt).
import { $, esc, icon } from './util.js';

let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }

/**
 * items: [{ label, checked, onSelect, title }] — a `title` item renders a heading.
 * form: optional { placeholder, button, onSubmit(value) } for an inline text entry.
 */
export function openMenu(anchor, items, form) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  m.setAttribute('role', 'menu');
  m.innerHTML = items.map((it, i) => it.title
    ? `<div class="menu-title">${esc(it.title)}</div>`
    : `<button type="button" role="menuitemcheckbox" aria-checked="${!!it.checked}" data-i="${i}"><span>${esc(it.label)}</span>${it.hint ? `<small class="muted">${esc(it.hint)}</small>` : ''}</button>`).join('')
    + (form ? `<form><input aria-label="${esc(form.placeholder)}" placeholder="${esc(form.placeholder)}" maxlength="50"><button class="btn primary small" type="submit">${esc(form.button)}</button></form>` : '');
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    e.stopPropagation();
    const it = items[+b.dataset.i];
    closeMenu(); it.onSelect?.();
  });
  if (form) $('form', m).addEventListener('submit', (e) => { e.preventDefault(); const v = $('input', m).value.trim(); if (v) { closeMenu(); form.onSubmit(v); } });
  (document.fullscreenElement || document.body).append(m);
  const r = anchor.getBoundingClientRect();
  const h = m.offsetHeight, w = m.offsetWidth;
  const top = r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6;
  m.style.top = top + 'px';
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  menuEl = m;
  (m.querySelector('button') || m).focus?.();
  return m;
}
document.addEventListener('click', (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);

export function modal(html, { wide = false, onClose } = {}) {
  closeModal();
  const s = document.createElement('div');
  s.className = 'scrim';
  s.id = 'scrim';
  s.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><button class="icon-btn close" type="button" data-close aria-label="Close">${icon('x')}</button>${html}</div>`;
  s.addEventListener('click', (e) => { if (e.target === s || e.target.closest('[data-close]')) closeModal(); });
  s._onClose = onClose;
  (document.fullscreenElement || document.body).append(s);
  ($('input, select, button.btn', s) || $('[data-close]', s)).focus();
  return s;
}
export function closeModal() { const s = $('#scrim'); if (s) { s.remove(); s._onClose?.(); } }
export const modalOpen = () => !!$('#scrim');

/** A small PIN pad dialog; resolves with the PIN or null. */
export function askPin(title, hint = '') {
  return new Promise((resolve) => {
    let done = false;
    const s = modal(`<h2>${esc(title)}</h2>${hint ? `<p>${esc(hint)}</p>` : ''}
      <form class="row" id="pinForm"><input class="input" id="pinInput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" aria-label="PIN" style="font-size:24px;letter-spacing:.3em;width:200px">
      <button class="btn primary" type="submit">OK</button></form><p class="muted" id="pinErr" hidden>That PIN didn't match. Try again.</p>`,
    { onClose: () => { if (!done) resolve(null); } });
    $('#pinForm', s).addEventListener('submit', (e) => { e.preventDefault(); done = true; const v = $('#pinInput', s).value.trim(); closeModal(); resolve(v || null); });
  });
}
