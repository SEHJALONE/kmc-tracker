// The staff list (Production and Product Development), kept in the private
// spreadsheet by tools/mail-relay/Staff.gs. Names never live in this code: the
// repository is public. Used to suggest names on the Travel Card, to put old
// spellings right, and to find the cards one person worked on.
import { useEffect, useState } from 'react';
import { CATALOG_WRITE_URL } from './catalogConfig';
import { getSession, onSignIn, sessionParam } from './session';
import { properName } from '../utils/names';

export const STAFF_NOT_DEPLOYED = 'The staff list is not switched on yet. The system administrator needs to deploy the new Apps Script (Staff file).';

export async function staffCall(action, fields = {}) {
  if (!getSession()) return { ok: false, error: 'Your sign-in has expired. Sign in again, then retry.' };
  const form = { action, ...sessionParam() };
  for (const [k, v] of Object.entries(fields)) form[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  let json;
  try {
    json = await (await fetch(CATALOG_WRITE_URL, { method: 'POST', body: new URLSearchParams(form) })).json();
  } catch {
    return { ok: false, error: 'No connection. Nothing was saved: try again.' };
  }
  if (json?.status === 'ok') return { ok: true, ...json };
  if (json?.message === 'unauthorized') return { ok: false, error: 'Your sign-in has expired. Sign in again, then retry.' };
  if (json?.message === 'not-allowed') return { ok: false, error: 'Your account may not do this.' };
  // A script without Staff.gs does not know the action and fails oddly.
  if (action === 'staffList') return { ok: false, error: STAFF_NOT_DEPLOYED };
  return { ok: false, error: json?.message || 'Not saved.' };
}

// ---- matching ---------------------------------------------------------------
// Same rules as staffNorm_ / staffKey_ in Staff.gs.
export const normName = s => String(s ?? '').toLowerCase().replace(/\beng\.?\s+/g, '').replace(/[^a-z\s-]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
export const nameKey = s => normName(s).split(' ').filter(Boolean).sort().join(' ');

function ratio(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

// How well a typed name fits a listed one, 0..1. Every typed word must find a
// close word in the listed name (order free); a one-letter word ("W") counts
// as an initial. A missing middle name costs a little.
export function nameScore(typed, listed) {
  const a = normName(typed).split(' ').filter(Boolean);
  const b = normName(listed).split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  const words = a.map(t => Math.max(...b.map(u => (t.length === 1 ? (u[0] === t ? 0.9 : 0) : ratio(t, u)))));
  const full = a.filter(t => t.length > 1).length;
  if (!full) return 0;
  return Math.min(...words) * 0.5 + (words.reduce((x, y) => x + y, 0) / words.length) * 0.5 - 0.03 * Math.max(0, b.length - a.length);
}

// The list's spelling for a name typed or filed some other way: an exact
// match of the name or one of its spellings (word order free), else null.
export function canonicalName(name, staff = []) {
  const k = nameKey(name);
  if (!k) return null;
  const hits = staff.filter(p => [p.name, ...(p.aliases || [])].some(n => nameKey(n) === k));
  return hits.length === 1 ? hits[0].name : null;
}

// The best listed person for a name nobody matched exactly, when one clearly
// fits: { name, score } or null. Two people fitting about equally well is no
// answer ("Juma" when there are two people called Juma).
export function suggestName(name, staff = [], { min = 0.85 } = {}) {
  if (normName(name).split(' ').filter(w => w.length > 1).length < 2) return null;   // a first name alone is too little
  const ranked = staff
    .map(p => ({ name: p.name, score: Math.max(...[p.name, ...(p.aliases || [])].map(n => nameScore(name, n))) }))
    .sort((x, y) => y.score - x.score);
  const [best, next] = ranked;
  if (!best || best.score < min) return null;
  if (next && best.score - next.score < 0.08) return null;
  return best;
}

// Tidy a name typed on a card: the list's spelling when it is clearly that
// person, otherwise what was typed (until they are on the list).
export const tidyName = (name, staff = []) => canonicalName(name, staff) || suggestName(name, staff)?.name || properName(String(name).trim());

// The listed person a filed name belongs to, or null.
export function personOf(name, staff = []) {
  const n = canonicalName(name, staff);
  return n ? staff.find(p => p.name === n) || null : null;
}

// Every spelling that means this person on a card: listed name, other
// spellings, and the full name on their account.
export function spellingsOf(person, accountName = '') {
  return [...new Set([person?.name, ...(person?.aliases || []), accountName].filter(Boolean).map(nameKey))];
}

// ---- new names join the list --------------------------------------------------
// Names typed on a card that are nobody on the list are added to it (as
// "Added from a card"), so the next person is offered them. Never waits and
// never fails loudly: the card is filed either way. An administrator can
// merge an added name into someone's other spellings, or remove it.
export async function addStaffNames(names = []) {
  try {
    const r = await loadStaff();
    const staff = r.ok ? r.staff || [] : [];
    const fresh = [...new Set((names || []).map(n => String(n || '').replace(/\s+/g, ' ').trim())
      .filter(n => normName(n).split(' ').filter(w => w.length > 1).length >= 2)   // a full name, not "Juma"
      .filter(n => !canonicalName(n, staff) && !suggestName(n, staff)))];
    if (!fresh.length) return;
    const res = await staffCall('staffAddNames', { names: fresh });
    if (res.ok && res.added) loadStaff({ fresh: true });
  } catch { /* the list catches up next time */ }
}

// ---- loading ----------------------------------------------------------------
let cache = null;   // { at, promise }
export function loadStaff({ fresh = false } = {}) {
  if (fresh || !cache || Date.now() - cache.at > 10 * 60000) {
    cache = { at: Date.now(), promise: staffCall('staffList').then(r => { if (!r.ok) cache = null; return r; }) };
  }
  return cache.promise;
}

export function useStaff() {
  const [state, setState] = useState({ staff: [], accounts: [], loading: true, error: '' });
  useEffect(() => {
    let alive = true;
    const load = fresh => loadStaff({ fresh }).then(r => {
      if (alive) setState(r.ok ? { staff: r.staff || [], accounts: r.accounts || [], loading: false, error: '' } : { staff: [], accounts: [], loading: false, error: r.error });
    });
    load(false);
    const stop = onSignIn(() => load(true));
    return () => { alive = false; stop(); };
  }, []);
  return state;
}
