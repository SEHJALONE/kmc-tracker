// Projects tracked unit by unit (chargers by CIN, cabinets by serial), on
// their own lines, apart from the buses.
//
// The process (lines, stations, standard minutes, activities) and the list of
// unit IDs live in the catalog's projectProcesses, with `independent: true`
// (see projectProcess.js). Work on a unit is an ordinary Start/End task in
// travel_tasks: job_order_id "PU:<project ID>", vin = the unit ID, and the
// station and line of the project's process. The server returns those runs
// with the job-order data (jobRuns_), so no new sheet is needed.
//
// Everything here is worked out from the process and the runs; nothing else is
// stored.

import { workingMinutes } from '../utils/workTime.js';

export const UNIT_JOB_PREFIX = 'PU:';
export const unitJobId = projectId => `${UNIT_JOB_PREFIX}${String(projectId || '').toUpperCase()}`.slice(0, 40);
export const isUnitRun = r => String(r?.jobOrderId || '').startsWith(UNIT_JOB_PREFIX);
export const unitProjectOf = r => (isUnitRun(r) ? String(r.jobOrderId).slice(UNIT_JOB_PREFIX.length) : '');

// A Travel Card for a project unit carries the project as "PU:<id> · <name>".
export const isUnitCardProject = project => String(project || '').startsWith(UNIT_JOB_PREFIX);
export const unitCardProject = (proc) => `${unitJobId(proc?.id)} · ${String(proc?.name || '').trim()}`.slice(0, 160);
export const unitCardProjectId = project => (isUnitCardProject(project) ? String(project).slice(UNIT_JOB_PREFIX.length).split(' · ')[0].trim() : '');
// How a unit card's project reads on screen: the name, without the prefix.
export const unitCardLabel = project => (isUnitCardProject(project) ? String(project).split(' · ').slice(1).join(' · ') || unitCardProjectId(project) : String(project || ''));

// Filed cards for project units, read as closed runs, so the dashboard counts
// work that was filled in after the fact (legacy) as well as timed work.
// Runs closed without a card (before cards were needed) still count, unless a
// card covers the same unit and station.
export function runsWithCards(runs = [], cards = []) {
  const fromCards = (cards || []).filter(c => isUnitCardProject(c.project)).map(c => ({
    id: `card:${c.recordId}`, jobOrderId: unitJobId(unitCardProjectId(c.project)), status: 'closed',
    vin: c.vin, line: c.line, stationCode: c.stationCode, station: c.station,
    startedAt: c.clockIn, closedAt: c.clockOut, ownerName: c.submittedBy || (c.operators || [])[0] || '',
    designedMin: Number(c.designedTime) || 0, approvalStatus: c.approvalStatus || 'pending_review', recordId: c.recordId, card: true,
  }));
  const covered = new Set(fromCards.map(r => `${r.jobOrderId}|${up(r.vin)}|${up(r.stationCode)}`));
  const keep = (runs || []).filter(r => r.status === 'open' || !isUnitRun(r) || !covered.has(`${r.jobOrderId}|${up(r.vin)}|${up(r.stationCode)}`));
  return [...keep, ...fromCards];
}

const up = v => String(v == null ? '' : v).trim().toUpperCase();
const toDate = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d : null; };
const netMin = (a, b) => { const s = toDate(a), e = toDate(b); return s && e ? workingMinutes(s, e).net : 0; };
const round1 = n => Math.round(n * 10) / 10;

// Every station of the process in order, with its line.
export function flatStations(proc) {
  const out = [];
  for (const l of proc?.lines || []) for (const s of l.stations || []) out.push({ ...s, line: l.line, minutes: Number(s.minutes) || 0 });
  return out;
}

// The runs of one project (not discarded).
export function projectRuns(proc, runs = []) {
  const job = unitJobId(proc?.id);
  return (runs || []).filter(r => r && r.jobOrderId === job && r.status !== 'discarded');
}

const matches = (r, st) => up(r.stationCode) === up(st.code) && (!r.line || !st.line || up(r.line) === up(st.line) || !r.line.trim());

// Runs at a station that is on the process (a removed station drops out).
export function onProcess(proc, runs = []) {
  const flat = flatStations(proc);
  return (runs || []).filter(r => flat.some(st => matches(r, st)));
}

