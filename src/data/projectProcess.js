// Other projects: how each one is built, and where it is now.
//
// A project's process is set up in Other Projects, Projects by an admin: its
// ID and name, the lines that work on it (Machine Shop, Paint Shop, Parts
// Making) in the order the work flows, the stations on each line in order, and
// a small picture for its card. It is stored in the shared catalog JSON under
// `projectProcesses` (saveCatalog_ stores the whole JSON, so no script change):
//
//   projectProcesses: {
//     "PRJ-001": { id, name, client, description,
//                  lines: [ { line: "Machine Shop", stations: [ { code, name } ] } ],
//                  image: "data:image/webp;base64,...", updatedBy, updatedAt } }
//
// The project ID is also kept in the job-order register (saveOtherProjects_),
// which is what the server checks when a job order is filed under it.
//
// Progress comes from the job-order runs: every Start/End run on a job order of
// the project, at a station of the process, moves the project there, the way a
// bus moves along the Bus Tracker.

import { JO_LINES, jobLine, jobProgress } from './jobOrders.js';

export const PROJECT_ID_RE = /^[A-Z0-9][A-Z0-9._/-]*$/;   // same rule as saveOtherProjects_
// The catalog is read by every page load, so a picture is kept small: about
// 45 KB as a data URL (one catalog row holds 45,000 characters).
export const PROJECT_IMAGE_MAX = 45000;
export const PROJECT_IMAGE_BOX = { width: 360, height: 220 };

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const sameCode = (a, b) => clip(a, 40).toUpperCase() === clip(b, 40).toUpperCase();

// A station: its code and name, and for a project tracked unit by unit its
// standard time in minutes (editable), who does it, and its activities. The
// extra fields are kept only when set, so older processes read as before.
export function makeProjectStation(x = {}) {
  const s = { code: clip(x.code, 40).toUpperCase(), name: clip(x.name, 120) };
  const min = Number(x.minutes);
  if (x.minutes !== '' && x.minutes != null && Number.isFinite(min) && min > 0) s.minutes = Math.round(Math.min(min, 100000) * 10) / 10;
  const crew = clip(x.crew, 120);
  if (crew) s.crew = crew;
  const acts = (Array.isArray(x.activities) ? x.activities : []).map(a => clip(a, 200)).filter(Boolean).slice(0, 60);
  if (acts.length) s.activities = acts;
  return s;
}

// Unit IDs (a charger's CIN, a cabinet's serial): letters, digits and - _ . /
export const UNIT_ID_RE = /^[A-Z0-9][A-Z0-9._/-]*$/;
export const UNITS_MAX = 2000;
export function makeProjectUnit(x = {}) {
  const u = { id: clip(typeof x === 'string' ? x : x.id, 40).toUpperCase().replace(/\s+/g, '') };
  const variant = clip(x.variant, 60), serial = clip(x.serial, 60);
  if (variant) u.variant = variant;
  if (serial) u.serial = serial;
  return u;
}
export function cleanUnits(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(makeProjectUnit)
    .filter(u => u.id && UNIT_ID_RE.test(u.id) && !seen.has(u.id) && seen.add(u.id)).slice(0, UNITS_MAX);
}

// One project's process, tidied. Lines not on the job-order lines are dropped,
// and so are repeats of a line.
export function cleanProjectProcess(input) {
  const x = input && typeof input === 'object' ? input : {};
  const seen = new Set();
  // A project tracked unit by unit runs on its own lines (any name); the
  // others only on the job-order lines.
  const independent = x.independent === true;
  const lineName = l => JO_LINES.find(j => j.toLowerCase() === clip(l?.line, 60).toLowerCase()) || (independent ? clip(l?.line, 60) : '');
  const lines = (Array.isArray(x.lines) ? x.lines : []).map(l => ({
    line: lineName(l),
    stations: (Array.isArray(l?.stations) ? l.stations : []).map(makeProjectStation).filter(s => s.code || s.name),
  })).filter(l => l.line && !seen.has(l.line) && seen.add(l.line));
  const image = typeof x.image === 'string' && /^data:image\/(png|webp|jpeg);base64,/.test(x.image) ? x.image : '';
  return {
    id: clip(x.id, 40).toUpperCase(), name: clip(x.name, 120), client: clip(x.client, 120), description: clip(x.description, 500),
    ...(clip(x.kra, 160) ? { kra: clip(x.kra, 160) } : {}),
    lines, image, updatedBy: clip(x.updatedBy, 80), updatedAt: clip(x.updatedAt, 40),
    ...(independent ? { independent: true, unitLabel: clip(x.unitLabel, 30), units: cleanUnits(x.units) } : {}),
  };
}

