// Team logos, colors and live scores (ESPN data relayed and cached by sports.php), plus the
// matchup graphic used by Sports Live and Sports on Demand.
import { esc, hue } from './util.js';
import { imgSrc } from './net.js';
import { srv } from './server.js';

export const T = { ready: false, teams: [], byKey: new Map(), byLoc: new Map(), scores: [], scoresAt: 0 };
const PRIORITY = ['NFL', 'NBA', 'MLB', 'NHL', 'Premier League', 'MLS', 'College Football', 'College Basketball', 'WNBA', 'La Liga', 'Serie A', 'Bundesliga', 'Champions League', 'Liga MX'];
// Provider replay groups and guide leagues -> ESPN league names.
export const GROUP_LEAGUE = { NFL: 'NFL', NCAAF: 'College Football', NBA: 'NBA', NHL: 'NHL', MLB: 'MLB', EPL: 'Premier League', LALIGA: 'La Liga', SERIEA: 'Serie A', UEFA: 'Champions League', MLS: 'MLS', WNBA: 'WNBA', NCAAB: 'College Basketball' };

const key = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const add = (map, k, t) => { if (!k) return; const l = map.get(k); if (!l) map.set(k, [t]); else if (!l.includes(t)) l.push(t); };

let loading = null;
export function loadTeams() {
  if (T.ready) return Promise.resolve(T);
  return (loading ??= (async () => {
    const r = await srv('sports.php?teams=1', { timeout: 40000 });
    const rows = r.ok ? r.j?.teams || [] : [];
    for (const [league, name, short, nick, loc, abbr, color, alt, logo, id] of rows) {
      const t = { league, name, short, nick, loc, abbr, color: color ? `#${color}` : '', alt: alt ? `#${alt}` : '', logo, id: id || '' };
      T.teams.push(t);
      for (const k of [name, short, nick, `${loc} ${nick}`]) add(T.byKey, key(k), t);
      add(T.byLoc, key(loc), t);
    }
    T.ready = rows.length > 0;
    if (!T.ready) loading = null;
    return T;
  })());
}

function pick(list, league) {
  if (!list?.length) return null;
  if (league) return list.find((t) => t.league === league) || null;
  return [...list].sort((a, b) => PRIORITY.indexOf(a.league) - PRIORITY.indexOf(b.league))[0];
}
/** Finds a team from free text ("Steelers", "Pittsburgh Steelers", "#5 Ohio State"), optionally within a league. */
export function findTeam(text, league = '') {
  if (!T.ready) return null;
  if (league && !PRIORITY.includes(league)) league = '';
  const words = key(String(text).replace(/^(#|no\.?\s*)\d+\s+/i, '').replace(/\(\d+\)/g, '')).split(' ').filter(Boolean);
  if (!words.length) return null;
  for (let n = words.length; n >= 1; n--) {               // longest run of words first: "new york giants" before "giants"
    for (let i = 0; i + n <= words.length; i++) {
      const t = pick(T.byKey.get(words.slice(i, i + n).join(' ')), league);
      if (t) return t;
    }
  }
  if (league) { const t = pick(T.byLoc.get(words.join(' ')), league); if (t) return t; }
  return null;
}

/** "Bills @ Rams", "NFL Game Pass: Bills @ Rams Oct 12 08:15 PM", "Colts vs Steelers" -> two sides. */
export function splitTeams(title) {
  let t = String(title || '');
  const colon = t.lastIndexOf(': ');
  if (colon > -1 && /\s(vs\.?|v\.?|@|at)\s/i.test(t.slice(colon))) t = t.slice(colon + 2);
  t = t.replace(/\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b.*$/i, '')
    .replace(/\s+\d{1,2}:\d{2}\s*(am|pm)?.*$/i, '').replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s*\((?!\d+\))[^)]*\)\s*/g, ' ').trim();
  const m = t.match(/^(.+?)\s+(vs\.?|v\.?|@)\s+(.+)$/i) || t.match(/^(.+?)\s+(at)\s+(.+)$/i);
  if (!m) return null;
  const b = m[3].split(/\s[-|–]\s/)[0].trim();
  const a = m[1].trim();
  if (!a || !b || a.length > 40 || b.length > 40) return null;
  return { a, b, sep: /@|at/i.test(m[2]) ? '@' : 'vs' };
}

