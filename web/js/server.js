// Calls to Marquee's own PHP helpers (account.php, sports.php), with the provider link and proxy key attached.
import { settings } from './user.js';
import { net, b64url } from './net.js';
import { expandLinks } from './catalog.js';

/** https://host/api/list/USER/PASS for the signed-in provider, or '' for other kinds of sign-in. */
export function listBase() {
  const s = settings.source;
  if (!s || s.type !== 'm3u') return '';
  const link = s.urls?.[0] || s.url || '';
  if (!expandLinks(link)) return '';
  try {
    const u = new URL(link);
    const m = u.pathname.match(/^(.*\/api\/list\/[^/]+\/[^/]+)/);
    return m ? u.origin + m[1] : '';
  } catch { return ''; }
}

export async function srv(path, { method = 'GET', body, timeout = 30000 } = {}) {
  const headers = {};
  const lb = listBase();
  if (lb) headers['X-Src'] = b64url(lb);
  if (net.key) headers['X-Key'] = net.key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(new URL(path, location.href), { method, headers, cache: 'no-store', signal: ctl.signal, body: body !== undefined ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, j };
  } catch { return { ok: false, status: 0, j: null }; } finally { clearTimeout(t); }
}

/* ---------- Saved sign-in ---------- */
export const savedAccount = async () => {
  const r = await srv('account.php', { timeout: 8000 });
  return r.ok && r.j?.saved ? r.j : null;
};
export async function providerSignIn({ user, pass, host, remember }) {
  const r = await srv('account.php', { method: 'POST', body: { user, pass, host, remember }, timeout: 40000 });
  if (r.status === 404 || r.status === 0) return { link: `${host.replace(/\/+$/, '')}/api/list/${encodeURIComponent(user)}/${encodeURIComponent(pass)}/m3u8/livetv`, local: true };
  if (!r.ok) throw new Error(r.j?.error || `Sign-in failed (${r.status})`);
  return r.j;
}
/** Saves a full M3U link on the server (so every device opens signed in). Returns null when account.php isn't installed. */
export async function saveLink(link, remember = true) {
  const r = await srv('account.php', { method: 'POST', body: { link, remember }, timeout: 40000 });
  if (r.status === 404 || r.status === 0) return null;
  if (!r.ok) throw new Error(r.j?.error || `Could not save the link (${r.status})`);
  return r.j;
}
export const forgetAccount = () => srv('account.php', { method: 'POST', body: { forget: true } });