// One unit on the process.
//   stations  each with state running | done | waiting, its runs, actual minutes
//             (closed runs, working time) and how many times it was closed
//             (more than once = reworked)
//   state     done | running | between (started, nothing running) | waiting
//   pct       share of the work done: by standard minutes when the stations
//             have them, else by station count
//   at        the station running now, else the next one to do (null when done)
export function unitTrack(proc, unit, runs = [], now = Date.now()) {
  const id = up(typeof unit === 'string' ? unit : unit?.id);
  const mine = (runs || []).filter(r => up(r.vin) === id);
  const flat = flatStations(proc);
  const stations = flat.map(st => {
    const here = mine.filter(r => matches(r, st));
    const closed = here.filter(r => r.status === 'closed');
    const open = here.filter(r => r.status === 'open');
    const actual = closed.reduce((n, r) => n + netMin(r.startedAt, r.closedAt), 0);
    const running = open.reduce((n, r) => n + netMin(r.startedAt, new Date(now).toISOString()), 0);
    return {
      ...st, runs: here, open, closedCount: closed.length,
      state: open.length ? 'running' : closed.length ? 'done' : 'waiting',
      actual: Math.round(actual), running: Math.round(running),
    };
  });
  const totalStd = flat.reduce((n, s) => n + s.minutes, 0);
  const doneList = stations.filter(s => s.state === 'done');
  const done = doneList.length;
  const pct = !flat.length ? 0 : totalStd > 0
    ? Math.round((doneList.reduce((n, s) => n + s.minutes, 0) / totalStd) * 100)
    : Math.round((done / flat.length) * 100);
  const runningIdx = stations.findIndex(s => s.state === 'running');
  const nextIdx = stations.findIndex(s => s.state === 'waiting');
  let state = 'waiting';
  if (flat.length && done === flat.length) state = 'done';
  else if (runningIdx > -1) state = 'running';
  else if (mine.length) state = 'between';
  const atIdx = runningIdx > -1 ? runningIdx : state === 'done' ? -1 : nextIdx;
  const starts = mine.map(r => r.startedAt).filter(Boolean).sort();
  const ends = mine.filter(r => r.status === 'closed').map(r => r.closedAt).filter(Boolean).sort();
  const startedAt = starts[0] || '';
  const finishedAt = state === 'done' ? ends[ends.length - 1] || '' : '';
  return {
    id, variant: unit?.variant || '', serial: unit?.serial || '', stations, state, done, total: flat.length, pct,
    at: atIdx > -1 ? { code: stations[atIdx].code, name: stations[atIdx].name, line: stations[atIdx].line, running: stations[atIdx].state === 'running' } : null,
    startedAt, finishedAt,
    leadMin: startedAt && finishedAt ? Math.round(netMin(startedAt, finishedAt)) : 0,
    actualMin: stations.reduce((n, s) => n + s.actual, 0),
    stdDoneMin: doneList.reduce((n, s) => n + s.minutes, 0),
    reworked: stations.filter(s => s.closedCount > 1).map(s => s.code),
    open: mine.filter(r => r.status === 'open'),
    lastAt: [...starts, ...ends].sort().pop() || '',
  };
}

export const UNIT_STATES = {
  running: ['Working now', '#10b981'], between: ['Waiting for the next station', '#f59e0b'],
  waiting: ['Not started', '#64748b'], done: ['Finished', '#2563eb'],
};