/** Both teams for a game title, matched to logos where possible. */
export function matchup(title, league = '') {
  const s = splitTeams(title);
  if (!s) return null;
  const ta = findTeam(s.a, league), tb = findTeam(s.b, ta?.league || league);
  const side = (raw, t) => t ? { ...t, label: t.short || t.nick || t.name } : { name: raw, label: raw, abbr: raw.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase(), color: `hsl(${hue(raw)} 45% 32%)`, logo: '' };
  return { a: side(s.a, ta), b: side(s.b, tb), sep: s.sep, league: ta?.league || tb?.league || '', known: !!(ta || tb) };
}

/* ---------- Scores ---------- */
export async function loadScores(force = false) {
  if (!force && Date.now() - T.scoresAt < 55e3) return T.scores;
  const r = await srv('sports.php?scores=1', { timeout: 20000 });
  if (r.ok && r.j?.games) { T.scores = r.j.games; T.scoresAt = Date.now(); }
  return T.scores;
}
export function scoreFor(m) {
  if (!m || !T.scores.length) return null;
  const names = [m.a.name, m.b.name];
  const g = T.scores.find((x) => x.home && x.away && names.includes(x.home[0]) && names.includes(x.away[0]));
  if (!g) return null;
  const sc = (n) => (g.home[0] === n ? g.home[2] : g.away[2]);
  return { a: sc(m.a.name), b: sc(m.b.name), state: g.st, detail: g.d };
}

/* ---------- Pictures ---------- */
const badge = (s) => `<span class="tbadge" style="--tc:${esc(s.color || `hsl(${hue(s.name)} 45% 32%)`)}">${esc(s.abbr || s.label.slice(0, 3))}</span>`;
const teamArt = (s) => `<span class="tlogo">${badge(s)}${s.logo ? `<img src="${esc(imgSrc(s.logo))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
/** The two-team graphic. size: 'lg' (cards) or 'sm' (replay tiles). */
export function matchupArt(m, { score = null, sport = '', size = 'lg', live = false } = {}) {
  const ca = m.a.color || '#333', cb = m.b.color || '#333';
  const showScore = score && score.state !== 'pre' && score.a !== '' && score.b !== '';
  return `<div class="matchup ${size}" style="--ca:${esc(ca)};--cb:${esc(cb)}">
    ${sport ? `<span class="m-sport" title="${esc(sport)}">${sportIcon(sport)}</span>` : ''}
    ${live ? '<span class="live-tag m-live">LIVE</span>' : ''}
    <span class="m-team">${teamArt(m.a)}<span class="m-name">${esc(m.a.label)}</span>${showScore ? `<span class="m-score">${esc(score.a)}</span>` : ''}</span>
    <span class="m-mid">${showScore ? `<span class="m-clock">${esc(score.detail)}</span>` : `<span class="m-vs">${m.sep === '@' ? '@' : 'VS'}</span>`}</span>
    <span class="m-team">${teamArt(m.b)}<span class="m-name">${esc(m.b.label)}</span>${showScore ? `<span class="m-score">${esc(score.b)}</span>` : ''}</span>
  </div>`;
}
/** A banner for events without two teams (UFC, F1, golf). */
export function eventArt(title, sport, { size = 'lg', live = false } = {}) {
  return `<div class="matchup event ${size}" style="--ca:hsl(${hue(sport || title)} 40% 26%);--cb:hsl(${(hue(sport || title) + 40) % 360} 40% 16%)">
    ${live ? '<span class="live-tag m-live">LIVE</span>' : ''}
    <span class="m-big">${sportIcon(sport)}</span>
  </div>`;
}

