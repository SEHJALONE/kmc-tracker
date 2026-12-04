// GET /api/sheet?tab=<name>[&fresh=1] — one tab of the tracker sheet as CSV, for
// a signed-in tracker user (header x-kmc-session). tab=departments is open and
// returns only the department list, for the Request Access form.
import { hasCredentials, readTabs, toCsv } from './_lib/google.js';
import { userFor } from './_lib/session.js';
import { CARD_TABS, canRead, isListed } from './_lib/access.js';

const KEEP = 30_000;       // a copy this young is served again
const FRESH_MIN = 2_000;   // "fresh" does not ask Google more often than this
const copies = new Map();  // tab -> { rows, at }
const reading = new Map(); // batch -> { promise, at }

function readBatch(batch, fresh) {
  const key = batch.join('|');
  const running = reading.get(key);
  if (running && (!fresh || Date.now() - running.at < FRESH_MIN)) return running.promise;
  const at = Date.now();
  const promise = readTabs(batch)
    .then(result => { for (const t of batch) copies.set(t, { rows: result[t], at }); })
    .finally(() => { if (reading.get(key)?.promise === promise) reading.delete(key); });
  reading.set(key, { promise, at });
  return promise;
}

async function rowsOf(tab, fresh) {
  const copy = copies.get(tab);
  if (copy && Date.now() - copy.at < (fresh ? FRESH_MIN : KEEP)) return copy.rows;
  try {
    // The card screens need all the card tabs at once; one request covers them.
    await readBatch(CARD_TABS.includes(tab) ? CARD_TABS : [tab], fresh);
  } catch (err) {
    if (copy) return copy.rows;   // the last good copy beats an error
    throw err;
  }
  return copies.get(tab).rows;
}

function departmentsIn(rows) {
  const chunks = rows.slice(1)
    .map(([key, value]) => ({ m: /^catalog(?:\.(\d+))?$/.exec(String(key || '').trim().toLowerCase()), value: value || '' }))
    .filter(c => c.m)
    .sort((a, b) => Number(a.m[1] || 0) - Number(b.m[1] || 0));
  try {
    const list = JSON.parse(chunks.map(c => c.value).join('')).departments;
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}

export default async function handler(req, res) {
  const send = (status, type, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  };
  const fail = (status, error) => send(status, 'application/json; charset=utf-8', JSON.stringify({ error }));

  const query = new URL(req.url, 'http://local').searchParams;
  const tab = query.get('tab') || '';
  const open = tab === 'departments';
  if (!open && !isListed(tab)) return fail(400, 'unknown-tab');

  if (!open) {
    const token = req.headers['x-kmc-session'];
    if (!token) return fail(401, 'sign-in');
    let user;
    try { user = await userFor(token); } catch { return fail(503, 'check-unavailable'); }
    if (!user) return fail(401, 'sign-in');
    if (!canRead(user, tab)) return fail(403, 'not-allowed');
  }
  if (!hasCredentials()) return fail(503, 'not-set-up');

  let rows;
  try {
    rows = await rowsOf(open ? 'Catalog' : tab, !open && query.get('fresh') === '1');
  } catch (err) {
    console.error(err.message);
    return fail(502, 'sheet-unavailable');
  }
  if (open) return send(200, 'application/json; charset=utf-8', JSON.stringify({ departments: departmentsIn(rows) }));
  return send(200, 'text/csv; charset=utf-8', toCsv(rows));
}

export function resetCopiesForTests() { copies.clear(); reading.clear(); }
