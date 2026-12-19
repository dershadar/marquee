// Network layer: routes provider requests through proxy.php so browsers don't block them.
export const net = { proxy: { available: false, keyRequired: false }, mode: 'auto', key: '' };

export function configureNet({ proxyMode = 'auto', proxyKey = '' } = {}) {
  net.mode = proxyMode;
  // The hosted copy for Macs and iPhones gets its key from the page (site/watch/index.php), because the
  // iPhone's own video player fetches streams without the sign-in cookie.
  net.key = proxyKey || document.querySelector('meta[name=mq-key]')?.content || '';
}
export const useProxy = () => net.mode === 'always' || (net.mode === 'auto' && net.proxy.available);

export const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function proxify(url) {
  if (!url || !/^https?:/i.test(url) || !useProxy()) return url;
  const u = new URL('proxy.php', location.href);
  u.searchParams.set('u', b64url(url));
  if (net.key) u.searchParams.set('key', net.key);
  return u.href;
}

/** Images: only proxied when they would be blocked as http on an https page. */
export function imgSrc(url) {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('http:') && location.protocol === 'https:' && useProxy()) return proxify(url);
  return url;
}

export async function checkProxy() {
  try {
    const r = await fetch(new URL('proxy.php?health=1', location.href), { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    net.proxy = { available: !!j?.ok, keyRequired: !!j?.keyRequired };
  } catch { net.proxy = { available: false, keyRequired: false }; }
  return net.proxy;
}

async function decode(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0x1f && u8[1] === 0x8b && 'DecompressionStream' in window) {
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  }
  return new TextDecoder().decode(u8);
}

export class NetError extends Error {}

async function get(url, { signal } = {}) {
  let r;
  try { r = await fetch(proxify(url), { cache: 'no-store', signal }); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new NetError(useProxy()
      ? 'Could not reach the server through proxy.php. Check your internet connection and that proxy.php is uploaded.'
      : 'Your browser blocked this request. Upload proxy.php next to index.html so requests go through your server.');
  }
  if (r.status === 401 && useProxy()) throw new NetError('The proxy key is missing or wrong. Enter it in Settings → Connection.');
  if (!r.ok) throw new NetError(`The provider answered ${r.status}${r.statusText ? ' ' + r.statusText : ''}. ${r.status === 403 || r.status === 401 ? 'Check your username and password.' : ''}`.trim());
  return r;
}
export async function fetchText(url, opts) { return decode(await (await get(url, opts)).arrayBuffer()); }
export async function fetchJSON(url, opts) {
  const text = await fetchText(url, opts);
  try { return JSON.parse(text); }
  catch { throw new NetError('The provider sent something other than data. The server address may be wrong.'); }
}
