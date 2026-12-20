// Home city for Sports Live: the person picks a city (Settings or the Sports Live page), and the page puts
// that city's teams at the top in the colors of its best-known team (Pittsburgh: Steelers black and gold).
// Cities come from the ESPN team list (teams.js), so nothing here is hardcoded per city.
import { T, matchup } from './teams.js';
import { data } from './user.js';
import { C, visible, catName } from './catalog.js';
import { srv } from './server.js';
import { markets, currentMarket } from './locals.js';

const PRO = ['NFL', 'NHL', 'NBA', 'MLB', 'MLS', 'WNBA'];
const COLLEGE = ['College Football', 'College Basketball'];

/** Every place with at least one pro team, A–Z: [{ city, teams }]. */
export function cities() {
  if (!T.ready) return [];
  const by = new Map();
  for (const t of T.teams) if (PRO.includes(t.league) && t.loc) (by.get(t.loc) || by.set(t.loc, []).get(t.loc)).push(t);
  return [...by.entries()].map(([city, teams]) => ({ city, teams })).sort((a, b) => a.city.localeCompare(b.city));
}

export const homeCity = () => data.homeCity || '';

/** The city's pro teams (NFL first, then NHL, NBA, MLB…), then its college teams. */
export function cityTeams(city = homeCity()) {
  if (!city || !T.ready) return [];
  const pro = T.teams.filter((t) => t.loc === city && PRO.includes(t.league)).sort((a, b) => PRO.indexOf(a.league) - PRO.indexOf(b.league));
  const seen = new Set(pro.map((t) => t.name));
  const college = T.teams.filter((t) => t.loc === city && COLLEGE.includes(t.league) && !seen.has(t.name) && seen.add(t.name));
  return [...pro, ...college];
}