// The catalog's projectProcesses, tidied, keyed by project ID. Anything that is
// not a project is left out, so an old catalog without the key reads as {}.
export function normalizeProjectProcesses(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const v of Object.values(raw)) {
    const p = cleanProjectProcess(v);
    if (p.id && PROJECT_ID_RE.test(p.id)) out[p.id] = p;
  }
  return out;
}

// Why a process cannot be saved yet ([] when it can).
// existing: the saved processes; isNew: a new project (its ID must be free).
export function projectProcessErrors(proc, existing = {}, isNew = false) {
  const p = cleanProjectProcess(proc);
  const errors = [];
  if (!p.id) errors.push('Give the project an ID.');
  else if (!PROJECT_ID_RE.test(p.id)) errors.push('The project ID may use letters, digits and - _ . / only.');
  else if (isNew && existing[p.id]) errors.push(`${p.id} is already set up. Edit it instead.`);
  if (!p.name) errors.push('Give the project a name.');
  if (!p.lines.length) errors.push('Add at least one line.');
  for (const l of p.lines) {
    if (!l.stations.length) errors.push(`${l.line}: add at least one station.`);
    const codes = l.stations.map(s => s.code);
    if (codes.some(c => !c)) errors.push(`${l.line}: every station needs a code.`);
    const dup = codes.filter((c, i) => c && codes.indexOf(c) !== i);
    if (dup.length) errors.push(`${l.line}: ${[...new Set(dup)].join(', ')} is listed twice.`);
  }
  if (p.independent) {
    const raw = (Array.isArray(proc?.units) ? proc.units : []).map(u => makeProjectUnit(u).id).filter(Boolean);
    const bad = raw.filter(id => !UNIT_ID_RE.test(id));
    if (bad.length) errors.push(`Unit IDs may use letters, digits and - _ . / only: ${bad.slice(0, 5).join(', ')}.`);
    const dup = raw.filter((id, i) => raw.indexOf(id) !== i);
    if (dup.length) errors.push(`Listed twice: ${[...new Set(dup)].slice(0, 5).join(', ')}.`);
    if (raw.length > UNITS_MAX) errors.push(`At most ${UNITS_MAX} units.`);
  }
  if (proc?.image && !p.image) errors.push('The picture must be a PNG.');
  if (p.image.length > PROJECT_IMAGE_MAX) errors.push('The picture is too big. Use a smaller PNG.');
  return errors;
}

// The catalog to save: the live catalog as it is on the server, with only this
// project's process put in (or taken out, when proc is null). Everything else,
// bus data included, is kept exactly as it is live.
// `local`: the processes this browser already has. The live read can lag a
// save by some seconds, so a process saved here a moment ago may be missing
// from it, or older: the newer copy is kept (see mergeProjectProcesses).
// The catalog with one project changed, added, or (proc = null) deleted. A
// deleted project leaves a dated marker in deletedProjectProcesses, so a
// browser still holding the old copy cannot put it back; setting the same ID up
// again clears the marker.
export function withProjectProcess(liveCatalog, id, proc, local = null) {
  const live = liveCatalog && typeof liveCatalog === 'object' ? liveCatalog : {};
  const deleted = { ...(live.deletedProjectProcesses && typeof live.deletedProjectProcesses === 'object' ? live.deletedProjectProcesses : {}) };
  const list = mergeProjectProcesses(live.projectProcesses, local, deleted);
  const key = clip(id, 40).toUpperCase();
  if (proc) { list[key] = { ...cleanProjectProcess(proc), id: key }; delete deleted[key]; }
  else { delete list[key]; deleted[key] = new Date().toISOString(); }
  return { ...live, projectProcesses: list, deletedProjectProcesses: deleted };
}

// The live processes, with any this browser holds a newer copy of (by
// updatedAt) or that the live read does not have yet, except those deleted
// after this browser's copy was last saved.
export function mergeProjectProcesses(live, local, deleted = {}) {
  const out = normalizeProjectProcesses(live);
  for (const [id, p] of Object.entries(normalizeProjectProcesses(local))) {
    if (deleted[id] && String(deleted[id]) >= String(p.updatedAt || '')) continue;
    if (!out[id] || String(p.updatedAt) > String(out[id].updatedAt)) out[id] = p;
  }
  return out;
}

// The register row (saveOtherProjects_) for a process.
// A project on its own lines only has none of the job-order lines: it is not
// put in the register (isRegistered), so job orders are never filed under it.
// The register row for a project. Every project is registered, so it sits under
// its key result area (KRA) with the rest; one tracked unit by unit keeps only
// the job-order lines it uses (often none). The KRA is sent only when set, so
// saving never clears the KRA a project was uploaded under.
export const registerRow = p => ({ id: p.id, name: p.name, client: p.client || '', description: p.description || '',
  lines: p.lines.map(l => l.line).filter(l => JO_LINES.includes(l)),
  ...(p.kra ? { kra: p.kra } : {}), ...(p.independent ? { unitTracked: true } : {}) });
