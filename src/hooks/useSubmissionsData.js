import { recomputeActual } from '../utils/workTime';
import { properName } from '../utils/names';
import { isTestVin } from '../utils/testData';
import { useState, useEffect, useCallback } from 'react';
import { sessionParam, getSession, onSignIn } from '../data/session';
import { fetchTracker, noteSave } from '../data/trackerSheet';
import { signatureErrorText } from '../data/signature';

// What the server's answers to a card edit mean, in words.
const EDIT_ERRORS = {
  unauthorized: 'Your sign-in has expired. Sign out, sign in again, then retry.',
  'not-your-card': 'Only the person who filed this card, or a supervisor, can change it.',
  'already-approved': 'This card was approved in the meantime, so it can no longer be changed.',
  'not-found': 'This card could not be found. It may have been removed.',
  'would-erase-activities': 'Not saved: this would have deleted the activities already on the card. Reload the page and try again.',
  'would-erase-operators': 'Not saved: this would have deleted the operators already on the card. Reload the page and try again.',
};
// The approval is refused as a whole for these, so the reviewer can try again.
const PIN_ERRORS = ['wrong-pin', 'pin-locked', 'pin-blocked', 'no-signature-pin', 'not-allowed', 'sign-needs-approval'];
async function postCardEdit(fields) {
  // The signed-in session goes with every edit: the server checks who is asking.
  const body = new URLSearchParams({ payload: JSON.stringify({ action: 'updateSubmission', ...fields }), ...sessionParam() });
  try {
    const res = await fetch(SHEETS_URL, { method: 'POST', body });
    let json = null;
    try { json = await res.json(); } catch { /* unreadable reply */ }
    if (!json) return { ok: false, error: 'The server did not answer. Check the connection and try again.' };
    if (json.status === 'ok') noteSave();
    if (json.status !== 'ok') {
      if (PIN_ERRORS.includes(json.message)) return { ok: false, pinProblem: true, error: signatureErrorText(json.message) };
      return { ok: false, error: EDIT_ERRORS[json.message] || json.message || 'unknown error' };
    }
    return { ok: true, signed: !!json.signed };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Reads Travel Card submissions live from NI Travel Tool Data — the sheet-of-
// record every write already targets (see APPS_SCRIPT_CATALOG.md) — instead
// of the old kmc_pending_reviews localStorage cache, so an approval decision
// made on one device is visible everywhere, and a general user's own
// submissions (for the edit-before-approval flow) can be found reliably by
// `submittedBy` instead of only existing in the browser that created them.

export const SHEETS_URL =
  'https://script.google.com/macros/s/AKfycbyHsyDOXkIURCTNrsxl4MbUVhqZxNco0qz1Bl95UePnesSQgnbJlfyIuiy7FkuAOH_q/exec';

// One load reads four sheet tabs, each a call to the website server (counted
// against the Vercel free plan). So every page shares one copy and one timer:
// read every 3 minutes while the tab is in view, on coming back to it (if the
// copy is over a minute old), and a few seconds after a save.
const REFRESH_INTERVAL = 3 * 60 * 1000;
const STALE_AFTER = 60 * 1000;

// Quote-aware CSV → { headers, rows }. Newlines INSIDE quoted cells (a comment
// typed over several lines) stay in their cell — splitting the text on "\n"
// first, as this used to, broke such a row in two and shifted every column.
export function parseCSV(text) {
  const all = [];
  let row = [], cur = '', inQ = false;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur.trim()); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur.trim()); all.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur.trim()); all.push(row); }
  const lines = all.filter(r => r.some(c => c !== ''));
  if (lines.length < 2) return { headers: [], rows: [] };
  return { headers: lines[0].map(h => h.toLowerCase()), rows: lines.slice(1) };
}

