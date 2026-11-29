// "My extras" at a station: activities a person added themselves (not on the
// station's list) are offered to them again, as optional, the next time they
// work at that station.
//
// Two sources, merged:
//  - what they filed before (the card's added activities in the sheet), so it
//    follows the person to any device;
//  - what they typed on this device, so it is there at once, filed or not.
// Removing a suggestion hides it on this device.

const PREFIX = 'kmc_my_acts:';

export const stationKey = c => String(c || '').trim().toUpperCase().replace(/\s+/g, '-');
const same = name => String(name || '').trim().toLowerCase();
// Cut-list parts on job orders ("#16 · Column · ×2") are also stored as added
// activities; they belong to one job, not to the person's routine.
const isCutListPart = name => /^#\S* · /.test(name);

function currentUser() {
  try { return localStorage.getItem('kmc_username') || ''; } catch { return ''; }
}
function read(user) {
  try { return JSON.parse(localStorage.getItem(PREFIX + user)) || {}; } catch { return {}; }
}
function write(user, data) {
  try { localStorage.setItem(PREFIX + user, JSON.stringify(data)); } catch { /* storage full or blocked */ }
}

function change(code, name, apply) {
  const user = currentUser(), key = stationKey(code), n = String(name || '').trim();
  if (!user || !key || !n) return;
  const data = read(user);
  const slot = data[key] || { added: [], hidden: [] };
  const without = list => (list || []).filter(x => same(x) !== same(n));
  data[key] = apply(slot, without, n);
  write(user, data);
}

export const rememberActivity = (code, name) =>
  change(code, name, (slot, without, n) => ({ added: [...without(slot.added), n], hidden: without(slot.hidden) }));

export const forgetActivity = (code, name) =>
  change(code, name, (slot, without, n) => ({ added: without(slot.added), hidden: [...without(slot.hidden), n] }));

// Added activities from this person's filed cards at the station.
export function filedActivities(submissions, fullName, code) {
  const me = same(fullName), key = stationKey(code);
  if (!me || !key) return [];
  return (submissions || [])
    .filter(s => same(s.submittedBy) === me && stationKey(s.stationCode) === key)
    .flatMap(s => s.addedActivities || []);
}

// What to offer: everything of theirs for this station that is not already on
// the station's list or on the card, without duplicates.
export function myStationActivities({ submissions = [], fullName = '', code, exclude = [] }) {
  const user = currentUser(), key = stationKey(code);
  if (!key) return [];
  const slot = (user && read(user)[key]) || {};
  const skip = new Set([...exclude, ...(slot.hidden || [])].map(same));
  const out = [];
  for (const raw of [...(slot.added || []), ...filedActivities(submissions, fullName, code)]) {
    const n = String(raw || '').trim();
    if (!n || isCutListPart(n) || skip.has(same(n))) continue;
    skip.add(same(n));
    out.push(n);
  }
  return out;
}