export const needsRegister = () => true;

// Fit a picture inside the card box, keeping its shape and never enlarging it.
export function fitWithin(width, height, box = PROJECT_IMAGE_BOX) {
  const w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
  const k = Math.min(1, box.width / w, box.height / h);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

// ── Tracker ──────────────────────────────────────────────────────────────────
// Where a project is on its process, from the runs on its job orders.
//   station state  running   a run is open there now
//                  done      a run there has closed, or the project has moved
//                            on to a later station, or the line's job orders
//                            are all done
//                  waiting   nothing yet
//   project state  running | between (last run closed, next not started) |
//                  waiting (nothing run yet) | done (every station done)
//   at             the furthest station with an open run, else the furthest
//                  station worked at: { line, code, index } or null
// Runs at stations that are not in the process are listed under `elsewhere`.
export function projectTrack(proc, jobOrders = [], runs = []) {
  const p = cleanProjectProcess(proc);
  const jobs = (jobOrders || []).filter(j => String(j.projectId || '').toUpperCase() === p.id && j.status !== 'deleted');
  const jobById = new Map(jobs.map(j => [j.id, j]));
  const mine = (runs || []).filter(r => jobById.has(r.jobOrderId) && r.status !== 'discarded');

  const flat = [];   // every station of the process, in order
  const lines = p.lines.map(l => {
    const lineJobs = jobs.filter(j => jobLine(j) === l.line);
    const finished = lineJobs.length > 0 && lineJobs.every(j => j.status === 'closed' || jobProgress(j, runs).state === 'machined');
    const stations = l.stations.map(s => {
      const here = mine.filter(r => jobLine(jobById.get(r.jobOrderId)) === l.line && sameCode(r.stationCode, s.code));
      const times = here.flatMap(r => [r.startedAt, r.closedAt, r.updatedAt]).filter(Boolean).sort();
      const st = { ...s, line: l.line, runs: here, open: here.filter(r => r.status === 'open'), lastAt: times[times.length - 1] || '', finished };
      flat.push(st);
      return st;
    });
    return { line: l.line, jobs: lineJobs, stations };
  });

  const furthest = pred => { for (let i = flat.length - 1; i >= 0; i--) if (pred(flat[i])) return i; return -1; };
  const runningAt = furthest(s => s.open.length > 0);
  const workedAt = furthest(s => s.runs.length > 0);
  const reached = Math.max(runningAt, workedAt);
  flat.forEach((s, i) => {
    s.state = s.open.length ? 'running' : (s.runs.length || s.finished || i < reached) ? 'done' : 'waiting';
  });
  for (const l of lines) l.state = l.stations.every(s => s.state === 'done') ? 'done' : l.stations.some(s => s.state !== 'waiting') ? 'running' : 'waiting';

  const done = flat.filter(s => s.state === 'done').length;
  const atIdx = runningAt > -1 ? runningAt : workedAt;
  const at = atIdx > -1 ? { line: flat[atIdx].line, code: flat[atIdx].code, name: flat[atIdx].name, index: atIdx } : null;
  let state = 'waiting';
  if (flat.length && done === flat.length) state = 'done';
  else if (runningAt > -1) state = 'running';
  else if (workedAt > -1 || done > 0) state = 'between';
  // Runs at a station since removed from the process are left out of the
  // figures (kept apart as `elsewhere`).
  const onProc = new Set(flat.flatMap(s => s.runs));
  const elsewhere = mine.filter(r => !onProc.has(r));
  const counted = mine.filter(r => onProc.has(r));
  const times = counted.flatMap(r => [r.startedAt, r.closedAt]).filter(Boolean).sort();
  return {
    id: p.id, lines, stations: flat, at, state, done, total: flat.length,
    pct: flat.length ? Math.round((done / flat.length) * 100) : 0,
    jobs, runs: counted, open: counted.filter(r => r.status === 'open'), elsewhere, lastAt: times[times.length - 1] || '',
  };
}

export const PROJECT_STATES = {
  running: ['Working now', '#10b981'], between: ['Waiting for the next station', '#f59e0b'],
  waiting: ['Not started', '#64748b'], done: ['Done', '#2563eb'],
};

// The stations a run on a job order of this project may be filed against: the
// project's own stations on the job order's line ([] when none are set up).
export function processStationsFor(processes, projectId, line) {
  const p = (processes || {})[String(projectId || '').toUpperCase()];
  const l = p?.lines?.find(x => x.line === line);
  return l ? l.stations.filter(s => s.code) : [];
}