/* ---------- Sport icons (simple line drawings) ---------- */
const SP = {
  Football: '<ellipse cx="12" cy="12" rx="9.5" ry="5.8" transform="rotate(-35 12 12)"/><path d="M9 15l6-6M10.2 11.6l2.2 2.2M11.8 10l2.2 2.2M8.6 13.2l2.2 2.2"/>',
  Basketball: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M5.6 5.6c3.4 3.2 3.4 9.6 0 12.8M18.4 5.6c-3.4 3.2-3.4 9.6 0 12.8"/>',
  Baseball: '<circle cx="12" cy="12" r="9"/><path d="M6.2 5.2c2.4 3.6 2.4 10 0 13.6M17.8 5.2c-2.4 3.6-2.4 10 0 13.6"/><path d="M7.6 8l1.4-.6M8.2 11.4l1.5-.1M7.8 15l1.4.5M16.4 8l-1.4-.6M15.8 11.4l-1.5-.1M16.2 15l-1.4.5"/>',
  Hockey: '<path d="M5 3l7 13h6.5a1.5 1.5 0 010 3H11L3.5 4"/><ellipse cx="17" cy="21" rx="3" ry="1"/>',
  Soccer: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5l4.3 3.1-1.6 5h-5.4l-1.6-5z"/><path d="M12 7.5V3.2M16.3 10.6l4.1-1.3M14.7 15.6l2.5 3.6M9.3 15.6l-2.5 3.6M7.7 10.6L3.6 9.3"/>',
  Fighting: '<path d="M7 10V7a4 4 0 014-4h3a4 4 0 014 4v6a5 5 0 01-5 5h-2a4 4 0 01-4-4"/><path d="M7 10h4a2 2 0 010 4H7a2 2 0 01-2-2v0a2 2 0 012-2zM8 18v3h8v-3"/>',
  Golf: '<path d="M10 21V3l8 4-8 4"/><ellipse cx="10" cy="21" rx="6" ry="1.2"/>',
  Tennis: '<circle cx="12" cy="12" r="9"/><path d="M5.2 5.8c4 2.8 4 9.6 0 12.4M18.8 5.8c-4 2.8-4 9.6 0 12.4"/>',
  Racing: '<path d="M5 21V4M5 4h13l-2 4 2 4H5"/><path d="M8 4v8M11 4v8M14 4v8M5 8h13"/>',
  Cricket: '<path d="M14.5 3.5l6 6-9 9-3-3-3 3-2-2 3-3-3-3z"/><circle cx="18.5" cy="18.5" r="2"/>',
  Rugby: '<ellipse cx="12" cy="12" rx="9.5" ry="5.8" transform="rotate(-35 12 12)"/><path d="M7.5 16.5l9-9"/>',
};
const TROPHY = '<path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 01-10 0zM7 6H4v1a3 3 0 003 3M17 6h3v1a3 3 0 01-3 3"/>';
export const sportIcon = (sport) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SP[sport] || SP[{ 'College Football': 'Football', NFL: 'Football' }[sport]] || TROPHY}</svg>`;
// Replay groups -> sport, for icons.
export const GROUP_SPORT = { NFL: 'Football', NCAAF: 'Football', NBA: 'Basketball', NHL: 'Hockey', MLB: 'Baseball', EPL: 'Soccer', LALIGA: 'Soccer', SERIEA: 'Soccer', UEFA: 'Soccer', 'FIFA World Cup 2022': 'Soccer', BOXING: 'Fighting', UFC: 'Fighting', 'UFC FN': 'Fighting', WWE: 'Fighting', FORMULA: 'Racing', MOTOGP: 'Racing', NASCAR: 'Racing', TENNIS: 'Tennis' };
