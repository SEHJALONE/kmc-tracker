// Every save to the Apps Script that is not a card edit or a catalog save goes
// through here: it carries the sign-in and reads the answer, so nothing is
// shown as saved unless the server said so.
import { CATALOG_WRITE_URL } from './catalogConfig';
import { sessionParam } from './session';
import { noteSave } from './trackerSheet';

// Marks saves from a site that reads the answer, in the script's save log.
const CLIENT = '2';
// Answers that will be the same however often the request is sent.
const FINAL = ['not-allowed', 'unknown-action', 'empty-submission'];
const NO_CONNECTION = 'No connection. Not saved yet.';
const REFUSALS = {
  unauthorized: 'Your sign-in has expired. Sign in again to send this.',
  'not-allowed': 'Your account may not save this.',
};

// { ok: true } or { ok: false, error, retry }. retry: the same request may well
// succeed later (no connection, a busy server, sign in again).
export async function postSave(fields) {
  let json = null;
  try {
    const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body: new URLSearchParams({ ...fields, ...sessionParam(), client: CLIENT }) });
    json = await res.json();
  } catch { /* no connection, or not an answer */ }
  if (!json?.status) return { ok: false, error: NO_CONNECTION, retry: true };
  if (json.status === 'ok') { noteSave(); return { ok: true }; }
  return { ok: false, error: REFUSALS[json.message] || `Not saved: ${json.message || 'unknown error'}`, retry: !FINAL.includes(json.message) };
}

// For forms that show whatever was thrown.
export async function saveOrThrow(fields) {
  const r = await postSave(fields);
  if (!r.ok) throw new Error(r.error);
}
