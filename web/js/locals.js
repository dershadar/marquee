// Local stations: reads network, call letters, city and state from channel names/ids such as
// "ABC (KABC) Los Angeles CA" or "abc.kabc.los.angeles.ca.us", and groups them into markets.
import { C, visible, catName } from './catalog.js';
import { data } from './user.js';

const STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'.split(' '));
export const NETWORKS = [
  ['ABC', /^abc\b/i], ['CBS', /^cbs\b/i], ['NBC', /^nbc\b/i], ['FOX', /^fox\b/i], ['CW', /^(the\s)?cw\b/i], ['PBS', /^pbs\b/i],
  ['MyNetworkTV', /^(my\s?(network)?\s?tv|mytv|my\d)/i], ['Telemundo', /^telemundo/i], ['Univision', /^univision/i], ['UniMás', /^unim[aá]s/i],
  ['ION', /^ion\b/i], ['Independent', /^(ind|independent)\b/i],
];
const title = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

let cache = { n: -1, list: [] };
export function stations() {
  if (cache.n === C.live.length) return cache.list;
  const list = [], seen = new Map();
  for (const ch of C.live) {
    const raw = (ch.raw || ch.name).replace(/^\s*\([^)]*\)\s*/, '').trim();
    const isLocalCat = /local/i.test(catName(ch.cat));
    let m = raw.match(/^(.*?)\s*\(([KW][A-Z]{2,3})[A-Z0-9-]*\)\s*(.*)$/);
    let net = '', call = '', city = '', state = '';
    if (m) {
      net = m[1].trim(); call = m[2].toUpperCase();
      const rest = m[3].replace(/,/g, ' ').replace(/\bUS$/i, '').trim().split(/\s+/);
      if (STATES.has((rest[rest.length - 1] || '').toUpperCase())) state = rest.pop().toUpperCase();
      city = rest.join(' ');
    } else if (isLocalCat) {
      const p = String(ch.epgId || '').toLowerCase().split('.');
      if (p[p.length - 1] === 'us') p.pop();
      const ci = p.findIndex((x, i) => i > 0 && /^[kw][a-z]{2,3}$/.test(x));
      if (ci > 0) {
        net = p.slice(0, ci).join(' '); call = p[ci].toUpperCase();
        let rest = p.slice(ci + 1).filter((x) => !/^dt\d$/.test(x) && !/^[kw][a-z]{2,3}$/.test(x));
        if (STATES.has((rest[rest.length - 1] || '').toUpperCase())) state = rest.pop().toUpperCase();
        city = title(rest.join(' '));
      } else continue;
    } else continue;
    if (!isLocalCat && !state) continue;
    const network = (NETWORKS.find(([, re]) => re.test(net)) || NETWORKS.find(([n]) => new RegExp(`\\b${n}\\b`, 'i').test(raw)) || ['Other'])[0];
    const c = city.replace(/\s+/g, ' ').trim();
    const st = { ch, network, call, city: c, state, market: c && state ? `${c}, ${state}` : '', local: isLocalCat };
    // Providers often list a station twice, e.g. in "Entertainment" and again in "US Local", with the same name
    // and stream. Keep one per call sign and city, preferring the copy in a local category.
    const key = `${call}|${st.market || ch.epgId || raw}`;
    const i = seen.get(key);
    if (i === undefined) { seen.set(key, list.length); list.push(st); }
    else if (st.local && !list[i].local) list[i] = st;
  }
  cache = { n: C.live.length, list };
  return list;
}

export function markets() {
  const by = new Map();
  for (const s of stations()) {
    if (!s.market || !visible(s.ch)) continue;
    if (!by.has(s.market)) by.set(s.market, { market: s.market, city: s.city, state: s.state, stations: [] });
    by.get(s.market).stations.push(s);
  }
  return [...by.values()].sort((a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city));
}
const order = (n) => { const i = NETWORKS.findIndex(([x]) => x === n); return i < 0 ? 99 : i; };
export function currentMarket() {
  const all = markets();
  return all.find((m) => m.market === data.localMarket) || all.find((m) => m.market === 'Cleveland, OH') || all[0] || null;
}
export const marketStations = (m) => (m ? [...m.stations].sort((a, b) => order(a.network) - order(b.network) || a.call.localeCompare(b.call)) : []);
export const stateStations = (state, exceptMarket) => stations().filter((s) => s.state === state && s.market !== exceptMarket && visible(s.ch)).sort((a, b) => a.city.localeCompare(b.city) || order(a.network) - order(b.network));
export const myLocalChannels = () => marketStations(currentMarket()).map((s) => s.ch);
