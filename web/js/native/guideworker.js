// Builds the TV guide inside the apps: decompresses and reads the free XMLTV files as they download
// (hundreds of MB of XML), and keeps only the listings for channels in your playlist.
import { buildMap } from '../guidematch.js';

let live = [], from = 0, to = 0;
const allChannels = [];            // [[guideId, name]] across sources
const listings = {};               // guideId -> rows [s, e, t, st, d, c, i, ep, f]
let src = null;                    // current source state

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] || m);
const attr = (head, name) => { const m = head.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? unesc(m[1]) : ''; };
const inner = (xml, tag) => { const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`)); return m ? unesc(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim() : ''; };
function xt(v) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*([+-])?(\d\d)?(\d\d)?/.exec(v || '');
  if (!m) return 0;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000;
  if (m[7]) t -= (m[7] === '-' ? -1 : 1) * ((+m[8]) * 3600 + (+m[9] || 0) * 60);
  return t;
}

function channelEl(xml) {
  const head = xml.slice(0, xml.indexOf('>') + 1);
  const id = attr(head, 'id'); if (!id) return;
  src.channels.push([id, inner(xml, 'display-name') || id]);
}
function decideWanted() {
  // Channels come before programmes in each file: work out which of this file's channels you have.
  const map = buildMap(src.channels, live);
  src.wanted = new Set(map.values());
  for (const c of src.channels) allChannels.push(c);
}
function programmeEl(xml) {
  if (!src.wanted) decideWanted();
  const head = xml.slice(0, xml.indexOf('>') + 1);
  const ch = attr(head, 'channel');
  if (!src.wanted.has(ch)) return;
  const s = xt(attr(head, 'start')), e = xt(attr(head, 'stop'));
  if (!s || e < from || s > to) return;
  let f = 0;
  if (/<new\s*\/?>/.test(xml)) f |= 1;
  if (/<live\s*\/?>/.test(xml)) f |= 2;
  if (/<premiere[\s>/]/.test(xml)) f |= 4;
  const cats = []; const re = /<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/g; let m;
  while ((m = re.exec(xml)) && cats.length < 4) cats.push(unesc(m[1]).trim());
  const icon = (xml.match(/<icon\s[^>]*src="([^"]*)"/) || [])[1] || '';
  const ep = (xml.match(/<episode-num[^>]*system="onscreen"[^>]*>([\s\S]*?)<\/episode-num>/) || [])[1] || '';
  (listings[ch] ||= []).push([s, e, inner(xml, 'title'), inner(xml, 'sub-title'), inner(xml, 'desc').slice(0, 300), cats.join('|'), unesc(icon), unesc(ep).trim(), f]);
  src.programmes++;
}

let buf = '';
function parse(final) {
  let pos = 0;
  for (;;) {
    const a = buf.indexOf('<programme', pos), b = buf.indexOf('<channel', pos);
    if (a < 0 && b < 0) { pos = Math.max(pos, buf.length - 16); break; }
    const isCh = b >= 0 && (a < 0 || b < a);
    const start = isCh ? b : a, close = isCh ? '</channel>' : '</programme>';
    const end = buf.indexOf(close, start);
    if (end < 0) { pos = start; break; }
    const xml = buf.slice(start, end);
    if (isCh) channelEl(xml); else programmeEl(xml);
    pos = end + close.length;
  }
  buf = final ? '' : buf.slice(pos);
}

let writer = null, reading = null;
async function readText(stream) {
  const reader = stream.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    if (buf.length > 1 << 20) parse(false);
  }
  parse(true);
  if (!src.wanted) decideWanted();
}

onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'start') { live = m.live; from = m.from; to = m.to; postMessage({ type: 'ready' }); }
    else if (m.type === 'source') {
      src = { n: m.n, channels: [], wanted: null, programmes: 0 };
      buf = '';
      const ts = new TransformStream();
      writer = ts.writable.getWriter();
      reading = readText(ts.readable);
      postMessage({ type: 'ack' });
    } else if (m.type === 'chunk') { await writer.write(new Uint8Array(m.buf)); postMessage({ type: 'ack' }); }
    else if (m.type === 'end') {
      await writer.close(); await reading;
      postMessage({ type: 'sourceDone', n: src.n, channels: src.channels.length, programmes: src.programmes });
    } else if (m.type === 'abort') { try { await writer?.abort(); } catch { /* ignore */ } postMessage({ type: 'sourceDone', n: src?.n, failed: true }); }
    else if (m.type === 'finish') {
      for (const rows of Object.values(listings)) rows.sort((x, y) => x[0] - y[0]);
      const have = new Set(Object.keys(listings));
      postMessage({ type: 'result', channels: allChannels.filter(([id]) => have.has(id)), listings });
    }
  } catch (e) { postMessage({ type: 'error', error: String(e?.message || e) }); }
};
