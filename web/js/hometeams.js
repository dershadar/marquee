// Home city for Sports Live: the person picks a city (Settings or the Sports Live page), and the page puts
// that city's teams at the top in the colors of its best-known team (Pittsburgh: Steelers black and gold).
// Cities come from the ESPN team list (teams.js), so nothing here is hardcoded per city.
import { T, matchup } from './teams.js';
import { data } from './user.js';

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
