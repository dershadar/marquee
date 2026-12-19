// Channel matching shared by the TV guide on the page and the guide builder in the apps (no imports, so a worker can use it).
/* ---------- Matching ---------- */
const STOP = /\b(us|usa|hd|fhd|uhd|sd|tv|channel|network|the|us2|us_locals1|ca2|ca|dt\d?|cd|ld|feed)\b/g;
export const gkey = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/\.(us2|us_locals1|us|ca2|ca)$/, '')
  .replace(/[._,()\-|+:!']/g, ' ').replace(/\beastern\b/g, 'east').replace(/\bpacific\b/g, 'west').replace(STOP, ' ')
  .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
export const callFromEpg = (id) => (String(id).match(/^([KW][A-Z]{2,3})(?:-(DT|TV|CD|LD)\d?)?\.us_locals/i) || [])[1]?.toUpperCase() || '';
export const callFromChannel = (ch) => {
  const m = (ch.raw || ch.name).match(/\(([KW][A-Z]{2,3})(?:[-\s]?(?:DT|TV|CD|LD)?\d?)\)/i);
  if (m) return m[1].toUpperCase();
  const seg = String(ch.epgId || '').split('.').find((x, i) => i > 0 && /^[kw][a-z]{2,3}$/.test(x));
  return seg ? seg.toUpperCase() : '';
};

/** Matches your channels to guide channels: [[guideId, name], ...] -> Map(channel id -> guide id). */
export function buildMap(list, live) {
  const byKey = new Map(), byCall = new Map();
  // Prefer full-power (-DT) stations over low-power (-LD/-CD) when call letters collide.
  const sorted = [...list].sort((a, b) => (/-DT/.test(b[0]) ? 1 : 0) - (/-DT/.test(a[0]) ? 1 : 0));
  for (const [id, name] of sorted) {
    for (const k of [gkey(id), gkey(name)]) if (k && !byKey.has(k)) byKey.set(k, id);
    const c = callFromEpg(id); if (c && !byCall.has(c)) byCall.set(c, id);
  }
  const map = new Map();
  for (const ch of live) {
    const call = callFromChannel(ch);
    let id = call && byCall.get(call);
    if (!id) for (const cand of [ch.raw, ch.name, String(ch.raw || ch.name).replace(/\b(east|west|us)\b/gi, ''), String(ch.epgId || '').replace(/\./g, ' ')]) {
      const k = gkey(cand); if (k && byKey.has(k)) { id = byKey.get(k); break; }
    }
    if (id) map.set(ch.id, id);
  }
  return map;
}

