// Local hub teams: the Local page puts the teams of the chosen city (and, for leagues the city has no team in, the
// rest of its state) at the top, with their upcoming games from ESPN and the channels that carry them, in the colors
// of one team (Pittsburgh: Steelers black and gold). People can change the teams and the colors (data.hub).
import { T, matchup } from './teams.js';
import { data, saveData } from './user.js';
import { C, visible, catName } from './catalog.js';
import { srv } from './server.js';
import { currentMarket } from './locals.js';

const PRO = ['NFL', 'NHL', 'NBA', 'MLB', 'MLS', 'WNBA'];
const BIG4 = ['NFL', 'MLB', 'NBA', 'NHL'];
const COLLEGE = ['College Football', 'College Basketball'];

// Where each pro team plays, by ESPN location (MLS teams by full name): [state, home city]. ESPN gives "Carolina"
// or "Tampa Bay", not a state, so this is the one hand-kept list. Canadian teams use their province.
const HOME = {
  Arizona: ['AZ', 'Phoenix'], Phoenix: ['AZ', 'Phoenix'], Atlanta: ['GA', 'Atlanta'], Baltimore: ['MD', 'Baltimore'], Buffalo: ['NY', 'Buffalo'],
  Carolina: ['NC', 'Charlotte'], Charlotte: ['NC', 'Charlotte'], Chicago: ['IL', 'Chicago'], Cincinnati: ['OH', 'Cincinnati'], Cleveland: ['OH', 'Cleveland'],
  Columbus: ['OH', 'Columbus'], Dallas: ['TX', 'Dallas'], Texas: ['TX', 'Dallas'], Houston: ['TX', 'Houston'], 'San Antonio': ['TX', 'San Antonio'],
  Denver: ['CO', 'Denver'], Colorado: ['CO', 'Denver'], Detroit: ['MI', 'Detroit'], 'Green Bay': ['WI', 'Green Bay'], Milwaukee: ['WI', 'Milwaukee'],
  Indianapolis: ['IN', 'Indianapolis'], Indiana: ['IN', 'Indianapolis'], Jacksonville: ['FL', 'Jacksonville'], Miami: ['FL', 'Miami'], Florida: ['FL', 'Miami'],
  Orlando: ['FL', 'Orlando'], 'Tampa Bay': ['FL', 'Tampa'], 'Kansas City': ['MO', 'Kansas City'], 'St. Louis': ['MO', 'St. Louis'],
  'Las Vegas': ['NV', 'Las Vegas'], Vegas: ['NV', 'Las Vegas'], 'Los Angeles': ['CA', 'Los Angeles'], LA: ['CA', 'Los Angeles'], Anaheim: ['CA', 'Los Angeles'],
  'San Francisco': ['CA', 'San Francisco'], 'Golden State': ['CA', 'San Francisco'], 'San Jose': ['CA', 'San Jose'], Sacramento: ['CA', 'Sacramento'],
  'San Diego': ['CA', 'San Diego'], Athletics: ['CA', 'Sacramento'], Minnesota: ['MN', 'Minneapolis'], 'New England': ['MA', 'Boston'], Boston: ['MA', 'Boston'],
  'New Orleans': ['LA', 'New Orleans'], 'New York': ['NY', 'New York'], Brooklyn: ['NY', 'New York'], 'New Jersey': ['NJ', 'Newark'],
  Philadelphia: ['PA', 'Philadelphia'], Pittsburgh: ['PA', 'Pittsburgh'], Seattle: ['WA', 'Seattle'], Tennessee: ['TN', 'Nashville'], Nashville: ['TN', 'Nashville'],
  Memphis: ['TN', 'Memphis'], Washington: ['DC', 'Washington'], 'Oklahoma City': ['OK', 'Oklahoma City'], Portland: ['OR', 'Portland'], Utah: ['UT', 'Salt Lake City'],
  Toronto: ['ON', 'Toronto'], Ottawa: ['ON', 'Ottawa'], Montreal: ['QC', 'Montreal'], Calgary: ['AB', 'Calgary'], Edmonton: ['AB', 'Edmonton'],
  Vancouver: ['BC', 'Vancouver'], Winnipeg: ['MB', 'Winnipeg'],
  'Atlanta United FC': ['GA', 'Atlanta'], 'Austin FC': ['TX', 'Austin'], 'CF Montréal': ['QC', 'Montreal'], 'Charlotte FC': ['NC', 'Charlotte'],
  'Chicago Fire FC': ['IL', 'Chicago'], 'Colorado Rapids': ['CO', 'Denver'], 'Columbus Crew': ['OH', 'Columbus'], 'D.C. United': ['DC', 'Washington'],
  'FC Cincinnati': ['OH', 'Cincinnati'], 'FC Dallas': ['TX', 'Dallas'], 'Houston Dynamo FC': ['TX', 'Houston'], 'Inter Miami CF': ['FL', 'Miami'],
  'LA Galaxy': ['CA', 'Los Angeles'], LAFC: ['CA', 'Los Angeles'], 'Minnesota United FC': ['MN', 'Minneapolis'], 'Nashville SC': ['TN', 'Nashville'],
  'New England Revolution': ['MA', 'Boston'], 'New York City FC': ['NY', 'New York'], 'Orlando City SC': ['FL', 'Orlando'], 'Philadelphia Union': ['PA', 'Philadelphia'],
  'Portland Timbers': ['OR', 'Portland'], 'Real Salt Lake': ['UT', 'Salt Lake City'], 'Red Bull New York': ['NJ', 'New York'], 'San Diego FC': ['CA', 'San Diego'],
  'San Jose Earthquakes': ['CA', 'San Jose'], 'Seattle Sounders FC': ['WA', 'Seattle'], 'Sporting Kansas City': ['MO', 'Kansas City'],
  'St. Louis CITY SC': ['MO', 'St. Louis'], 'Toronto FC': ['ON', 'Toronto'], 'Vancouver Whitecaps': ['BC', 'Vancouver'],
};
const STATE_NAME = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia' };
// Big state schools whose ESPN name isn't the state's ("Penn State", "Ole Miss").
const STATE_SCHOOLS = { PA: ['Penn State'], MS: ['Ole Miss', 'Mississippi State'], LA: ['LSU'], CA: ['USC', 'UCLA', 'California', 'Stanford'], TX: ['Texas A&M', 'TCU', 'Baylor'], FL: ['Miami', 'Florida State'], MI: ['Michigan State'], IN: ['Purdue', 'Notre Dame'], NC: ['North Carolina', 'Duke', 'NC State'], SC: ['Clemson', 'South Carolina'], AL: ['Alabama', 'Auburn'], GA: ['Georgia', 'Georgia Tech'], VA: ['Virginia Tech', 'Virginia'], TN: ['Tennessee', 'Vanderbilt'], KY: ['Kentucky', 'Louisville'], WA: ['Washington', 'Washington State'], OR: ['Oregon', 'Oregon State'], UT: ['Utah', 'BYU'], CO: ['Colorado'], AZ: ['Arizona', 'Arizona State'], IA: ['Iowa', 'Iowa State'], KS: ['Kansas', 'Kansas State'], NE: ['Nebraska'], WI: ['Wisconsin'], MN: ['Minnesota'], IL: ['Illinois', 'Northwestern'], OK: ['Oklahoma', 'Oklahoma State'], AR: ['Arkansas'], MO: ['Missouri'], WV: ['West Virginia'], NJ: ['Rutgers'], MD: ['Maryland'], CT: ['UConn'], NY: ['Syracuse'], MA: ['Boston College'] };