// The whole project: every unit, then the figures for the dashboard.
// Units that have runs but are not on the list are added at the end
// (`unlisted`), so no work goes missing.
export function projectUnitsSummary(proc, allRuns = [], now = Date.now()) {
  // Work at a station since removed from the process no longer shows.
  const runs = onProcess(proc, projectRuns(proc, allRuns));
  const listed = new Set((proc?.units || []).map(u => up(u.id)));
  const extra = [...new Set(runs.map(r => up(r.vin)).filter(v => v && !listed.has(v)))].map(id => ({ id, unlisted: true }));
  const units = [...(proc?.units || []), ...extra].map(u => ({ ...unitTrack(proc, u, runs, now), unlisted: !!u.unlisted }));
  const flat = flatStations(proc);
  const count = s => units.filter(u => u.state === s).length;
  const totalStd = flat.reduce((n, s) => n + s.minutes, 0);

  // Per station: how many units are done, working, queued in front of it;
  // average actual time against the standard.
  const stations = flat.map((st, i) => {
    const rows = units.map(u => u.stations[i]);
    const closedRuns = rows.flatMap(r => r.runs.filter(x => x.status === 'closed'));
    const times = rows.filter(r => r.state === 'done' && r.actual > 0).map(r => r.actual / Math.max(1, r.closedCount));
    const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
    return {
      ...st,
      done: rows.filter(r => r.state === 'done').length,
      running: rows.filter(r => r.state === 'running').length,
      queued: units.filter(u => u.state === 'between' && u.at && u.at.code === st.code && u.at.line === st.line).length,
      avgActual: Math.round(avg), runs: closedRuns.length,
      overStd: st.minutes ? times.filter(t => t > st.minutes).length : 0,
      ratio: st.minutes && avg ? round1(avg / st.minutes) : 0,
    };
  });

  const timed = units.flatMap(u => u.stations.filter(s => s.state === 'done' && s.minutes > 0 && s.actual > 0));
  const earned = timed.reduce((n, s) => n + s.minutes * s.closedCount, 0);
  const spent = timed.reduce((n, s) => n + s.actual, 0);
  const finished = units.filter(u => u.state === 'done');
  const leads = finished.map(u => u.leadMin).filter(n => n > 0);
  const day = 86400000;
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const perDay = Array.from({ length: 14 }, (_, k) => {
    const from = today.getTime() - (13 - k) * day;
    const d = new Date(from);
    return {
      label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
      value: finished.filter(u => { const t = toDate(u.finishedAt)?.getTime() || 0; return t >= from && t < from + day; }).length,
    };
  });
  const week = now - 7 * day;
  const bottleneck = [...stations].filter(s => s.queued + s.running > 0).sort((a, b) => (b.queued + b.running) - (a.queued + a.running))[0] || null;
  const slowest = [...stations].filter(s => s.ratio > 0).sort((a, b) => b.ratio - a.ratio)[0] || null;

  return {
    units, stations, runs,
    total: units.length, done: count('done'), running: count('running'), between: count('between'), waiting: count('waiting'),
    pct: units.length ? Math.round(units.reduce((n, u) => n + u.pct, 0) / units.length) : 0,
    stdPerUnit: totalStd,
    stdTotalHours: round1((totalStd * units.length) / 60),
    stdEarnedHours: round1(units.reduce((n, u) => n + u.stdDoneMin, 0) / 60),
    actualHours: round1(units.reduce((n, u) => n + u.actualMin, 0) / 60),
    efficiency: spent > 0 ? Math.round((earned / spent) * 100) : null,
    avgLeadMin: leads.length ? Math.round(leads.reduce((a, b) => a + b, 0) / leads.length) : 0,
    finishedWeek: finished.filter(u => (toDate(u.finishedAt)?.getTime() || 0) >= week).length,
    reworked: units.filter(u => u.reworked.length).length,
    perDay, bottleneck, slowest,
    openRuns: runs.filter(r => r.status === 'open'),
    lastAt: units.map(u => u.lastAt).filter(Boolean).sort().pop() || '',
  };
}

// The station a unit should go to next (the first not done), for the Start form.
export function nextStationFor(proc, unitId, runs = []) {
  const t = unitTrack(proc, { id: unitId }, projectRuns(proc, runs));
  return t.at;
}

// Units read from a CSV or pasted text: one per line, "ID" or "ID, variant[, serial]".
// A heading row (ID / CIN / SERIAL...) is skipped.
export function parseUnitList(text) {
  const rows = String(text || '').split(/\r?\n/).map(l => l.split(/[,;\t]/).map(c => c.trim().replace(/^"|"$/g, ''))).filter(r => r[0]);
  if (rows.length && /^(id|unit|unit id|cin|vin|serial|serial number|sn)$/i.test(rows[0][0])) rows.shift();
  return rows.map(r => ({ id: r[0], variant: r[1] || '', serial: r[2] || '' }));
}