// Actual/break minutes under the CURRENT working-time rules (no Sundays, Saturday
// 07:00–13:00), re-derived from the raw clock-in + elapsed minutes so cards filed
// before the rule change line up with new ones. The sheet is never touched, and
// the originally recorded figures stay available as recordedActualTime/-Break.
function timingFor(clockIn, actual, gross, brk, workDays) {
  const w = recomputeActual(clockIn, gross, workDays);
  return {
    actualTime: w ? w.net : actual,
    grossTime: gross,
    breakMinutes: w ? Math.max(0, gross - w.net) : brk,
    recordedActualTime: actual,
    recordedBreakMinutes: brk,
  };
}

function col(headers, row, ...names) {
  const idx = headers.findIndex(h => names.some(n => h === n || h.includes(n)));
  return idx >= 0 ? (row[idx]?.trim() || '') : '';
}

async function fetchTab(tab) {
  const res = await fetchTracker(tab);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${tab}`);
  return parseCSV(await res.text());
}

// Downtime detail per record_id from the "overrun_causes" (one row per cause)
// and "overruns" (corrective action / comments) tabs, in the same shape the
// Travel Card builds in memory, so reports can treat both alike. Soft-fails:
// cards still load without it.
async function fetchDowntimeById() {
  const out = {};
  try {
    const [cCsv, oCsv] = await Promise.all([fetchTab('overrun_causes'), fetchTab('overruns')]);
    cCsv.rows.forEach(r => {
      const id = col(cCsv.headers, r, 'record_id');
      const cause = col(cCsv.headers, r, 'cause');
      if (!id || !cause) return;
      const d = (out[id] ||= { selMs: [], subCauses: {}, causeTimes: {}, customCauses: [] });
      d.selMs.push(cause);
      const detail = col(cCsv.headers, r, 'detail');
      if (detail) d.subCauses[cause] = detail;
      const mins = col(cCsv.headers, r, 'delay_min');
      if (mins !== '') d.causeTimes[cause] = Number(mins);
      if (col(cCsv.headers, r, 'is_custom') === 'YES') d.customCauses.push(cause);
    });
    oCsv.rows.forEach(r => {
      const id = col(oCsv.headers, r, 'record_id');
      if (!id) return;
      const d = (out[id] ||= { selMs: [], subCauses: {}, causeTimes: {}, customCauses: [] });
      d.correctiveAction = col(oCsv.headers, r, 'corrective_action');
      d.comments = col(oCsv.headers, r, 'comments');
      // Root-cause analysis columns (written by the Apps Script from 2026-09-29).
      d.rcaMethod = col(oCsv.headers, r, 'rca_method');
      d.category = col(oCsv.headers, r, 'category');
      ['why_1', 'why_2', 'why_3', 'why_4', 'why_5'].forEach((h, i) => { d[`why${i + 1}`] = col(oCsv.headers, r, h); });
      d.preventiveAction = col(oCsv.headers, r, 'preventive_action');
      d.attachmentName = col(oCsv.headers, r, 'evidence_file');
      if (!d.selMs.length) d.selMs = col(oCsv.headers, r, 'root_causes').split(',').map(s => s.trim()).filter(Boolean);
    });
  } catch (e) {
    console.warn('KMC useSubmissionsData: downtime detail unavailable.', e.message);
  }
  return out;
}

// Every Travel Card submission in the sheet, with its activities, consumables,
// operators (and, with { withDowntime: true }, downtime causes) attached.
export async function fetchSubmissions({ withDowntime = false } = {}) {
  const [subCsv, actCsv, resCsv, opCsv, downtimeById] = await Promise.all([
    fetchTab('submissions'), fetchTab('activities'), fetchTab('resources'), fetchTab('operators'),
    withDowntime ? fetchDowntimeById() : Promise.resolve({}),
  ]);

  const activitiesById = {};
  actCsv.rows.forEach(r => {
    const id = col(actCsv.headers, r, 'record_id');
    if (!id) return;
    const activity = col(actCsv.headers, r, 'activity');
    const status = col(actCsv.headers, r, 'status') || 'not_set';
    const isAdded = col(actCsv.headers, r, 'is_added') === 'YES';
    (activitiesById[id] ||= { statuses: {}, added: [], times: {} });
    activitiesById[id].statuses[activity] = status;
    const mins = Number(col(actCsv.headers, r, 'time_min'));
    if (Number.isFinite(mins) && mins > 0) activitiesById[id].times[activity] = mins;
    if (isAdded) activitiesById[id].added.push(activity);
  });

  const resourcesById = {};
  resCsv.rows.forEach(r => {
    const id = col(resCsv.headers, r, 'record_id');
    if (!id) return;
    const name = col(resCsv.headers, r, 'resource_name');
    const qty = col(resCsv.headers, r, 'quantity');
    const isOther = col(resCsv.headers, r, 'is_other') === 'YES';
    (resourcesById[id] ||= { used: {}, other: [] });
    if (isOther) resourcesById[id].other.push({ name, qty });
    else resourcesById[id].used[name] = qty;
  });

  const operatorsById = {};
  opCsv.rows.forEach(r => {
    const id = col(opCsv.headers, r, 'record_id');
    if (!id) return;
    const name = properName(col(opCsv.headers, r, 'operator_name'));
    (operatorsById[id] ||= []).push(name);
  });

  const parsed = subCsv.rows.map(r => {
    const id = col(subCsv.headers, r, 'record_id');
    if (!id) return null;
    // Test cards and blank rows (no VIN and no station) are not production data.
    const vin = col(subCsv.headers, r, 'vin');
    if (isTestVin(vin) || (!vin && !col(subCsv.headers, r, 'station_code'))) return null;
    let unexpectedDelay = null;
    const rawDelay = col(subCsv.headers, r, 'unexpected_delay');
    if (rawDelay) { try { unexpectedDelay = JSON.parse(rawDelay); } catch { /* ignore */ } }
    // Hours worked on each day, for cards that ran over several days.
    let workDays = null;
    const rawDays = col(subCsv.headers, r, 'work_days');
    if (rawDays) { try { workDays = JSON.parse(rawDays); } catch { /* ignore */ } }
    return {
      id,
      recordId: id,
      timestamp: col(subCsv.headers, r, 'timestamp'),
      busModel: col(subCsv.headers, r, 'bus_model'),
      project: col(subCsv.headers, r, 'project'),
      vin,
      line: col(subCsv.headers, r, 'production_line'),
      station: col(subCsv.headers, r, 'station'),
      stationCode: col(subCsv.headers, r, 'station_code'),
      hseResources: col(subCsv.headers, r, 'hse_resources'),
      clockIn: col(subCsv.headers, r, 'clock_in'),
      clockOut: col(subCsv.headers, r, 'clock_out'),
      ...timingFor(
        col(subCsv.headers, r, 'clock_in'),
        Number(col(subCsv.headers, r, 'actual_time_min')) || 0,
        Number(col(subCsv.headers, r, 'gross_time_min')) || 0,
        Number(col(subCsv.headers, r, 'break_min')) || 0,
        workDays,
      ),
      workDays,
      designedTime: Number(col(subCsv.headers, r, 'designed_time_min')) || 0,
      hasOverrun: col(subCsv.headers, r, 'has_overrun') === 'YES',
      ohsIssue: col(subCsv.headers, r, 'ohs_issue') || null,
      wasteGenerated: col(subCsv.headers, r, 'waste_generated'),
      reviewer: properName(col(subCsv.headers, r, 'reviewer')) || null,
      approvalStatus: col(subCsv.headers, r, 'approval_status') || 'pending_review',
      reviewDate: col(subCsv.headers, r, 'review_date') || null,
      reviewComments: col(subCsv.headers, r, 'review_comments') || null,
      generalComments: col(subCsv.headers, r, 'general_comments') || null,
      unexpectedDelay,
      submittedBy: properName(col(subCsv.headers, r, 'submitted_by')) || null,
      activityStatuses: activitiesById[id]?.statuses || {},
      addedActivities: activitiesById[id]?.added || [],
      activityTimes: activitiesById[id]?.times || {},
      resourcesUsed: resourcesById[id]?.used || {},
      otherResources: resourcesById[id]?.other || [],
      operators: operatorsById[id] || [],
      hasDowntime: col(subCsv.headers, r, 'has_overrun') === 'YES',
      downtime: downtimeById[id] || null,
    };
  }).filter(Boolean);
  return parsed;
}

let shared = { submissions: [], loading: true, error: null, lastFetched: null };
const watchers = new Set();
let inflight = null;
let pages = 0;
let timer = null;
let stopSignIn = null;
const publishShared = next => { shared = { ...shared, ...next }; watchers.forEach(fn => fn(shared)); };

// One read at a time for every page; a second caller waits for the same one.
function loadShared() {
  if (!getSession()) return Promise.resolve();   // nothing to read until someone signs in
  if (inflight) return inflight;
  inflight = fetchSubmissions()
    .then(parsed => publishShared({ submissions: parsed, lastFetched: new Date(), error: null, loading: false }))
    .catch(e => {
      console.warn('KMC useSubmissionsData: fetch failed.', e.message);
      publishShared({ error: 'Could not load submissions.', loading: false });
    })
    .finally(() => { inflight = null; });
  return inflight;
}
const isStale = () => !shared.lastFetched || Date.now() - shared.lastFetched.getTime() > STALE_AFTER;
const onTabBack = () => { if (document.visibilityState === 'visible' && isStale()) loadShared(); };

function join() {
  if (pages++ > 0) return;
  timer = setInterval(() => { if (document.visibilityState === 'visible') loadShared(); }, REFRESH_INTERVAL);
  document.addEventListener('visibilitychange', onTabBack);
  stopSignIn = onSignIn(loadShared);
}
function leave() {
  if (--pages > 0) return;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onTabBack);
  stopSignIn?.();
}

export function resetSubmissionsForTests() {
  shared = { submissions: [], loading: true, error: null, lastFetched: null };
  inflight = null;
}

export function useSubmissionsData() {
  const [state, setState] = useState(shared);
  const { submissions, loading, error, lastFetched } = state;
  const fetchData = useCallback(() => loadShared(), []);

  useEffect(() => {
    watchers.add(setState);
    join();
    setState(shared);
    // A page opening reads only when the shared copy is old.
    if (isStale()) loadShared();
    return () => { watchers.delete(setState); leave(); };
  }, []);

  // Supervisor review decision - approve/deny/etc. Only patches review fields.
  const reviewSubmission = useCallback(async ({ recordId, reviewer, approvalStatus, reviewDate, reviewComments, signPin }) => {
    const r = await postCardEdit({ recordId, reviewOnly: true, reviewer, approvalStatus, reviewDate, reviewComments, ...(signPin ? { signPin } : {}) });
    setTimeout(fetchData, 3000);
    return r;
  }, [fetchData]);

  // Supervisor approving and correcting a card in one go (VIN, times,
  // activities…). `changes` is the full card in the shape editSubmission
  // sends; the review fields ride along on the same call.
  const reviewAndEditSubmission = useCallback(async ({ changes, review }) => {
    const r = await postCardEdit({ _fullEdit: true, ...changes, ...review });
    setTimeout(fetchData, 3000);
    return r;
  }, [fetchData]);

  // Someone editing their own card before it is approved - full field set.
  const editSubmission = useCallback(async (data) => {
    const r = await postCardEdit({ requireStillPending: true, _fullEdit: true, ...data });
    setTimeout(fetchData, 3000);
    return r;
  }, [fetchData]);

  return { submissions, loading, error, lastFetched, refresh: fetchData, reviewSubmission, reviewAndEditSubmission, editSubmission };
}
