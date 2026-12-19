// The desktop app's tiny built-in web server (127.0.0.1 only): serves the app's own files and answers
// proxy.php — fetching playlists, streams and images from your provider with a video-player user agent,
// rewriting HLS playlists so every piece flows through here, and dropping fake "decoy" HD variants.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const USER_AGENT = 'VLC/3.0.20 LibVLC/3.0.20';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const proxied = (abs) => 'proxy.php?u=' + b64(abs);

function dropDecoys(text) {
  if (!text.includes('#EXT-X-STREAM-INF')) return text;
  const lines = text.split(/\r?\n/); const bad = []; let good = 0;
  lines.forEach((l, i) => {
    if (!l.startsWith('#EXT-X-STREAM-INF')) return;
    const bw = +((l.match(/[:,]BANDWIDTH=(\d+)/) || [])[1] || 0);
    const r = l.match(/RESOLUTION=(\d+)x(\d+)/); const px = r ? +r[1] * +r[2] : 0;
    if (bw > 0 && px > 0 && bw < px * 0.25) bad.push(i); else good++;
  });
  if (!bad.length || !good) return text;
  const drop = new Set();
  for (const i of bad) { drop.add(i); for (let j = i + 1; j < lines.length; j++) { const t = lines[j].trim(); if (t && t[0] !== '#') { drop.add(j); break; } } }
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}
function rewriteHls(text, base) {
  return dropDecoys(text).split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t[0] === '#') return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${proxied(new URL(u, base).href)}"`);
    return proxied(new URL(t, base).href);
  }).join('\n');
}

async function relay(req, res, target) {
  if (!/^https?:\/\//i.test(target)) { res.writeHead(400).end('Missing or invalid target URL.'); return; }
  const headers = { 'User-Agent': USER_AGENT, Accept: '*/*' };
  if (req.headers.range) headers.Range = req.headers.range;
  const ctl = new AbortController();
  res.on('close', () => ctl.abort());
  let r = null, lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      r = await fetch(target, { headers, redirect: 'follow', signal: ctl.signal });
      if (r.status < 500) break;
    } catch (e) { lastErr = e; r = null; if (ctl.signal.aborted) return; }
    await new Promise((s) => setTimeout(s, 250 * attempt));
  }
  if (!r) { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }).end('Could not reach ' + new URL(target).host + ': ' + (lastErr?.message || 'error')); return; }
  const type = r.headers.get('content-type') || '';
  const isPlaylist = /mpegurl/i.test(type) || /\.m3u8?$/i.test(new URL(r.url).pathname);
  if (isPlaylist && r.status < 400) {
    const text = await r.text();
    const body = text.includes('#EXT-X-') ? rewriteHls(text, r.url) : text;
    res.writeHead(r.status, { 'Content-Type': type || 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(body);
    return;
  }
  const out = { 'Content-Type': type || 'application/octet-stream', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
  for (const h of ['content-range', 'accept-ranges', 'last-modified', 'etag']) if (r.headers.get(h)) out[h] = r.headers.get(h);
  // fetch() decodes compressed bodies, so only pass the length on when there was no encoding.
  if (r.headers.get('content-length') && !r.headers.get('content-encoding')) out['Content-Length'] = r.headers.get('content-length');
  res.writeHead(r.status, out);
  if (!r.body) { res.end(); return; }
  Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
}

function serveFile(root, urlPath, res) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/** Starts the server on a fixed local port (the app's saved data is tied to it). */
function start(root, ports = [47821, 47822, 47823, 47824]) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/proxy.php') {
      if (u.searchParams.has('health')) { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, keyRequired: false, engine: 'desktop' })); return; }
      const raw = u.searchParams.get('u');
      const target = raw ? unb64(raw) : (u.searchParams.get('url') || '');
      relay(req, res, target).catch((e) => { if (!res.headersSent) res.writeHead(502).end(String(e.message || e)); else res.destroy(); });
      return;
    }
    serveFile(root, u.pathname, res);
  });
  return new Promise((resolve, reject) => {
    const tryNext = (i) => {
      if (i >= ports.length) { reject(new Error('No free local port')); return; }
      server.once('error', (e) => (e.code === 'EADDRINUSE' ? tryNext(i + 1) : reject(e)));
      server.listen(ports[i], '127.0.0.1', () => resolve({ server, port: ports[i] }));
    };
    tryNext(0);
  });
}
module.exports = { start, rewriteHls, dropDecoys };