const rgb = (hex) => { const h = String(hex || '').replace('#', ''); return h.length === 6 ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null; };
const light = (hex) => { const c = rgb(hex); return c ? (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 : 0; };
const toHex = (c) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
/** Mixes a color toward white until it reads on a dark page (Eagles midnight green stays green). */
const brighten = (hex) => { const c = rgb(hex); if (!c) return '#ffffff'; for (let p = 0; p <= 1; p += 0.05) { const m = toHex(c.map((x) => x + (255 - x) * p)); if (light(m) >= 0.5) return m; } return '#ffffff'; };

/** Page colors from the city's first team: a dark base and a bright accent (Steelers: black and gold). */
export function cityTheme(teams = cityTeams()) {
  const t = teams.find((x) => x.color) || null;
  if (!t) return null;
  let [base, accent] = [t.color, t.alt || '#ffffff'];
  if (light(base) > light(accent)) [base, accent] = [accent, base];
  // The brighter team color is the accent; one too dark to read is lightened. Black or grey alone falls back to white.
  if (light(accent) < 0.45) { const c = rgb(accent); accent = c && Math.max(...c) - Math.min(...c) > 30 ? brighten(accent) : '#ffffff'; }
  if (light(base) > 0.35) base = '#111111';
  return { base, accent, team: t };
}

/**
 * True when one side of the game is one of the city's teams. A nickname alone isn't enough ("Bristol Bears",
 * "Melbourne Stars", "Go Ahead Eagles" are not Chicago, Dallas or Philadelphia): the guide must name the league,
 * the other side must be a team in the same league, or the title must give the full name ("Pittsburgh Steelers").
 */
export function isCityGame(g, teams = cityTeams()) {
  if (!teams.length) return false;
  const m = matchup(g.title, g.league);
  if (!m) return false;
  const title = String(g.title).toLowerCase();
  const byName = new Map(teams.map((x) => [x.name, x]));
  return [[m.a, m.b], [m.b, m.a]].some(([side, other]) => {
    const team = byName.get(side.name);
    return !!team && (g.league === team.league || other.league === team.league || title.includes(team.name.toLowerCase()));
  });
}

/* ---------- The city's schedule from ESPN, with the channels that carry each game ---------- */
const SPORT = { NFL: 'Football', 'College Football': 'Football', NBA: 'Basketball', WNBA: 'Basketball', 'College Basketball': 'Basketball', NHL: 'Hockey', MLB: 'Baseball', MLS: 'Soccer' };
const LENGTH = { NFL: 3.5, 'College Football': 3.75, NBA: 2.75, WNBA: 2.25, 'College Basketball': 2.25, NHL: 2.75, MLB: 3.25, MLS: 2 };
// ESPN network names that don't match channel names as written.
const ALIAS = {
  SNP: 'sportsnet pittsburgh|snp', 'NFL NET': 'nfl network', NFLN: 'nfl network', 'MLB NET': 'mlb network', MLBN: 'mlb network',
  'NHL NET': 'nhl network', NBATV: 'nba tv', 'NBA TV': 'nba tv', 'FS1': 'fs1|fox sports 1', 'FS2': 'fs2|fox sports 2', 'USA NET': 'usa network', USA: 'usa network',
  BTN: 'big ten network|btn', SECN: 'sec network', ACCN: 'acc network', 'PAC12': 'pac 12', TRUTV: 'trutv|tru tv', MSG: 'msg', MSGSN: 'msg sportsnet|msg sn', 'NESN': 'nesn',
};
const LOCAL_NETS = { CBS: 'CBS', FOX: 'FOX', NBC: 'NBC', ABC: 'ABC', CW: 'CW', 'THE CW': 'CW' };
const STREAMING = /^(espn\+|peacock|prime video|amazon|paramount\+|apple tv|netflix|youtube|nfl\+|nhl\.tv|mlb\.tv|nba league pass|dazn|max|hulu)/i;
const N = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').replace(/\s+/g, ' ').trim();

let SCHED = { key: '', at: 0, games: [], loading: null };
/** The city's games for the next two weeks (and any on now), loaded once and kept for 15 minutes. */
export function citySchedule(teams = cityTeams(), onReady = () => {}) {
  const spec = teams.filter((t) => t.id && SPORT[t.league]).map((t) => `${t.league}:${t.id}`).join(',');
  if (!spec) return [];
  if (SCHED.key === spec && Date.now() - SCHED.at < 15 * 60e3) return SCHED.games;
  if (!SCHED.loading || SCHED.loadingKey !== spec) {
    SCHED.loadingKey = spec;
    SCHED.loading = srv(`sports.php?sched=${encodeURIComponent(spec)}`, { timeout: 30000 }).then((r) => {
      if (SCHED.loadingKey !== spec) return;
      SCHED = { key: spec, at: Date.now(), games: r.ok ? r.j?.games || [] : [], loading: null };
      onReady();
    }).catch(() => { SCHED.loading = null; });
  }
  return SCHED.key === spec ? SCHED.games : [];
}

/**
 * Channels that carry a network ESPN names: the home market's station for CBS/FOX/NBC/ABC/CW, otherwise channels
 * whose name holds the network's words in order ("NBC Sports Phil" finds "NBC Sports Philadelphia", "SNP" finds
 * "AT&T Sportsnet Pittsburgh"). A number right after the name is another channel or a numbered event feed
 * ("ESPN 2", "ESPN 0501"), so it doesn't count. US and sports categories first; at most 3.
 */
function networkChannels(net, market) {
  if (!N(net) || STREAMING.test(net)) return [];
  const local = LOCAL_NETS[net.toUpperCase()];
  if (local) return (market?.stations || []).filter((s) => s.network === local).map((s) => s.ch);
  const wants = (ALIAS[net.toUpperCase()] || N(net)).split('|').map((p) => N(p).split(' '));
  const has = (words, want) => {
    for (let i = 0; i + want.length <= words.length; i++) {
      if (!want.every((w, k) => (k === want.length - 1 && w.length >= 4 ? words[i + k].startsWith(w) : words[i + k] === w))) continue;
      if (!/^\d/.test(words[i + want.length] || '')) return true;
    }
    return false;
  };
  const us = (c) => /\b(us|usa|united states|sports|local)\b/i.test(`${catName(c.cat)} ${c.name}`) && !/\(events\)/i.test(catName(c.cat));
  const hits = C.live.filter((c) => visible(c) && wants.some((w) => has(N(c.name).split(' '), w)));
  const foreign = (c) => /\s(?!us$)[a-z]{2}$/i.test(N(c.name));   // "ESPN CO", "ESPN BR": another country's feed
  let best = hits.some(us) ? hits.filter(us) : hits.filter((c) => !/\(events\)/i.test(catName(c.cat)));
  if (best.some((c) => !foreign(c))) best = best.filter((c) => !foreign(c));
  const seen = new Set();
  return best.sort((a, b) => a.name.length - b.name.length).filter((c) => { const k = N(c.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
}

/** The city's regional sports channels ("AT&T Sportsnet Pittsburgh", "NBC Sports Philadelphia"). */
function regionalChannels(city) {
  const c0 = N(city);
  if (!c0) return [];
  const seen = new Set();
  return C.live.filter((c) => { const n = N(c.name); return visible(c) && n.includes(c0) && /\b(sports ?net|sports|rsn|fanduel sports|bally)\b/.test(n) && !/\(events\)/i.test(catName(c.cat)); })
    .sort((a, b) => a.name.length - b.name.length).filter((c) => { const k = N(c.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 2);
}

/**
 * ESPN games as Sports Live game cards: { key, title, sub, sport, league, s, e, live, channels, tv }. Channels are the
 * networks ESPN lists (local station from the home city's market, or the Local page's market) plus any channel whose
 * guide shows the game (guideGames: games found in the guide, see sports.js).
 */
export function cityGames(teams, guideGames) {
  const sched = citySchedule(teams, () => dispatchEvent(new CustomEvent('mq:render')));
  if (!sched.length) return null;
  const city = homeCity();
  const market = markets().find((m) => m.city.toLowerCase() === city.toLowerCase()) || currentMarket();
  const now = Date.now();
  return sched.map((g) => {
    const s = g.t * 1000, e = s + (LENGTH[g.l] || 3) * 3600e3;
    if (g.st === 'post' || e < now - 30 * 60e3) return null;
    const nick = (x) => (x[0] || '').split(' ').pop().toLowerCase();
    const fromGuide = guideGames.filter((x) => Math.abs(x.s - s) < 3 * 3600e3 && [nick(g.home), nick(g.away)].every((k) => x.title.toLowerCase().includes(k)));
    let channels = [...new Set([...g.tv.flatMap((n) => networkChannels(n, market)), ...fromGuide.flatMap((x) => x.channels)])];
    // ESPN often leaves out the home team's regional channel (it lists ESPN+ and the other team's): when nothing
    // was found, offer the city's regional sports channel for leagues they carry.
    if (!channels.length && /^(NHL|NBA|MLB|WNBA|MLS)$/.test(g.l)) channels = regionalChannels(city);
    const live = g.st === 'in' || (s <= now && now < e && g.st !== 'post');
    return { key: 'espn' + g.id, title: `${g.away[0]} at ${g.home[0]}`, sub: g.tv.length ? `TV: ${g.tv.join(', ')}` : '', sport: SPORT[g.l] || '', league: g.l, s, e, live, channels, tv: g.tv };
  }).filter(Boolean).sort((a, b) => (b.live - a.live) || a.s - b.s);
}
