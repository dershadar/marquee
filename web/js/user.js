// Settings, profiles and per-profile data (favorites, lists, progress, reminders).
import { store, hash, toast } from './util.js';

const COLORS = ['#e9b949', '#7fc8c2', '#ff8a65', '#a99bff', '#8fd18b'];

/* ---------- Settings (shared by all profiles on this browser) ---------- */
const defaultSettings = () => ({
  source: null,          // { type: 'xtream', server, username, password } | { type: 'm3u', url, epgUrl } | { type: 'demo' }
  tmdbKey: '', proxyMode: 'auto', proxyKey: '',
  pinHash: '', lockedCats: {}, sportsCats: {}, hiddenCats: {},
  autoplayNext: true, preferHls: true, mergeChannels: true, startLive: false,
});
export let settings = Object.assign(defaultSettings(), store.get('mq.settings', {}));
export const saveSettings = () => store.set('mq.settings', settings);
export function resetSettings() { settings = defaultSettings(); saveSettings(); }

/* ---------- Profiles ---------- */
// A new install starts with one profile; the first-run "Who's watching?" screen lets people add their own.
// Installs that already have profiles keep them.
let profiles = store.get('mq.profiles', null);
if (!profiles?.list?.length) profiles = { list: [{ id: 'p1', name: 'Me', color: COLORS[0], kids: false }], current: 'p1' };
const saveProfiles = () => store.set('mq.profiles', profiles);
export const getProfiles = () => profiles.list;
export const currentProfile = () => profiles.list.find((p) => p.id === profiles.current) || profiles.list[0];
export function addProfile(name, kids = false) {
  const p = { id: 'p' + Date.now().toString(36), name: name.trim().slice(0, 20) || 'Viewer', color: COLORS[profiles.list.length % COLORS.length], kids };
  profiles.list.push(p); saveProfiles(); return p;
}
export function updateProfile(id, patch) { Object.assign(profiles.list.find((p) => p.id === id) || {}, patch); saveProfiles(); }
export function removeProfile(id) {
  if (profiles.list.length < 2) return;
  profiles.list = profiles.list.filter((p) => p.id !== id);
  store.del('mq.p.' + id);
  if (profiles.current === id) profiles.current = profiles.list[0].id;
  saveProfiles(); loadData();
}
export function switchProfile(id) { profiles.current = id; saveProfiles(); loadData(); unlocked = false; }

/* ---------- Per-profile data ---------- */
const blank = () => ({ favorites: [], lists: {}, progress: {}, history: [], reminders: [], lastChannel: null, prevChannel: null });
export let data = blank();
export function loadData() { data = Object.assign(blank(), store.get('mq.p.' + currentProfile().id, {})); }
let saveT;
export const saveData = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('mq.p.' + currentProfile().id, data), 200); };
loadData();

export const isFav = (id) => data.favorites.includes(id);
export function toggleFav(id, label = 'Favorites') {
  const i = data.favorites.indexOf(id);
  if (i >= 0) data.favorites.splice(i, 1); else data.favorites.unshift(id);
  saveData(); toast(i >= 0 ? `Removed from ${label}` : `Added to ${label}`);
  return i < 0;
}
export function createList(name) {
  const id = 'l' + Date.now().toString(36);
  data.lists[id] = { name: name.trim().slice(0, 50) || 'New list', ids: [], created: Date.now() };
  saveData(); return id;
}
export function toggleInList(listId, id) {
  const l = data.lists[listId]; if (!l) return;
  const has = l.ids.includes(id);
  l.ids = has ? l.ids.filter((x) => x !== id) : [id, ...l.ids];
  saveData(); toast(has ? `Removed from ${l.name}` : `Added to ${l.name}`);
}
export const inAnyList = (id) => isFav(id) || Object.values(data.lists).some((l) => l.ids.includes(id));

export function setProgress(id, t, d, extra = {}) {
  if (!d || !isFinite(d) || d < 60) return;
  data.progress[id] = { t: Math.round(t), d: Math.round(d), ts: Date.now(), done: t / d > 0.93, ...extra };
  saveData();
}
export function markWatched(id, done) {
  if (done) data.progress[id] = { ...(data.progress[id] || { t: 1, d: 1 }), ts: Date.now(), done: true };
  else delete data.progress[id];
  saveData();
}
export const progress = (id) => data.progress[id];
export const pct = (id) => { const p = data.progress[id]; return p ? (p.done ? 100 : Math.min(100, (p.t / p.d) * 100)) : 0; };

export function pushHistory(id) {
  data.history = [{ id, ts: Date.now() }, ...data.history.filter((h) => h.id !== id)].slice(0, 80);
  saveData();
}

/* ---------- Reminders ---------- */
export const hasReminder = (chId, s) => data.reminders.some((r) => r.chId === chId && r.s === s);
export function toggleReminder(chId, prog) {
  if (hasReminder(chId, prog.s)) {
    data.reminders = data.reminders.filter((r) => !(r.chId === chId && r.s === prog.s));
    toast('Reminder removed');
  } else {
    data.reminders.push({ chId, s: prog.s, e: prog.e, title: prog.t });
    toast(`We'll remind you when ${prog.t} starts`);
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }
  data.reminders = data.reminders.filter((r) => r.e > Date.now());
  saveData();
}

/* ---------- Parental lock ---------- */
let unlocked = false;
export const pinSet = () => !!settings.pinHash;
export const checkPin = (pin) => settings.pinHash && hash('mq:' + pin) === settings.pinHash;
export function setPin(pin) { settings.pinHash = pin ? hash('mq:' + pin) : ''; saveSettings(); }
export const isUnlocked = () => unlocked && !currentProfile().kids;
export function unlock(pin) { if (checkPin(pin)) { unlocked = true; return true; } return false; }
export function relock() { unlocked = false; }

/* ---------- Backup ---------- */
export function exportBackup() {
  return JSON.stringify({ app: 'marquee', version: 1, profiles, data: Object.fromEntries(profiles.list.map((p) => [p.id, store.get('mq.p.' + p.id, {})])), settings: { ...settings, source: settings.source ? { ...settings.source, password: undefined } : null } }, null, 2);
}
export function importBackup(json) {
  const j = JSON.parse(json);
  if (j.app !== 'marquee') throw new Error('Not a Marquee backup');
  profiles = j.profiles; saveProfiles();
  for (const [id, d] of Object.entries(j.data || {})) store.set('mq.p.' + id, d);
  const keepSource = settings.source;
  settings = Object.assign(defaultSettings(), j.settings, { source: keepSource || j.settings.source });
  saveSettings(); loadData();
}