export const homeOf = (t) => HOME[t.loc] || HOME[t.name] || null;
const N0 = (s) => String(s || '').toLowerCase().trim();

/** The market the hub follows: the city picked on the Local page. */
export const hubMarket = () => currentMarket();

/**
 * The teams picked automatically for a market: the city's pro teams; for each of the NFL, MLB, NBA and NHL the
 * city has no team in, that league's teams from the rest of the state (Columbus: Blue Jackets and Crew, then
 * Browns, Bengals, Guardians, Reds, Cavaliers); then the city's and state's big college teams.
 */
export function autoTeams(m = hubMarket()) {
  if (!m || !T.ready) return [];
  const city = N0(m.city), st = m.state;
  const pro = T.teams.filter((t) => PRO.includes(t.league) && homeOf(t));
  const inCity = pro.filter((t) => N0(homeOf(t)[1]) === city);
  const has = new Set(inCity.map((t) => t.league));
  const inState = pro.filter((t) => homeOf(t)[0] === st && !inCity.includes(t) && BIG4.includes(t.league) && !has.has(t.league));
  const order = (a, b) => PRO.indexOf(a.league) - PRO.indexOf(b.league) || a.name.localeCompare(b.name);
  const sname = N0(STATE_NAME[st]), schools = new Set([sname, `${sname} state`, ...(STATE_SCHOOLS[st] || []).map(N0)]);
  const seen = new Set();
  const college = T.teams.filter((t) => COLLEGE.includes(t.league) && (N0(t.loc) === city || schools.has(N0(t.loc))) && !seen.has(t.name) && seen.add(t.name));
  return [...inCity.sort(order), ...inState.sort(order), ...college];
}

