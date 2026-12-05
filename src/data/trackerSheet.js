// The one place the site reads the tracker sheet. A signed-in read goes to the
// website server (/api/sheet), which answers with CSV in the same shape as the
// sheet's own feeds. While the sheet is still shared by link, a server that
// cannot answer is covered by the old public read.
import { getSession } from './session';

const SHEET_ID = '1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es';
const SUBMISSIONS_GID = '781152338';   // the "submissions" tab
const FRESH_FOR = 60_000;              // after a save, ask for a fresh copy this long

let freshUntil = 0;
const listeners = new Set();
const tell = (kind, why = '') => listeners.forEach(fn => fn(kind, why));

export function noteSave() { freshUntil = Date.now() + FRESH_FOR; }

// fn('sign-in' | 'fallback', why): why is the server's error word, when it gave one.
// Returns the way to stop listening.
export function onSheetNotice(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const answer = (status, body = '') => ({ ok: status < 400, status, text: async () => body });

// gviz guesses how many heading rows a tab has unless told (headers=1), and it
// blanks text in columns it takes to be numbers, so the card list comes from
// the literal export.
export async function fetchPublic(tab) {
  const t = Date.now();
  if (tab === 'submissions') {
    try {
      const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SUBMISSIONS_GID}&t=${t}`);
      const text = res.ok ? await res.text() : '';
      if (text.slice(0, 500).toLowerCase().includes('record_id')) return answer(200, text);
    } catch { /* try the other feed */ }
  }
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(tab)}&t=${t}`);
  if (!res.ok) return res;
  // A web page instead of CSV is a refusal, whatever its status says.
  const text = await res.text();
  return text.trimStart().startsWith('<') ? answer(502) : answer(200, text);
}

// A Response-like { ok, status, text() } for one tab.
export async function fetchTracker(tab, { fresh = false } = {}) {
  const session = getSession();
  if (!session) return answer(401);
  let res = null;
  try {
    const again = fresh || Date.now() < freshUntil ? '&fresh=1' : '';
    res = await fetch(`/api/sheet?tab=${encodeURIComponent(tab)}${again}`, { headers: { 'x-kmc-session': session }, cache: 'no-store' });
  } catch { /* no connection to the server */ }
  if (res && res.status === 401) tell('sign-in');
  if (res && res.status !== 404 && res.status < 500) return res;
  let why = '';
  try { why = JSON.parse(await res.text()).error || ''; } catch { /* no reason given */ }
  tell('fallback', why);
  return fetchPublic(tab);
}

export function resetTrackerSheetForTests() { freshUntil = 0; }
