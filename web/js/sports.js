// Live games: finds games in the TV guide and event-channel names, works out the sport and league,
// and groups every channel showing the same game.
import { C, visible, isSportsItem, catName } from './catalog.js';
import { norm } from './util.js';

export const SPORTS = [
  ['Football', /\b(nfl|ncaaf|college football|cfb|cfl|ufl|xfl|super bowl|redzone|red zone|thursday night football|sunday night football|monday night football)\b|\bfootball\b(?!\s*club)/i],
  ['Basketball', /\b(nba|wnba|ncaab|college basketball|basketball|march madness|g league|euroleague)\b/i],
  ['Baseball', /\b(mlb|baseball|world series|milb|savannah bananas)\b/i],
  ['Hockey', /\b(nhl|hockey|ahl|ohl|whl|qmjhl|khl|stanley cup|bchl|ushl)\b/i],
  ['Soccer', /\b(soccer|mls|premier league|epl|la ?liga|bundesliga|serie a|ligue 1|champions league|europa league|conference league|uefa|fifa|world cup|liga mx|copa|eredivisie|efl|fa cup|nwsl|concacaf|primeira liga|scottish premiership|argentino)\b/i],
  ['Fighting', /\b(ufc|mma|boxing|bellator|pfl|fight night|wwe|aew|wrestling|raw|smackdown|bkfc|one championship)\b/i],
  ['Golf', /\b(golf|pga|lpga|liv golf|dp world tour|ryder cup|the masters)\b/i],
  ['Tennis', /\b(tennis|atp|wta|wimbledon|roland garros|davis cup)\b/i],
  ['Racing', /\b(nascar|f1|formula ?1|formula one|indycar|motogp|grand prix|nhra|supercross|motocross|imsa|le mans|xfinity series)\b/i],
  ['Cricket', /\b(cricket|ipl|t20|odi)\b/i],
  ['Rugby', /\brugby\b/i],
  ['College', /\b(ncaa|college|university)\b/i],
];
const LEAGUES = [
  ['NFL', /\bnfl\b|redzone|red zone|(thursday|sunday|monday) night football/i], ['College Football', /\b(ncaaf|college football|cfb)\b/i],
  ['NBA', /\bnba\b/i], ['WNBA', /\bwnba\b/i], ['College Basketball', /\b(ncaab|college basketball)\b/i],
  ['MLB', /\bmlb\b/i], ['NHL', /\bnhl\b/i], ['MLS', /\bmls\b/i], ['Premier League', /\b(premier league|epl)\b/i],
  ['La Liga', /\bla ?liga\b/i], ['Bundesliga', /\bbundesliga\b/i], ['Serie A', /\bserie a\b/i], ['Champions League', /\bchampions league\b/i],
  ['Liga MX', /\bliga mx\b/i], ['UFC', /\bufc\b/i], ['Boxing', /\bboxing\b/i], ['WWE', /\b(wwe|raw|smackdown)\b/i], ['AEW', /\baew\b/i],
  ['PGA Tour', /\bpga\b/i], ['LPGA', /\blpga\b/i], ['NASCAR', /\bnascar\b/i], ['Formula 1', /\b(f1|formula ?1|formula one)\b/i],
  ['IndyCar', /\bindycar\b/i], ['MotoGP', /\bmotogp\b/i], ['ATP', /\batp\b/i], ['WTA', /\bwta\b/i], ['CFL', /\bcfl\b/i],
];
const VERSUS = /\S\s+(vs\.?|v\.?|@|at)\s+[A-Z0-9(]/;
const EVENTY = /\b(grand prix|race|open|championship|tournament|ufc \d+|fight night|main card|prelims|round \d|qualifying|cup|bowl|playoffs?|game \d|series|classic|invitational|match|fight|live)\b/i;
const NOT_GAME = /\b(sportscenter|highlights?|pre-?game|post-?game|countdown|preview|analysis|insider|classics?|rewind|replay|best of|in 60|inside the|first take|get up|recap|show|talk|tonight|this just in|update|report|daily|weekly|magazine|documentary|30 for 30|e:60|around the horn|pardon the interruption|undisputed|speak|nfl live|the herd|the rich eisen|kickoff|the pat mcafee|fantasy)\b/i;

export function sportOf(text) { for (const [s, re] of SPORTS) if (re.test(text)) return s; return 'Other sports'; }
export function leagueOf(text) { for (const [l, re] of LEAGUES) if (re.test(text)) return l; return ''; }

function isGame(p, ch, sportsCh) {
  if (p.event) return true;
  const t = `${p.t} ${p.st}`;
  const cats = (p.c || []).join(' ');
  const sporty = sportsCh || /sport/i.test(cats);
  // Big games air on regular channels too (NFL on CBS/FOX/NBC locals): accept those when the title names a sport or league.
  if (!sporty) return VERSUS.test(t) && !NOT_GAME.test(p.t) && (sportOf(t) !== 'Other sports' || !!leagueOf(t));
  if (NOT_GAME.test(p.t) && !p.live) return false;
  return VERSUS.test(t) || (p.live && EVENTY.test(t)) || (/sports event/i.test(cats) && EVENTY.test(t));
}
const cleanTitle = (t) => t.replace(/^(live:?|en vivo:?|new:?)\s*/i, '').replace(/\s*\((live|new|hd)\)\s*$/i, '').trim();

/**
 * Every game between two times, newest first: { key, title, sub, sport, league, s, e, live, channels[], desc }.
 * The same game on several channels (or language feeds) becomes one entry with all its channels.
 */
export function findGamesAll(from = Date.now() - 3 * 3600e3, to = Date.now() + 30 * 3600e3) {
  const now = Date.now(), groups = new Map();
  for (const ch of C.live) {
    if (!visible(ch)) continue;
    const list = C.epg.get(ch.id); if (!list) continue;
    const sportsCh = isSportsItem(ch) || /\b(sports?|espn|fs1|fs2|tnt|tbs|nfl|nba|nhl|mlb|golf|tennis|dazn|bein|tsn|sportsnet|acc|sec|big ten|pac-12|cbs sports|nbc sports|fox sports)\b/i.test(ch.name);
    for (const p of list) {
      if (p.e <= now - 60e3 && p.e < from) continue;
      if (p.e < from || p.s > to) continue;
      if (!isGame(p, ch, sportsCh)) continue;
      const title = cleanTitle(p.t);
      const text = `${title} ${p.st} ${(p.c || []).join(' ')} ${ch.name} ${catName(ch.cat)}`;
      const key = norm(title.replace(/\((in )?[a-z]+( broadcast)?\)/gi, '')) + '|' + Math.round(p.s / (30 * 60e3));
      let g = groups.get(key);
      if (!g) {
        g = { key, title, sub: p.st, s: p.s, e: p.e, desc: p.d, sport: sportOf(text), league: leagueOf(text), channels: [], img: p.i };
        groups.set(key, g);
      }
      if (!g.channels.includes(ch)) g.channels.push(ch);
      g.e = Math.max(g.e, p.e);
      if (!g.sub && p.st) g.sub = p.st;
      if (!g.desc && p.d) g.desc = p.d;
    }
  }
  const out = [...groups.values()].map((g) => ({ ...g, live: g.s <= now && g.e > now }));
  // Favorite-looking channels first within a game: English/national feeds before alternates.
  for (const g of out) g.channels.sort((a, b) => /\b(french|spanish|espa|deportes|fran)/i.test(a.name) - /\b(french|spanish|espa|deportes|fran)/i.test(b.name));
  return out.sort((a, b) => (b.live - a.live) || a.s - b.s);
}

/** Applies the Sports Live filters. */
export function filterGames(games, { when = 'all', sport = 'all', league = 'all', q = '' } = {}) {
  const now = Date.now();
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const t0 = day0.getTime(), t1 = t0 + 86400e3, t2 = t1 + 86400e3;
  const words = norm(q).split(' ').filter(Boolean);
  return games.filter((g) => {
    if (when === 'live' && !g.live) return false;
    if (when === 'soon' && !(g.live || (g.s > now && g.s < now + 3 * 3600e3))) return false;
    if (when === 'today' && !(g.e > now && g.s < t1)) return false;
    if (when === 'tomorrow' && !(g.s >= t1 && g.s < t2)) return false;
    if (when === 'upcoming' && g.e <= now) return false;
    if (sport !== 'all' && g.sport !== sport) return false;
    if (league !== 'all' && g.league !== league) return false;
    if (words.length) {
      const hay = norm(`${g.title} ${g.sub} ${g.league} ${g.sport} ${g.channels.map((c) => c.name).join(' ')} ${g.desc || ''}`);
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}