/** The hub's teams: the person's own choice for this market (data.hub), or the automatic one. */
export function hubTeams(m = hubMarket()) {
  if (!m || !T.ready) return [];
  const mine = data.hub?.[m.market];
  if (!mine?.teams) return autoTeams(m);
  const byName = new Map(T.teams.map((t) => [`${t.league}|${t.name}`, t]));
  return mine.teams.map((k) => byName.get(k)).filter(Boolean);
}
export const teamKey = (t) => `${t.league}|${t.name}`;
export const hubColorsFrom = (m = hubMarket()) => data.hub?.[m?.market]?.colors || '';
export function saveHub(m, { teams, colors }) {
  data.hub = data.hub || {};
  if (teams === null) delete data.hub[m.market];
  else data.hub[m.market] = { teams, colors: colors || '' };
  saveData();
}
/** Every pro and major college team, for the "Add a team" field. */
export function allTeams() {
  if (!T.ready) return [];
  const seen = new Set();
  return T.teams.filter((t) => (PRO.includes(t.league) || (COLLEGE.includes(t.league) && t.color)) && !seen.has(teamKey(t)) && seen.add(teamKey(t)));
}

const rgb = (hex) => { const h = String(hex || '').replace('#', ''); return h.length === 6 ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null; };
const light = (hex) => { const c = rgb(hex); return c ? (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 : 0; };
const toHex = (c) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
/** Mixes a color toward white until it reads on a dark page (Eagles midnight green stays green). */
const brighten = (hex) => { const c = rgb(hex); if (!c) return '#ffffff'; for (let p = 0; p <= 1; p += 0.05) { const m = toHex(c.map((x) => x + (255 - x) * p)); if (light(m) >= 0.5) return m; } return '#ffffff'; };

/** Page colors from the city's first team: a dark base and a bright accent (Steelers: black and gold). */
export function cityTheme(teams = hubTeams(), from = hubColorsFrom()) {
  const t = teams.find((x) => teamKey(x) === from && x.color) || teams.find((x) => x.color) || null;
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
export function isCityGame(g, teams = hubTeams()) {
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
export function citySchedule(teams = hubTeams(), onReady = () => {}) {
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
  const market = hubMarket();
  const byName = new Map(teams.map((x) => [x.name, x]));
  const now = Date.now();
  return sched.map((g) => {
    const s = g.t * 1000, e = s + (LENGTH[g.l] || 3) * 3600e3;
    if (g.st === 'post' || e < now - 30 * 60e3) return null;
    const nick = (x) => (x[0] || '').split(' ').pop().toLowerCase();
    const fromGuide = guideGames.filter((x) => Math.abs(x.s - s) < 3 * 3600e3 && [nick(g.home), nick(g.away)].every((k) => x.title.toLowerCase().includes(k)));
    let channels = [...new Set([...g.tv.flatMap((n) => networkChannels(n, market)), ...fromGuide.flatMap((x) => x.channels)])];
    // ESPN often leaves out the home team's regional channel (it lists ESPN+ and the other team's): when nothing
    // was found, offer the city's regional sports channel for leagues they carry.
    // The regional channel is the one of the hub team playing (Cavaliers: Cleveland's, even from Columbus).
    const mine = byName.get(g.home[0]) || byName.get(g.away[0]);
    if (!channels.length && mine && /^(NHL|NBA|MLB|WNBA|MLS)$/.test(g.l)) channels = regionalChannels(homeOf(mine)?.[1] || mine.loc);
    const live = g.st === 'in' || (s <= now && now < e && g.st !== 'post');
    return { key: 'espn' + g.id, title: `${g.away[0]} at ${g.home[0]}`, sub: g.tv.length ? `TV: ${g.tv.join(', ')}` : '', sport: SPORT[g.l] || '', league: g.l, s, e, live, channels, tv: g.tv };
  }).filter(Boolean).sort((a, b) => (b.live - a.live) || a.s - b.s);
}
