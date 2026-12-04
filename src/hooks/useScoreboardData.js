import { fetchTracker } from '../data/trackerSheet';
import { useState, useEffect, useCallback } from 'react';
import { STATIONS } from '../data/stations.js';
import {
  ECR_SHEET_ID, INCIDENT_SHEET_ID, csvExportUrl,
  parseEcrRegister, parseIncidentRegister, parseKaizenRegister,
  summarizeEcr, summarizeIncidents, summarizeKaizen,
} from '../utils/registers.js';

// DPN Scoreboard — reads the REAL "KMC_Department_Monthly_Scoreboard" workbook,
// which as of 2026-07-27 is the full IMS-objectives master workbook (README /
// Dashboard / Targets / Tracker / Daily Output / Bottlenecks / Quality /
// Safety / Environment / ECR / Cost / Waste / Calc), plus our own "Cost
// Inputs" tab. The Calc tab is a pre-computed label/value + workshop-status
// dump driven by spreadsheet formulas — most KPIs are just a lookup into it,
// not something this hook needs to derive itself. Requires the sheet to be
// shared "Anyone with the link can view".
//
// Two tabs have been peeled off into separate, view-only sheets we don't
// own, each with its own reasoning documented at its URL constant below:
// breakdown-downtime (2026-09-13, DOWNTIME_LOG_URL, replaces the workbook's
// own Downtime tab) and Kaizen ideas (2026-09-18, KAIZEN_LOG_URL, replaces
// the workbook's own Kaizen tab). Both are soft-fail reads. Since 2026-10-22
// the Change Management (ECR) and Production Incident registers are read the
// same way, from sheets of their own (see utils/registers.js).
//
// Period figures are NOT fixed to the sheet's own Scoreboard Period: the
// hook hands back raw rows and deriveRangeKpis re-slices them to whatever
// month, quarter, year or custom range the board is set to.
const SHEET_ID = '1S5CzUns4NXoorcOwbEpFrQxubMSddMkHx-k8G7mn_AA';
const TAB_URL = (tab) =>
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`;
// Cross-sheet read: Travel Card headcount (operators/submissions tabs) feeds
// Labour Cost — a person only "costs" once they've actually clocked a station
// on the Travel Card, on the real production sheet, not this one.
// External "Production Downtime Log" — a separate, view-only Google Sheet
// (2026-09-13) that has replaced the master workbook's own "Downtime" tab as
// the source of breakdown events. We don't own this sheet (can't edit it, no
// tab-name control), so it's addressed by gid rather than sheet name.
const DOWNTIME_LOG_SHEET_ID = '13r7mWWeQl1KEgPQh0QUOQsWsUON4RjC4';
const DOWNTIME_LOG_GID = '618630713';
// `range` is load-bearing, not a tidy-up. gviz infers ONE type per column
// across the WHOLE sheet and returns null for every cell that disagrees with
// it. This tab keeps a calendar engine below the log (row 108 onward) whose
// columns A/C/D hold dates, so an unclipped feed types A (#), C (Machine
// Name) and D (Reason Code) as date/datetime and hands all three back
// completely EMPTY — the reason codes were invisible to this app until
// 2026-09-18 because of it. Clipping to the log region alone makes gviz see
// those columns as text. A3:M106 = the header row plus the log's full
// designed capacity (the sheet's own Workshop/Reason dropdowns are bound to
// rows 4-106), stopping short of the engine.
const DOWNTIME_LOG_URL =
  `https://docs.google.com/spreadsheets/d/${DOWNTIME_LOG_SHEET_ID}/gviz/tq?tqx=out:csv&gid=${DOWNTIME_LOG_GID}&range=A3:M106`;
// External "Kaizen / Improvement Ideas" — a separate, view-only Google Sheet
// (2026-09-18) that has replaced the master workbook's own Kaizen tab, same
// column layout (Date | Kaizen Idea | Workshop | Proposed By | Status |
// Impact | Notes). Read via /export?format=csv rather than gviz: this sheet
// mixes real date cells with hand-typed strings in the same Date column
// ("17-Sept-2026", a bare "2026") — gviz infers ONE type per column and
// blanks every cell that disagrees with the majority, which would silently
// drop those rows (same failure mode as DOWNTIME_LOG_URL, different cause).
// /export returns literal cell text, so parseTrackerDate sees them as typed.
const KAIZEN_SHEET_ID = '1MYyIqRxpFu6wGrdvFUXk4VwacmJmsuJ2';
const KAIZEN_LOG_URL = `https://docs.google.com/spreadsheets/d/${KAIZEN_SHEET_ID}/export?format=csv`;
const REFRESH_INTERVAL = 5 * 60 * 1000;

// The 4 core assembly lines the scoreboard reports per-line figures for —
// must match Scoreboard.jsx's LINE_WORKSHOPS `dataName` values, and the
// Tracker/Calc tabs' own workshop names, exactly.
const LINE_WORKSHOP_NAMES = ['Frame & Body Welding', 'Chassis Production Line 02', 'Paint Shop', 'Trim & Final Assembly'];
// data/stations.js LINES id -> the Tracker workshop name it corresponds to,
// for attributing Travel Card labour hours to one of the 4 reported lines.
const LINE_ID_TO_WORKSHOP = {
  FRAME: 'Frame & Body Welding', CHASSIS2: 'Chassis Production Line 02',
  PAINT: 'Paint Shop', TRIM: 'Trim & Final Assembly',
};

// Quote-aware CSV → array of string arrays
export function parseGrid(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim()));
}

// "704,000" → 704000 · "35%" → 0.35 · "(3,800)" → -3800 (accounting negative) · "" → null
export function toNum(v) {
  if (v == null || v === '' || v === '—' || v === '-') return null;
  const s = String(v).trim();
  const negative = /^\(.*\)$/.test(s);
  const pct = /%\s*$/.test(s);
  const n = parseFloat(s.replace(/^\(|\)$/g, '').replace(/[, ]/g, '').replace('%', ''));
  if (Number.isNaN(n)) return null;
  const signed = negative ? -Math.abs(n) : n;
  return pct ? signed / 100 : signed;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Several tabs carry the sheet's own one-line instruction banner in the SAME
// cell as the first column heading, so cell A of the header row reads
// "PRODUCTION DOWNTIME LOG — one row per event (…) Date" rather than "Date".
// Other tabs put the banner on its own row above a clean header. Matching the
// end of the cell handles both shapes; an exact `=== 'Date'` test silently
// failed to find the header on Downtime, Environment, Kaizen and Daily Output,
// which made those tabs read as empty even when they had rows.
function headerCellIs(cell, label) {
  const s = String(cell || '').trim().toLowerCase();
  const l = String(label).trim().toLowerCase();
  return s === l || s.endsWith(` ${l}`);
}

// The Tracker tab's per-workshop dates have no year ("20-May") — the workbook
// is scoped to the current programme year — but most other date cells here
// (Targets, Downtime, Daily Output, registers) are full dates; this also
// falls back to plain Date parsing for those.
export function parseTrackerDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  const short = /^(\d{1,2})-([A-Za-z]{3})$/.exec(s);
  if (short) {
    const mi = MONTHS.findIndex(x => x.toLowerCase() === short[2].toLowerCase());
    if (mi !== -1) return new Date(new Date().getFullYear(), mi, Number(short[1]));
  }
  const native = new Date(s);
  if (!Number.isNaN(native.getTime())) return native;
  // Fallback: DD/MM/YYYY typed as text (native Date() assumes MM/DD and
  // silently fails whenever day > 12 — e.g. a hand-typed "25/06/2026" in a
  // register row, vs. a real Excel date value in the row above/below it).
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (dmy) {
    const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}
function dailyLabel(d) { return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; }
function shortDate(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
function monthLabel(d) { return `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`; }
function monthKey(d) { return `${d.getFullYear()}-${d.getMonth()}`; }
function sortMonthKeys(keys) {
  return [...keys].sort((a, b) => {
    const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number);
    return ay - by || am - bm;
  });
}

// ── Tracker tab: one row per bus, 6 columns per workshop (Plan Start, Plan
// End, Actual Start, Actual End, Status, Delay), 8 workshops starting at
// column 4 (0-indexed) — verified against the live header row on 2026-07-27.
// Only used for the per-line monthly Plan-vs-Actual breakdown now; overall
// progress/workshop-status/daily-output all come from Calc/Daily Output,
// which are formula-driven off this same tab inside the spreadsheet itself.
const WORKSHOP_COLS = [
  { name: 'Machine Shop', base: 4 },
  { name: 'Frame & Body Parts Making', base: 10 },
  { name: 'Chassis Production Line 01', base: 16 },
  { name: 'Frame & Body Welding', base: 22 },
  { name: 'Paint Shop', base: 28 },
  { name: 'Chassis Production Line 02', base: 34 },
  { name: 'Trim & Final Assembly', base: 40 },
  { name: 'Quality Inspection & Testing', base: 46 },
];

// ── Per-line monthly Plan vs Actual, for the 4 reported lines — bucketed by
// calendar month per-line (Calc/Daily Output only give current totals, not
// a monthly-history breakdown, so this still needs the raw Tracker grid).
// `plan` is parseMonthlyPlan's output. Where it carries a figure for a
// month and workshop, that is the Planned bar — the Targets sheet's Monthly
// Workshop Plan is the stated source of the plan. Months the plan covers but
// the Tracker doesn't are included too (so a plan typed for a future month
// shows up immediately), except all-zero ones, which would only add empty
// columns to every chart. Without a plan table it falls back to the old
// behaviour: count units whose Plan End lands in the month.
export function parseLineMonthly(grid, plan = new Map()) {
  const rows = grid.slice(1).filter(r => r[1]);
  const relevantCols = WORKSHOP_COLS.filter(w => LINE_WORKSHOP_NAMES.includes(w.name));

  const labelByKey = new Map();
  const perLine = {};
  relevantCols.forEach(w => { perLine[w.name] = new Map(); });

  const bump = (name, date, kind) => {
    const key = monthKey(date);
    if (!labelByKey.has(key)) labelByKey.set(key, monthLabel(date));
    const m = perLine[name];
    if (!m.has(key)) m.set(key, { planned: 0, actual: 0, hasActual: false });
    const entry = m.get(key);
    if (kind === 'plan') entry.planned += 1;
    else { entry.actual += 1; entry.hasActual = true; }
  };

  rows.forEach(r => {
    relevantCols.forEach(w => {
      const planEnd = parseTrackerDate(r[w.base + 1]);
      const actEnd = parseTrackerDate(r[w.base + 3]);
      if (planEnd) bump(w.name, planEnd, 'plan');
      if (actEnd) bump(w.name, actEnd, 'actual');
    });
  });

  plan.forEach((entry, key) => {
    const anyUnits = relevantCols.some(w => (entry.units[w.name] || 0) > 0);
    if (anyUnits && !labelByKey.has(key)) labelByKey.set(key, entry.label);
  });

  const sortedKeys = sortMonthKeys(labelByKey.keys());
  const byLine = {};
  relevantCols.forEach(w => {
    byLine[w.name] = sortedKeys.map(k => {
      const e = perLine[w.name].get(k);
      const planned = plan.get(k)?.units?.[w.name];
      return {
        label: labelByKey.get(k),
        planned: planned != null ? planned : (e?.planned || 0),
        actual: e?.hasActual ? e.actual : null,
      };
    });
  });

  return { byLine, overallMonthly: byLine['Trim & Final Assembly'] || [] };
}

// ── Per-line cumulative completion, straight from the Tracker grid — used
// instead of the Calc tab's own workshop-status table for the 4 reported
// lines' "done / applicable" cards. Calc's per-workshop rows for these 4
// lines can drift out of sync with the sheet's own formulas (seen live:
// Calc showed 0/45 for all four while the sheet's own overall Achievement %
// was 56%), so this recomputes "how many buses are Done" directly from the
// same raw grid the per-line monthly chart already trusts. `done`/`target`
// are cumulative (program-to-date, not period-sliced) — the default when no
// manual target is set for a line. `tasks` carries each unit's dates so the
// UI can re-slice to whatever range is selected (see Scoreboard.jsx's
// lineWorkshops) and can sum Planned vs Actual for the scheduled period.
export function parseLineCompletion(grid) {
  const rows = grid.slice(1).filter(r => r[1]);
  const relevantCols = WORKSHOP_COLS.filter(w => LINE_WORKSHOP_NAMES.includes(w.name));
  const out = {};
  relevantCols.forEach(w => { out[w.name] = { done: 0, target: 0, totalUnits: rows.length, tasks: [] }; });
  // Local date parts, NOT toISOString() — the tracker's dates are calendar
  // days with no timezone, and toISOString() converts to UTC, which shifts
  // every date back a day in any UTC+ zone (Kampala is UTC+3), silently
  // putting units in the wrong period at range boundaries.
  const iso = d => d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : null;
  rows.forEach(r => {
    relevantCols.forEach(w => {
      const status = (r[w.base + 4] || '').trim().toLowerCase();
      const planStart = r[w.base], planEnd = r[w.base + 1];
      // No status and no plan dates at all = this workshop doesn't apply to
      // this unit (e.g. a bus model that skips a line) — don't count it.
      if (!status && !planStart && !planEnd) return;
      if (/^n\/?a$/.test(status) || status.includes('not applicable')) return;
      const entry = out[w.name];
      entry.target += 1;
      const done = status.includes('done') || status.includes('complete');
      if (done) entry.done += 1;
      entry.tasks.push({
        planStart: iso(parseTrackerDate(planStart)),
        planEnd: iso(parseTrackerDate(planEnd)),
        // actualStart as well as actualEnd: a unit still on the line has an
        // actual start and no end, and the range cards have to be able to see
        // that it was worked on inside the selected period (see
        // Scoreboard.jsx's lineWorkshops cohort).
        actualStart: iso(parseTrackerDate(r[w.base + 2])),
        actualEnd: iso(parseTrackerDate(r[w.base + 3])),
        done,
      });
    });
  });
  return out;
}

// Two ISO-date windows overlap? Blank ends read as open (−∞ / +∞).
export const rangesOverlap = (aStart, aEnd, bStart, bEnd) =>
  !!aStart && !!aEnd && aStart <= (bEnd || '9999-12-31') && aEnd >= (bStart || '0000-01-01');

// ── One Production Line Status card, scoped to the selected date range.
//
// `comp` is a parseLineCompletion entry (`{ done, target, tasks }`), `calcRow`
// the matching Calc workshop row (or undefined), `range` `{ start, end }` ISO
// strings, `overrideTarget` the manual per-line target from the ⚙ panel (0 or
// NaN = auto).
//
// Cohort = every unit this line actually had ON it during the range: one the
// line was SCHEDULED for (plan window overlaps the range) OR one it actually
// WORKED ON in the range (actual window overlaps — a unit still on the line
// has an actual start and no end yet, so it counts from its start onward).
// The plan half alone is not enough: the Tracker's plan schedule ends mid-Jul
// while the lines keep running, so from August on "plan window overlaps the
// range" matches nothing and every card reads 0 / 0 · 0% — which is exactly
// why a bus completed on 7 Sep never showed up when the board was filtered to
// September. `done` is counted from that same cohort and only when the unit's
// Actual End falls inside the range, so a bus finished in June can't re-count
// against September and the card can't exceed 100%.
export function computeLineCard(comp, calcRow, range, overrideTarget) {
  const tasks = (comp && comp.tasks) || [];
  const inRange = t =>
    rangesOverlap(t.planStart, t.planEnd, range.start, range.end) ||
    rangesOverlap(t.actualStart, t.actualEnd || range.end, range.start, range.end);
  const cohort = tasks.length > 0 ? tasks.filter(inRange) : null;
  const doneInRange = t => t.done && (!t.actualEnd
    || (t.actualEnd >= range.start && t.actualEnd <= range.end));
  const done = cohort ? cohort.filter(doneInRange).length : (comp ? comp.done : 0);
  const plannedInRange = cohort ? cohort.length : (comp ? comp.target : 0);
  const ovr = Number(overrideTarget);
  const target = ovr > 0 ? ovr : plannedInRange;
  const pct = target ? done / target : 0;
  // Status (and the donut colour) come from the SAME range-scoped figure the
  // card prints, not from Calc's program-to-date Line Status.
  const status = pct >= 0.9 ? 'ON TRACK' : pct >= 0.6 ? 'AT RISK' : 'DELAYED';
  return { done, target, pct, status, constraint: (calcRow && calcRow.constraint) || '-' };
}

// ── Tracker tab → one record per bus, for the Production Report's "buses
// produced" table. Columns 0-3 are the unit's identity (row no. | Full VIN |
// Unit | Batch) and the last three are roll-ups the sheet computes itself
// (Max Delay | Bus Status | Cycle (d)); the trailing three are located by
// header name rather than a fixed index because the workshop block in
// between is what tends to grow. `completedOn` is the LAST actual end across
// all 8 workshops — the date the bus actually rolled off, which no single
// column holds. `ws` carries the plan/actual window per reported line, which
// is what the monthly Production Process Time Analysis report measures
// working days from (Annex A and every process-time table are built off it).
export function parseBusUnits(grid) {
  if (!grid.length) return [];
  const header = grid[0].map(h => (h || '').trim().toLowerCase());
  const col = (re, fallback) => {
    const i = header.findIndex(h => re.test(h));
    return i === -1 ? fallback : i;
  };
  const idxVin = col(/^full vin$/, 1);
  const idxUnit = col(/^unit$/, 2);
  const idxBatch = col(/^batch$/, 3);
  const idxStatus = col(/^bus status$/, 54);
  const idxCycle = col(/^cycle/, 55);
  const idxDelay = col(/^max delay/, 53);
  // Appended after the sheet's own roll-ups rather than inserted, so none of
  // the workshop block offsets move; found by name for the same reason.
  const idxProject = col(/^project$/, 56);
  const iso = d => d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : null;

  return grid.slice(1).filter(r => r[idxVin] || r[idxUnit]).map((r, i) => {
    let last = null;
    WORKSHOP_COLS.forEach(w => {
      const d = parseTrackerDate(r[w.base + 3]);
      if (d && (!last || d > last)) last = d;
    });
    const ws = {};
    WORKSHOP_COLS.filter(w => LINE_WORKSHOP_NAMES.includes(w.name)).forEach(w => {
      ws[w.name] = {
        planStart: iso(parseTrackerDate(r[w.base])),
        planEnd: iso(parseTrackerDate(r[w.base + 1])),
        actualStart: iso(parseTrackerDate(r[w.base + 2])),
        actualEnd: iso(parseTrackerDate(r[w.base + 3])),
        status: (r[w.base + 4] || '').trim(),
      };
    });
    const status = (r[idxStatus] || '').trim();
    return {
      no: toNum(r[0]) ?? i + 1,
      vin: (r[idxVin] || '').trim(),
      unit: (r[idxUnit] || '').trim(),
      batch: (r[idxBatch] || '').trim(),
      project: (r[idxProject] || '').trim(),
      status,
      done: /done|complete/i.test(status),
      cycleDays: toNum(r[idxCycle]),
      maxDelay: toNum(r[idxDelay]),
      completedOn: iso(last),
      completedLabel: last ? shortDate(last) : '',
      ws,
    };
  });
}

// ── Calc tab: pre-computed by the spreadsheet itself — a workshop-status
// table (rows) followed by a flat label/value KPI dump (one pair per row,
// grouped under blank-valued section headers like "OVERALL / OBJECTIVE 1").
// Reading this directly means Scoreboard.jsx's KPI cards are a straight
// lookup, not something re-derived here.
export function parseCalc(grid) {
  const kv = {};
  const workshops = [];
  for (let i = 0; i < grid.length; i++) {
    const row = grid[i];
    const c0 = (row[0] || '').trim();
    // `headerCellIs`, not `=== 'Workshop'`: gviz folds the tab's leading
    // instruction banner into the SAME cell as the first column heading, so
    // cell A of Calc's header row arrives as "CALCULATION ENGINE — feeds
    // Dashboard + web scoreboard. Do not edit. Workshop". The exact test
    // silently matched nothing, so `workshops` came back empty and every
    // line card fell back to a pct-guessed status with a "—" constraint.
    if (headerCellIs(c0, 'Workshop') && (row[1] || '').trim() === 'Done') {
      // Stop on the first row that isn't shaped like a workshop row —
      // name + numeric "Due by Today" + a Line Status. The blank spacer row
      // the sheet puts between this table and the KPI dump below it is NOT
      // available to lean on: gviz omits fully-empty rows entirely, so
      // "keep going while column A is non-empty" ran straight through the
      // whole KPI dump and left `kv` empty.
      const isWorkshopRow = r =>
        (r[0] || '').trim() && toNum(r[5]) != null && (r[7] || '').trim();
      let j = i + 1;
      while (j < grid.length && isWorkshopRow(grid[j])) {
        const r = grid[j];
        workshops.push({
          name: r[0].trim(),
          done: toNum(r[1]) || 0, active: toNum(r[2]) || 0,
          notStarted: toNum(r[3]) || 0, na: toNum(r[4]) || 0,
          due: toNum(r[5]) || 0, pct: toNum(r[6]) || 0,
          status: (r[7] || '').trim(), constraint: (r[8] || '').trim() || 'None',
        });
        j++;
      }
      i = j - 1;
      continue;
    }
    if (c0 && row[1] != null && String(row[1]).trim() !== '') {
      kv[c0] = { raw: String(row[1]), num: toNum(row[1]) };
    }
  }
  // gviz types each column from its majority value and returns anything that
  // doesn't match as blank. Calc's value column is overwhelmingly numeric, so
  // the one text KPI in it — "Critical Activity", the worst-performing
  // workshop — arrives empty and the board printed "—" for it. It is a pure
  // function of the workshop table above (the sheet's own formula is
  // INDEX(A4:A11, MATCH(MIN(rank), rank))), so recover it here rather than
  // depending on a value gviz will never hand over.
  if (!kv['Critical Activity'] && workshops.length) {
    const ranked = workshops.filter(w => w.due > 0);
    const pool = ranked.length ? ranked : workshops;
    const worst = pool.reduce((a, b) => (b.pct < a.pct ? b : a));
    if (worst) kv['Critical Activity'] = { raw: worst.name, num: null };
  }
  return { kv, workshops };
}

// ── Targets tab: label/value pairs (Scoreboard Period, Program info, shift
// hours, baselines, "Target: X" rows) — same flat-lookup shape as Calc.
export function parseTargetsKv(grid) {
  const kv = {};
  for (const row of grid) {
    const label = (row[0] || '').trim();
    // Column C is the sheet's text-mirror column, and it is not decoration:
    // gviz types a column from its majority value and returns anything else
    // blank, so the text settings sitting in the otherwise-numeric column B
    // (Program / Project Name, Shift Label) never arrive at all — the board
    // was falling back to a hard-coded "DAY SHIFT". Column C carries only
    // text, so it types as text and comes through; read it when B is empty.
    const value = row[1] != null && String(row[1]).trim() !== '' ? row[1] : row[2];
    if (!label || value == null || String(value).trim() === '') continue;
    kv[label] = { raw: String(value), num: toNum(value) };
  }
  return kv;
}

// ── Targets tab, BUS PROJECTS registry (columns Z..AB, header on row 3) ──
// Three columns, one row per bus: Project Name | Model | Full VIN. A project
// gains units by gaining rows, so both the number of projects and the number
// of units in each are open-ended. The Tracker's own "Project" column (BE)
// looks a bus up here by VIN, which is what ties a specific full VIN to its
// project without anyone keying the link twice.
//
// Returned grouped by project — one entry per project, carrying its VINs —
// because that is what the board reports on.
//
// All three columns are text (headers included), so gviz types them as text
// and the headers survive; column Z is the anchor.
const PROJECTS_COL = 25;   // Z, 0-indexed

export function parseProjects(grid) {
  const hIdx = grid.findIndex(r => (r[PROJECTS_COL] || '').trim().toLowerCase() === 'project name');
  if (hIdx === -1) return [];
  const byName = new Map();
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const name = (r[PROJECTS_COL] || '').trim();
    const model = (r[PROJECTS_COL + 1] || '').trim();
    const vin = (r[PROJECTS_COL + 2] || '').trim();
    // Stop at the first blank row: the registry's pre-styled blank rows, and
    // the usage note below them, both sit there.
    if (!name && !vin) break;
    if (!name) continue;
    if (!byName.has(name)) byName.set(name, { name, models: [], vins: [] });
    const p = byName.get(name);
    if (model && !p.models.includes(model)) p.models.push(model);
    if (vin) p.vins.push(vin);
  }
  return [...byName.values()].map(p => ({
    ...p,
    model: p.models.join(', '),
    units: p.vins.length,
  }));
}

// ── Targets tab, MONTHLY WORKSHOP PLAN (columns AD..AL, header on row 3) ──
// Month down the left, one column per workshop, units planned in the cell.
// This is the scoreboard's source for "Planned" — it lets the plan run past
// the Tracker's own schedule (which stops mid-July) without anyone having to
// back-fill plan dates onto 45 bus rows.
//
// The workshop columns are read in the Tracker's own block order, because
// their header names sit in otherwise-numeric columns and gviz blanks them;
// the names are read from the header row when they do survive, and fall back
// to that fixed order when they don't.
const PLAN_COL = 29;   // AD, 0-indexed
const PLAN_WORKSHOPS = WORKSHOP_COLS.map(w => w.name);

export function parseMonthlyPlan(grid) {
  const hIdx = grid.findIndex(r => (r[PLAN_COL] || '').trim().toLowerCase() === 'month');
  if (hIdx === -1) return new Map();
  const header = grid[hIdx];
  const names = PLAN_WORKSHOPS.map((fallback, i) =>
    (header[PLAN_COL + 1 + i] || '').trim() || fallback);

  const byMonth = new Map();
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const label = (r[PLAN_COL] || '').trim();
    if (!label) break;
    const d = parseTrackerDate(label);
    if (!d) continue;
    const perWorkshop = {};
    names.forEach((name, j) => {
      const n = toNum(r[PLAN_COL + 1 + j]);
      if (n != null) perWorkshop[name] = n;
    });
    byMonth.set(monthKey(d), { label: monthLabel(d), units: perWorkshop });
  }
  return byMonth;
}

// ── Daily Output tab: fully formula-driven in the sheet — Date | Planned |
// Actual | Cum. Plan | Cum. Act. | Gap | Working Day. Read directly rather
// than re-derived from the Tracker grid. `workingDay` (1 when the weekday is
// within Targets' Working Days/Week) is what lets availableHoursForRange
// below compute Available Hours for an arbitrary range the same way
// Targets!B11 computes it for the sheet's own Scoreboard Period.
export function parseDailyOutput(grid) {
  const hIdx = grid.findIndex(r => headerCellIs(r[0], 'Date') && (r[1] || '').trim() === 'Planned');
  if (hIdx === -1) return [];
  const out = [];
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    if (!r[0] || !r[0].trim()) continue;
    const d = parseTrackerDate(r[0]);
    if (!d) continue;
    const actual = r[2] !== undefined && r[2] !== '' ? toNum(r[2]) : null;
    const cumAct = r[4] !== undefined && r[4] !== '' ? toNum(r[4]) : null;
    out.push({
      date: dailyLabel(d), dateObj: d, planned: toNum(r[1]) || 0, actual,
      cumPlan: toNum(r[3]) || 0, cumAct, gap: toNum(r[5]), workingDay: toNum(r[6]) === 1,
    });
  }
  return out;
}

// Available Hours for an arbitrary range — the same maths as Targets!B11 x
// B12 (Working Days in Period x Shift Hours/Day), for a range the caller
// chooses instead of the sheet's own Scoreboard Period. This is what lets
// Machine Cost and Downtime % respond to the board's date-range filter.
// A day the Daily Output tab lists uses its own Working Day flag; a day
// outside the tab's span (it only runs to the sheet's Scoreboard Period End)
// falls back to Targets' Working Days / Week, counted from Monday.
export function availableHoursForRange(daily, shiftHoursPerDay, start, end, workingDaysPerWeek = 6) {
  if (!start || !end) return 0;
  const iso = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const listed = new Map(daily.filter(d => d.dateObj).map(d => [iso(d.dateObj), d.workingDay]));
  const [ys, ms, ds] = start.split('-').map(Number);
  let workingDays = 0;
  for (let day = new Date(ys, ms - 1, ds); iso(day) <= end; day.setDate(day.getDate() + 1)) {
    const k = iso(day);
    const working = listed.has(k) ? listed.get(k) : ((day.getDay() + 6) % 7) < workingDaysPerWeek;
    if (working) workingDays++;
  }
  return workingDays * (shiftHoursPerDay || 0);
}

// ── Safety tab: one row per event (Date | Event Type | Workshop |
// Description | Status | Reported By | Action/Closure). Event Type is one of
// Targets' SafetyEventList values (Near Miss, Unsafe Condition, PPE Misuse,
// Recordable Incident, Lost-Time Injury, Corrective Action Closed, Safety
// Inspection Passed/Failed).
export function parseSafetyLog(grid) {
  const hIdx = grid.findIndex(r => headerCellIs(r[0], 'Date') && /event type/i.test(r[1] || ''));
  if (hIdx === -1) return [];
  const out = [];
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    if (!r[0] || !r[0].trim()) continue;
    const d = parseTrackerDate(r[0]);
    if (!d) continue;
    out.push({
      date: d,
      eventType: (r[1] || '').trim(),
      workshop: (r[2] || '').trim(),
      description: (r[3] || '').trim(),
      status: (r[4] || '').trim(),
      reportedBy: (r[5] || '').trim(),
    });
  }
  return out;
}

// Range-scoped Safety KPIs: event counts by type, Inspection Compliance
// (Passed / (Passed+Failed)), and the Near-Miss Response Rate the sheet's
// own header describes — Near Miss / Unsafe Condition events whose Status
// has since moved to Reviewed or Actioned.
export function summarizeSafety(events, start, end) {
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const inPeriod = events.filter(e => {
    const s = iso(e.date);
    return (!start || s >= start) && (!end || s <= end);
  });
  const count = type => inPeriod.filter(e => e.eventType.toLowerCase() === type).length;
  const passed = count('safety inspection passed');
  const failed = count('safety inspection failed');
  const nearMissPool = inPeriod.filter(e => ['near miss', 'unsafe condition'].includes(e.eventType.toLowerCase()));
  const responded = nearMissPool.filter(e => ['reviewed', 'actioned'].includes(e.status.toLowerCase()));
  return {
    events: inPeriod,
    lostTimeInjuries: count('lost-time injury'),
    ppeMisuse: count('ppe misuse'),
    unsafeConditions: count('unsafe condition'),
    correctiveActionsClosed: count('corrective action closed'),
    inspectionCompliance: (passed + failed) ? passed / (passed + failed) : null,
    nearMissResponseRate: nearMissPool.length ? responded.length / nearMissPool.length : null,
  };
}

// ── External Production Downtime Log (separate sheet, view-only — see
// DOWNTIME_LOG_URL): one row per breakdown event. Columns verified against
// the live gviz feed on 2026-09-13 — B=Workshop, E=Start Date, F=Start Time,
// G=End Date, H=End Time, I=Status (Open/Closed/Closed (legacy)), J=Downtime
// (min, already business-hours-adjusted by the sheet's own formulas — an
// "Open" event's minutes keep growing to "now" as of the sheet's last
// recalculation), K=Description, L=Remark, M=Month. C/D and F/G/H/J carry no
// header text of their own (merged cells in the sheet), which is why this
// reads by fixed position rather than header lookup.
//
// Rows are filled in manually, one at a time, straight down from the header,
// so this reads every row below it rather than assuming a fixed end row.
//
// The log's own Reason Code dropdown (data validation on D4:D106), in sheet
// order. This is what drives the downtime breakdown table — the master
// workbook's legacy M1-M7 codes describe a scheme this log doesn't use.
export const DOWNTIME_REASON_CODES = [
  'D1-Equipment Breakdown',
  'D2-Power outage',
  'D3-Material Shortage',
  'D4-Safety Incident',
  'D5-Planned Maintenance',
  'D6-Quality Rework stoppage',
];

export function parseDowntimeLog(grid) {
  const headerIdx = grid.findIndex(r => (r[1] || '').trim().toLowerCase() === 'workshop');
  if (headerIdx === -1) return [];
  const events = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    // Column A (#) is auto-numbered by the sheet itself — =IF(E5="","",
    // ROW()-4) — so "# is a number" means precisely "a real, dated entry".
    // It also excludes the template's worked example on row 4, which is
    // labelled "ex" rather than numbered: that row reads as a live 210-minute
    // Paint Shop fault and was being counted as one.
    if (toNum(r[0]) == null) continue;
    const workshop = (r[1] || '').trim();
    const startDate = parseTrackerDate(r[4]);
    if (!workshop || !startDate) continue;
    events.push({
      workshop,
      machineName: (r[2] || '').trim(),
      reasonCode: (r[3] || '').trim(),
      startDate,
      startTime: (r[5] || '').trim(),
      endDate: parseTrackerDate(r[6]),
      endTime: (r[7] || '').trim(),
      status: (r[8] || '').trim(),
      minutes: toNum(r[9]) || 0,
      description: (r[10] || '').trim(),
      remark: (r[11] || '').trim(),
      month: (r[12] || '').trim(),
    });
  }
  return events;
}

// Monthly hours trend for the board's "Downtime — by Month" chart — replaces
// the old in-workbook Downtime tab as the source, full history regardless of
// the selected reporting period (same behaviour the old tab-based version had).
export function downtimeMonthlyTrend(events) {
  const byMonth = new Map();
  events.forEach(e => {
    const key = monthKey(e.startDate);
    if (!byMonth.has(key)) byMonth.set(key, { label: monthLabel(e.startDate), value: 0 });
    byMonth.get(key).value += e.minutes / 60;
  });
  return sortMonthKeys(byMonth.keys()).map(k => ({
    label: byMonth.get(k).label, value: Math.round(byMonth.get(k).value * 100) / 100,
  }));
}

// Period-scoped downtime KPIs (Unplanned Downtime hours, event count, MTTR)
// computed directly from the log — replaces the master workbook's Calc tab as
// the source for these, since Calc derives them from its own internal
// Downtime tab, which is a different (and, per SCOREBOARD-SEPTEMBER-DIAGNOSIS
// .md, currently broken/stale) tab from this external log. `start`/`end` are
// ISO YYYY-MM-DD, inclusive; either may be null for an open-ended bound.
// MTTR only counts CLOSED events — an Open event hasn't finished being
// repaired yet, so its running minutes aren't a "time to repair" figure.
export function summarizeDowntimeLog(events, start, end) {
  const iso = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const inPeriod = events.filter(e => {
    const s = iso(e.startDate);
    return (!start || s >= start) && (!end || s <= end);
  });
  const hours = inPeriod.reduce((sum, e) => sum + e.minutes, 0) / 60;
  const closed = inPeriod.filter(e => /^closed/i.test(e.status));
  const closedHours = closed.reduce((sum, e) => sum + e.minutes, 0) / 60;

  // Hours per Reason Code, so the breakdown table adds up to the total above
  // it. Anything with a blank or off-dropdown code lands in `uncategorised`
  // rather than being dropped, which would leave the rows silently short of
  // the total they sit under.
  const byReason = {};
  DOWNTIME_REASON_CODES.forEach(c => { byReason[c] = 0; });
  let uncategorisedHours = 0;
  inPeriod.forEach(e => {
    if (Object.prototype.hasOwnProperty.call(byReason, e.reasonCode)) byReason[e.reasonCode] += e.minutes / 60;
    else uncategorisedHours += e.minutes / 60;
  });

  return {
    events: inPeriod,
    hours,
    eventCount: inPeriod.length,
    mttrHours: closed.length ? closedHours / closed.length : null,
    byReason,
    uncategorisedHours,
  };
}

// ── Currently-open breakdowns, for the board's own "what's down right now"
// panel — deliberately ignores the reporting period entirely (unlike
// summarizeDowntimeLog above): a fault that's still open is relevant no
// matter which month it started in. Sorted oldest-start-first, so the
// longest-running (most overdue) fault sits at the top. `hours` reuses the
// sheet's own business-hours-adjusted minutes — it keeps climbing toward
// "now" as of the sheet's last recalculation, same as the total.
export function activeDowntimeEvents(events) {
  return events
    .filter(e => /^open/i.test(e.status))
    .slice()
    .sort((a, b) => a.startDate - b.startDate)
    .map(e => ({ ...e, hours: e.minutes / 60, startedLabel: shortDate(e.startDate) }));
}

// ── Quality tab: one row per vehicle inspection (Date | Unit | First
// Inspection Result | ...). "Pass" in the result column counts toward First
// Pass Yield; bucketed by month for the FPY trend chart. Assumes the result
// column contains something matching /pass/i for a first-time pass — no real
// rows exist yet to confirm the exact dropdown wording, so this degrades
// gracefully (empty trend) rather than guessing wrong silently.
export function parseQualityMonthly(grid) {
  const hIdx = grid.findIndex(r => headerCellIs(r[0], 'Date') && /inspection result/i.test(r[2] || ''));
  if (hIdx === -1) return [];
  const byMonth = new Map();
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    if (!r[0] || !r[0].trim()) continue;
    const d = parseTrackerDate(r[0]);
    const result = (r[2] || '').trim();
    if (!d || !result) continue;
    const key = monthKey(d);
    if (!byMonth.has(key)) byMonth.set(key, { label: monthLabel(d), passed: 0, total: 0 });
    const e = byMonth.get(key);
    e.total += 1;
    if (/pass/i.test(result)) e.passed += 1;
  }
  return sortMonthKeys(byMonth.keys()).map(k => {
    const e = byMonth.get(k);
    return { label: e.label, value: e.total ? e.passed / e.total : 0 };
  });
}

// Same tab, one entry per inspection, for a First Pass Yield over whatever
// range the board is set to rather than per calendar month.
export function parseQualityRows(grid) {
  const hIdx = grid.findIndex(r => headerCellIs(r[0], 'Date') && /inspection result/i.test(r[2] || ''));
  if (hIdx === -1) return [];
  const out = [];
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    const d = parseTrackerDate(r[0]);
    const result = (r[2] || '').trim();
    if (!d || !result) continue;
    out.push({ iso: isoDate(d), pass: /pass/i.test(result) });
  }
  return out;
}

// ── Waste tab: Date | Waste Type | Quantity | Unit | Cost Impact (UGX '000)
// | Workshop | Notes — one row per item. `cells` keeps the table's own
// column order for the board's waste table.
export function parseWasteRows(grid) {
  return parseRegisterRows(grid, r => headerCellIs(r[0], 'Date') && /waste type/i.test(r[1] || ''))
    .map(cells => {
      const d = parseTrackerDate(cells[0]);
      return { iso: d ? isoDate(d) : null, cells, cost: toNum(cells[4]) || 0 };
    });
}

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Environment tab: one row per calendar month (Month Start | Energy Used
// (kWh) | Paper Used (reams) | Notes | Buses Completed (auto) | Energy per
// Unit (auto)). Returned as one entry per logged month, for range-scoped
// aggregation rather than Calc's single whole-program figure.
export function parseEnvironmentMonthly(grid) {
  const hIdx = grid.findIndex(r => headerCellIs(r[0], 'Month Start'));
  if (hIdx === -1) return [];
  const out = [];
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    if (!r[0] || !r[0].trim()) continue;
    const d = parseTrackerDate(r[0]);
    if (!d) continue;
    out.push({ monthStart: d, kwh: toNum(r[1]) || 0, reams: toNum(r[2]) || 0 });
  }
  return out;
}

// Sums kWh for every logged month that OVERLAPS the given range — a month
// counts as soon as any part of it falls inside the range, since the sheet
// only ever logs one figure for the whole month (some are marked PARTIAL in
// their own Notes, which this can't see into further than that).
export function sumEnvironmentKwh(monthly, start, end) {
  return monthly.reduce((sum, m) => {
    const y = m.monthStart.getFullYear(), mo = m.monthStart.getMonth();
    const mStart = `${y}-${String(mo + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(y, mo + 1, 0).getDate();
    const mEnd = `${y}-${String(mo + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const overlaps = (!end || mStart <= end) && (!start || mEnd >= start);
    return overlaps ? sum + m.kwh : sum;
  }, 0);
}

// ── Generic register reader for Bottlenecks / ECR / Waste / Kaizen — finds
// the header row, then reads every row with a non-empty first column,
// formatting it as a date if it parses as one. Returns array-of-arrays in
// the sheet's own column order, which is what Scoreboard.jsx's MiniTable
// row-slicing already expects.
export function parseRegisterRows(grid, isHeaderRow) {
  const hIdx = grid.findIndex(isHeaderRow);
  if (hIdx === -1) return [];
  const rows = [];
  for (let i = hIdx + 1; i < grid.length; i++) {
    const r = grid[i];
    if (!r[0] || !r[0].trim()) continue;
    const d = parseTrackerDate(r[0]);
    rows.push(d ? [shortDate(d), ...r.slice(1)] : r);
  }
  return rows;
}

// ── Cost tab: repeating period blocks of category rows (Labour/Material/
// Energy...). Calc already re-exposes Budget/Actual/Variance for the current
// period, but not the Labour-specific actual — kept here as the fallback
// source for Labour Cost when Travel Card data + a rate aren't available yet.
export function parseCost(grid) {
  const rows = grid.filter(r => r[3] !== undefined && toNum(r[3]) != null && r[2] && !/cost category/i.test(r[2]));
  if (!rows.length) return {};
  const periodKeys = [];
  const byPeriod = new Map();
  rows.forEach(r => {
    const key = `${r[0]}|${r[1]}`;
    if (!byPeriod.has(key)) { byPeriod.set(key, []); periodKeys.push(key); }
    byPeriod.get(key).push(r);
  });
  let chosenKey = periodKeys[periodKeys.length - 1];
  for (let i = periodKeys.length - 1; i >= 0; i--) {
    const total = byPeriod.get(periodKeys[i]).reduce((s, r) => s + (toNum(r[4]) || 0), 0);
    if (total > 0) { chosenKey = periodKeys[i]; break; }
  }
  const periodRows = byPeriod.get(chosenKey);
  const kv = {};
  const labour = periodRows.find(r => /labour/i.test(r[2]));
  if (labour) {
    const v = toNum(labour[4]);
    if (v != null) kv['Labour Cost'] = { raw: String(v), num: v };
  }
  return kv;
}

async function fetchTab(tab) {
  const res = await fetch(TAB_URL(tab));
  const text = await res.text();
  if (!res.ok || text.trimStart().startsWith('<')) {
    throw new Error(`Tab "${tab}" is not readable — is the scoreboard sheet shared as "Anyone with the link can view"?`);
  }
  return parseGrid(text);
}

// Same as fetchTab, but for tabs that might not exist yet on the live sheet
// (Cost Inputs) and the Travel Card's own sheet — returns an empty grid
// instead of throwing, so a missing tab degrades to "no data" rather than
// breaking the whole scoreboard.
async function fetchTabSoft(urlFn, tab) {
  try {
    const res = await fetch(urlFn(tab));
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith('<')) return [];
    return parseGrid(text);
  } catch {
    return [];
  }
}

// The Travel Card's own sheet, read through the signed-in helper. Soft-fails
// like fetchTabSoft: a missing tab degrades to "no data".
async function fetchTravelTab(tab) {
  try {
    const res = await fetchTracker(tab);
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith('<')) return [];
    return parseGrid(text);
  } catch {
    return [];
  }
}

// Same soft-fail contract as fetchTabSoft: this is a sheet we don't own, so a
// sharing-permission change or a rename shouldn't take the whole board down —
// it degrades to "no downtime data" instead.
export async function fetchDowntimeLog() {
  try {
    const res = await fetch(DOWNTIME_LOG_URL);
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith('<')) return [];
    return parseGrid(text);
  } catch {
    return [];
  }
}

// Generic soft-fail fetch for an /export?format=csv URL — same contract as
// fetchDowntimeLog above, reused by KAIZEN_LOG_URL.
async function fetchCsvExport(url) {
  try {
    const res = await fetch(url);
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith('<')) return [];
    return parseGrid(text);
  } catch {
    return [];
  }
}

function headerIndex(grid, name) {
  if (!grid.length) return -1;
  return grid[0].findIndex(h => h.trim().toLowerCase() === name);
}

// ── Machine Cost Database (main sheet, cross-sheet like operators/
// submissions): machines + time-bounded rate history for machines/staff/
// energy. Supersedes the old flat "Cost Inputs" tab (DPN Scoreboard sheet,
// no history) — a rate change here never rewrites past costing, because
// resolveRateAsOf always picks whichever entry was actually in force on a
// given date.
export function parseMachines(grid) {
  const idxId = headerIndex(grid, 'record_id');
  const idxStation = headerIndex(grid, 'station_code');
  const idxActive = headerIndex(grid, 'active');
  const idxName = headerIndex(grid, 'machine_name');
  const idxActivity = headerIndex(grid, 'activity');
  if (idxId < 0) return [];
  return grid.slice(1)
    .filter(r => r[idxId] && (idxActive < 0 || String(r[idxActive]).toUpperCase() !== 'FALSE'))
    .map(r => ({
      id: r[idxId], stationCode: idxStation >= 0 ? r[idxStation] || null : null,
      machineName: idxName >= 0 ? r[idxName] || null : null,
      activity: idxActivity >= 0 ? r[idxActivity] || null : null,
    }));
}

export function parseRateHistory(grid, rateColName) {
  const idxId = headerIndex(grid, 'record_id');
  const idxMachine = headerIndex(grid, 'machine_id');
  const idxRate = headerIndex(grid, rateColName);
  const idxFrom = headerIndex(grid, 'valid_from');
  const idxTo = headerIndex(grid, 'valid_to');
  if (idxId < 0 || idxRate < 0) return [];
  return grid.slice(1)
    .filter(r => r[idxId])
    .map(r => ({
      machineId: idxMachine >= 0 ? r[idxMachine] : null,
      rate: toNum(r[idxRate]),
      validFrom: idxFrom >= 0 ? r[idxFrom] || null : null,
      validTo: idxTo >= 0 ? r[idxTo] || null : null,
    }));
}

// Picks whichever rate row applies "as of" a date (ISO YYYY-MM-DD — matches
// the <input type=date> values the Cost Estimation UI writes) — the most
// recent entry whose valid_from is on/before that date and whose valid_to is
// either blank (open-ended) or on/after it.
export function resolveRateAsOf(rateRows, asOf, machineId = null) {
  const pool = machineId == null ? rateRows : rateRows.filter(r => r.machineId === machineId);
  const applicable = pool.filter(r =>
    r.rate != null && r.validFrom && r.validFrom <= asOf && (!r.validTo || r.validTo >= asOf)
  );
  if (!applicable.length) return null;
  applicable.sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  return applicable[applicable.length - 1].rate;
}

// ── Labour stints: cross-sheet read of the Travel Card's operators +
// submissions tabs. Each "operators" row is one staff member on duty for one
// submission; the matching "submissions" row gives how long that stint
// actually took (actual_time_min), which station (mapped to one of the 4
// reported lines via data/stations.js), and when it happened (timestamp) —
// kept per-stint, rather than pre-summed, so callers can total any date
// range instead of only the whole history.
export function parseLabourStints(operatorsGrid, submissionsGrid) {
  if (!operatorsGrid.length || !submissionsGrid.length) return [];

  const sIdxId        = headerIndex(submissionsGrid, 'record_id');
  const sIdxTime       = headerIndex(submissionsGrid, 'actual_time_min');
  const sIdxStation    = headerIndex(submissionsGrid, 'station_code');
  const sIdxTimestamp  = headerIndex(submissionsGrid, 'timestamp');
  if (sIdxId < 0) return [];

  const submissionByRecord = new Map();
  submissionsGrid.slice(1).forEach(r => {
    const id = r[sIdxId];
    if (!id) return;
    submissionByRecord.set(id, {
      hours: (sIdxTime >= 0 ? toNum(r[sIdxTime]) : null) / 60 || 0,
      stationCode: sIdxStation >= 0 ? r[sIdxStation] : null,
      date: sIdxTimestamp >= 0 ? parseTrackerDate(r[sIdxTimestamp]) : null,
    });
  });

  const oIdxId      = headerIndex(operatorsGrid, 'record_id');
  const oIdxStation = headerIndex(operatorsGrid, 'station_code');
  if (oIdxId < 0) return [];

  const stints = [];
  operatorsGrid.slice(1).forEach(r => {
    const id = r[oIdxId];
    if (!id) return;
    const sub = submissionByRecord.get(id);
    const hours = sub?.hours || 0;
    if (hours <= 0) return;
    const stationCode = sub?.stationCode || (oIdxStation >= 0 ? r[oIdxStation] : null);
    const lineId = stationCode ? STATIONS[stationCode]?.line : null;
    const workshopName = lineId ? LINE_ID_TO_WORKSHOP[lineId] : null;
    stints.push({ hours, workshopName, date: sub?.date || null });
  });
  return stints;
}

// Cost = headcount-instances × hours × hourly rate, totalled from the stints
// above. `range` is optional ({start,end}, ISO YYYY-MM-DD) — when given,
// only stints whose submission timestamp falls inside it count, which is
// what makes Labour Cost respond to the board's date-range filter; omitted,
// every stint in the workbook's history counts, as it always has.
export function parseLabourCost(stints, hourlyRate, range = null) {
  const iso = d => d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : null;
  const inRange = s => {
    if (!range) return true;
    const k = iso(s.date);
    return !!k && (!range.start || k >= range.start) && (!range.end || k <= range.end);
  };

  let totalHours = 0;
  const hoursByLine = {};
  stints.filter(inRange).forEach(s => {
    totalHours += s.hours;
    if (s.workshopName) hoursByLine[s.workshopName] = (hoursByLine[s.workshopName] || 0) + s.hours;
  });

  const byLine = {};
  for (const name of LINE_WORKSHOP_NAMES) byLine[name] = (hoursByLine[name] || 0) * hourlyRate;

  return { totalHours, totalCost: totalHours * hourlyRate, byLine };
}

// ── Everything on the board that belongs to a period, for ANY period ──────
// The hook loads raw rows once; this re-derives every period KPI for the
// range the board is set to (a month, a quarter, a year, a custom span), so
// switching the range never refetches and every figure agrees on one window.
// `d` is the hook's `data`. Returns `kv` overrides in the same
// { raw, num } shape as the sheet-sourced KPIs, plus the in-range rows each
// register / log card drills into.
//
// Planned Downtime is a schedule figure the sheet gives once for its own
// Scoreboard Period; it is prorated by Available Hours, so a quarter carries
// a quarter's share of it.
export function deriveRangeKpis(d, range) {
  const { start, end } = range;
  const within = iso => !!iso && iso >= start && iso <= end;
  const n = v => ({ raw: String(v ?? ''), num: v });

  const availableHours = availableHoursForRange(d.daily || [], d.shiftHoursPerDay, start, end, d.workingDaysPerWeek);
  const dt = summarizeDowntimeLog(d.downtimeAll || [], start, end);
  const plannedDowntime = d.sheetAvailableHours
    ? (d.plannedDowntimeSheet || 0) * availableHours / d.sheetAvailableHours : 0;
  const totalLost = plannedDowntime + dt.hours;

  const kv = {
    'Available Hours': n(availableHours),
    'Planned Downtime (hrs)': n(plannedDowntime),
    'Unplanned Downtime (hrs)': n(dt.hours),
    'Total Hours Lost': n(totalLost),
    'Downtime % of Available': n(availableHours ? totalLost / availableHours : null),
    'MTTR (hrs)': n(dt.mttrHours),
    'Breakdown Events': n(dt.eventCount),
  };
  DOWNTIME_REASON_CODES.forEach(code => { kv[code] = n(dt.byReason[code] || 0); });
  kv['Uncategorised'] = n(dt.uncategorisedHours);

  // Cost — the same Labour + Energy + Machine model as before, every part
  // of it over the range. UGX '000, like the Cost tab.
  const labour = parseLabourCost(d.labourStints || [], d.staffHourlyRate || 0, range);
  const kwh = sumEnvironmentKwh(d.environmentMonthly || [], start, end);
  const energyK = (kwh * (d.energyTariffRate || 0)) / 1000;
  const machineCostRows = (d.machineRates || [])
    .map(m => ({ ...m, costK: (m.rate * availableHours) / 1000 }))
    .sort((a, b) => b.costK - a.costK);
  const machineK = machineCostRows.reduce((s, m) => s + m.costK, 0);
  const opK = labour.totalCost / 1000 + energyK + machineK;
  kv['Labour Cost'] = n(labour.totalCost / 1000);
  kv['Machine Cost'] = n(machineK);
  kv['Production Operational Cost'] = n(opK);
  kv['Total Production Cost'] = n(opK);
  LINE_WORKSHOP_NAMES.forEach(name => {
    const m = machineCostRows.filter(r => r.workshopName === name).reduce((s, r) => s + r.costK, 0);
    kv[`Operational Cost — ${name}`] = n((labour.byLine[name] || 0) / 1000 + m);
  });

  // Environment / quality / safety / waste
  const builtInRange = (d.busUnits || []).filter(b => b.done && within(b.completedOn)).length;
  kv['Energy Used (kWh)'] = n(kwh);
  kv['Energy per Unit (latest month, kWh)'] = n(builtInRange ? kwh / builtInRange : null);
  const inspections = (d.qualityRows || []).filter(q => within(q.iso));
  kv['Vehicles Inspected'] = n(inspections.length);
  kv['First Pass Yield'] = n(inspections.length ? inspections.filter(q => q.pass).length / inspections.length : null);
  const safety = summarizeSafety(d.safetyEvents || [], start, end);
  kv['Lost-Time Injuries'] = n(safety.lostTimeInjuries);
  kv['PPE Misuse Incidents'] = n(safety.ppeMisuse);
  kv['Unsafe Conditions'] = n(safety.unsafeConditions);
  kv['Corrective Actions Closed'] = n(safety.correctiveActionsClosed);
  kv['Safety Inspection Compliance'] = n(safety.inspectionCompliance);
  kv['Near-Miss Response Rate'] = n(safety.nearMissResponseRate);
  const waste = (d.wasteRows || []).filter(w => within(w.iso));
  kv["Waste Cost (period, UGX '000)"] = n(waste.reduce((s, w) => s + w.cost, 0));
  kv['Waste Items (period)'] = n(waste.length);

  const ecr = summarizeEcr(d.ecrRows || [], range);
  const incidents = summarizeIncidents(d.incidentRows || [], range);
  const kaizen = summarizeKaizen(d.kaizenRows || [], range);
  kv['ECR Raised'] = n(ecr.raisedCount);
  kv['ECR Implemented'] = n(ecr.implementedCount);
  kv['Incidents'] = n(incidents.total);
  kv['Kaizen Implemented'] = n(kaizen.implemented);
  kv['Kaizen Proposed'] = n(kaizen.open);

  return {
    kv,
    availableHours,
    downtimeEvents: dt.events,
    machineCostRows,
    wasteRows: waste.map(w => w.cells),
    ecr, incidents, kaizen,
  };
}

export function useScoreboardData() {
  const [data, setData]     = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [
        targetsGrid, trackerGrid, dailyOutputGrid, bottlenecksGrid,
        qualityGrid, environmentGrid, costGrid, wasteGrid, calcGrid, safetyGrid,
        machinesGrid, machineRatesGrid, staffRatesGrid, energyRatesGrid,
        operatorsGrid, submissionsGrid, downtimeLogGrid, kaizenGrid,
        ecrGrid, incidentGrid,
      ] = await Promise.all([
        fetchTab('Targets'), fetchTab('Tracker'), fetchTab('Daily Output'),
        fetchTab('Bottlenecks'), fetchTab('Quality'), fetchTab('Environment'),
        fetchTab('Cost'), fetchTab('Waste'), fetchTab('Calc'), fetchTab('Safety'),
        // Machine Cost Database — lives on the main sheet (Cost Estimation
        // module writes here via Apps Script), soft-fetched since it may not
        // exist yet on a given deployment.
        fetchTravelTab('machines'),
        fetchTravelTab('machine_rates'),
        fetchTravelTab('staff_rates'),
        fetchTravelTab('energy_rates'),
        fetchTravelTab('operators'),
        fetchTravelTab('submissions'),
        // Breakdown events — the external Production Downtime Log sheet, not
        // this workbook's own (stale) Downtime tab. Soft-fetched: it's a
        // sheet we don't own, so a permission or layout change there
        // shouldn't take the rest of the board down with it.
        fetchDowntimeLog(),
        // Kaizen ideas — the external Kaizen sheet, not this workbook's own
        // (stale) Kaizen tab. Also soft-fetched, same reasoning.
        fetchCsvExport(KAIZEN_LOG_URL),
        // Change Management (ECR) and Production Incident registers — two
        // more view-only sheets of their own (2026-10-22); the ECR one
        // replaces the workbook's old ECR tab. Soft-fetched likewise.
        fetchCsvExport(csvExportUrl(ECR_SHEET_ID)),
        fetchCsvExport(csvExportUrl(INCIDENT_SHEET_ID)),
      ]);

      const targetsKv = parseTargetsKv(targetsGrid);
      const { kv: calcKv, workshops } = parseCalc(calcGrid);
      const daily = parseDailyOutput(dailyOutputGrid);
      const downtimeEvents = parseDowntimeLog(downtimeLogGrid);
      const downtimeTrend = downtimeMonthlyTrend(downtimeEvents);
      const activeEvents = activeDowntimeEvents(downtimeEvents);
      const fpyTrend = parseQualityMonthly(qualityGrid);
      const environmentMonthly = parseEnvironmentMonthly(environmentGrid);
      const safetyEvents = parseSafetyLog(safetyGrid);
      const bottlenecks = parseRegisterRows(bottlenecksGrid, r => headerCellIs(r[0], 'Date Raised'));
      const wasteRows = parseWasteRows(wasteGrid);
      const qualityRows = parseQualityRows(qualityGrid);
      const ecrRows = parseEcrRegister(ecrGrid);
      const incidentRows = parseIncidentRegister(incidentGrid);
      const kaizenRows = parseKaizenRegister(kaizenGrid);
      const costKv = parseCost(costGrid);
      const projects = parseProjects(targetsGrid);
      const monthlyPlan = parseMonthlyPlan(targetsGrid);
      const lineMonthly = parseLineMonthly(trackerGrid, monthlyPlan);
      const lineCompletion = parseLineCompletion(trackerGrid);
      const busUnits = parseBusUnits(trackerGrid);

      // ── Cost model: Labour + Energy + Machine, all from time-bounded rate
      // history (Cost Estimation module) instead of a flat un-dated value.
      // Local calendar date, not toISOString() — in Kampala (UTC+3) the UTC
      // form reads back a day early, which can resolve a rate one day out at
      // a valid_from/valid_to boundary.
      const now = new Date();
      const asOf = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const machines = parseMachines(machinesGrid);
      const machineRates = parseRateHistory(machineRatesGrid, 'rate_ugx_per_hour');
      const staffRateRows = parseRateHistory(staffRatesGrid, 'rate_ugx_per_hour');
      const energyRateRows = parseRateHistory(energyRatesGrid, 'rate_ugx_per_kwh');
      const staffHourlyRate = resolveRateAsOf(staffRateRows, asOf) || 0;
      const energyTariffRate = resolveRateAsOf(energyRateRows, asOf) || 0;
      const availableHours = calcKv['Available Hours']?.num || targetsKv['Total Available Production Hours (period)']?.num || 0;

      // ── Downtime KPIs — Unplanned Downtime / Total Hours Lost / Downtime %
      // / MTTR, all recomputed from the external log rather than read off
      // Calc, since Calc derives them from the workbook's own (currently
      // stale) Downtime tab. Planned Downtime is a shift/maintenance
      // schedule figure the external log has no equivalent for, so that one
      // KPI still comes from Calc/Targets. Scoped to the same "Scoreboard
      // Period Start/End" window every other period-labelled KPI on the
      // board uses, for consistency.
      const periodStart = parseTrackerDate(targetsKv['Scoreboard Period Start']?.raw);
      const periodEnd = parseTrackerDate(targetsKv['Scoreboard Period End']?.raw);
      const isoOrNull = d => d
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        : null;
      const downtimeSummary = summarizeDowntimeLog(downtimeEvents, isoOrNull(periodStart), isoOrNull(periodEnd));
      const plannedDowntimeHours = calcKv['Planned Downtime (hrs)']?.num || 0;
      const unplannedDowntimeHours = downtimeSummary.hours;
      const totalHoursLost = plannedDowntimeHours + unplannedDowntimeHours;
      const downtimeKvExtra = {
        'Unplanned Downtime (hrs)': { raw: String(unplannedDowntimeHours), num: unplannedDowntimeHours },
        'Total Hours Lost': { raw: String(totalHoursLost), num: totalHoursLost },
        'Downtime % of Available': {
          raw: String(availableHours ? totalHoursLost / availableHours : 0),
          num: availableHours ? totalHoursLost / availableHours : null,
        },
        ...(downtimeSummary.mttrHours != null
          ? { 'MTTR (hrs)': { raw: String(downtimeSummary.mttrHours), num: downtimeSummary.mttrHours } }
          : {}),
      };
      // Per-reason rows. These replace Calc's M1-M7 figures, which describe
      // the master workbook's own (stale) Downtime tab and its different
      // coding scheme — leaving them in place is what made the breakdown
      // rows contradict the Unplanned Downtime total sitting above them.
      DOWNTIME_REASON_CODES.forEach(code => {
        const h = downtimeSummary.byReason[code] || 0;
        downtimeKvExtra[code] = { raw: String(h), num: h };
      });
      if (downtimeSummary.uncategorisedHours > 0) {
        downtimeKvExtra['Uncategorised'] = {
          raw: String(downtimeSummary.uncategorisedHours),
          num: downtimeSummary.uncategorisedHours,
        };
      }

      const labourStints = parseLabourStints(operatorsGrid, submissionsGrid);
      const labour = parseLabourCost(labourStints, staffHourlyRate);
      const latestKwh = sumEnvironmentKwh(environmentMonthly, isoOrNull(periodStart), isoOrNull(periodEnd));

      // Machine Cost — absorption costing: rate × Available Hours for the
      // period, same hours for every machine at a station regardless of
      // which one actually ran (Travel Card only tracks station, not
      // individual machine — see Cost Estimation > Report tab's own note).
      let machineCostTotal = 0;
      const machineCostByLine = {};
      // Per-machine breakdown — the Cost Estimations Engineer's own ranking
      // (same shape as CostEstimation.jsx's Report tab), surfaced on the
      // scoreboard rather than staying CEE-module-only.
      const machineCostRows = [];
      machines.forEach(m => {
        const rate = resolveRateAsOf(machineRates, asOf, m.id);
        if (rate == null) return;
        const cost = rate * availableHours;
        machineCostTotal += cost;
        const lineId = m.stationCode ? STATIONS[m.stationCode]?.line : null;
        const workshopName = lineId ? LINE_ID_TO_WORKSHOP[lineId] : null;
        machineCostRows.push({ id: m.id, stationCode: m.stationCode, activity: m.activity, machineName: m.machineName, rate, cost, workshopName });
        if (workshopName) machineCostByLine[workshopName] = (machineCostByLine[workshopName] || 0) + cost;
      });
      machineCostRows.sort((a, b) => b.cost - a.cost);
      // Same UGX '000 convention as the rest of the cost cards.
      const machineCostRowsK = machineCostRows.map(r => ({ ...r, costK: r.cost / 1000 }));

      // The Cost tab's own figures are in UGX '000 (see Cost!F3) — divide our
      // raw-UGX computations by 1000 so every cost card on the board shares
      // one unit and isn't off by 1000x next to the manually-entered ones.
      const energyCostK = (latestKwh * energyTariffRate) / 1000;
      const labourTotalK = labour.totalCost / 1000;
      const machineCostTotalK = machineCostTotal / 1000;
      const productionOperationalCostK = labourTotalK + energyCostK + machineCostTotalK;

      const costKvExtra = {
        'Labour Cost': { raw: String(labourTotalK), num: labourTotalK || costKv['Labour Cost']?.num || 0 },
        'Machine Cost': { raw: String(machineCostTotalK), num: machineCostTotalK },
        'Production Operational Cost': { raw: String(productionOperationalCostK), num: productionOperationalCostK },
        'Total Production Cost': { raw: String(productionOperationalCostK), num: productionOperationalCostK },
      };
      for (const name of LINE_WORKSHOP_NAMES) {
        const labourK = (labour.byLine[name] || 0) / 1000;
        const machineK = (machineCostByLine[name] || 0) / 1000;
        costKvExtra[`Operational Cost — ${name}`] = { raw: String(labourK + machineK), num: labourK + machineK };
      }

      setData({
        kv: {
          ...targetsKv,
          ...calcKv,
          ...costKv,
          ...costKvExtra,
          ...downtimeKvExtra,
        },
        workshops,
        lineCompletion,
        busUnits,
        projects,
        machineCostRows: machineCostRowsK,
        daily,
        bottlenecks,
        waste: wasteRows.map(w => w.cells),
        fpyTrend,
        downtimeTrend,
        downtimeEvents: downtimeSummary.events,
        activeDowntimeEvents: activeEvents,
        // Raw, un-periodised inputs for deriveRangeKpis — the board re-slices
        // these to whatever range it is set to.
        downtimeAll: downtimeEvents,
        environmentMonthly,
        safetyEvents,
        labourStints,
        qualityRows,
        wasteRows,
        ecrRows,
        incidentRows,
        kaizenRows,
        staffHourlyRate,
        energyTariffRate,
        machineRates: machineCostRows.map(({ cost, ...m }) => m),
        shiftHoursPerDay: targetsKv['Shift Hours / Day']?.num || 0,
        workingDaysPerWeek: targetsKv['Working Days / Week']?.num || 6,
        sheetAvailableHours: availableHours,
        plannedDowntimeSheet: plannedDowntimeHours,
        linePlannedVsActual: lineMonthly.byLine,    // per-line monthly Plan vs Actual, the 4 reported lines
        overallMonthly: lineMonthly.overallMonthly, // whole-program monthly Plan vs Actual (= Trim & Final Assembly)
      });
      setError(null);
      setLastUpdated(new Date());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_INTERVAL);
    return () => clearInterval(id);
  }, [load]);

  return { data, loading, error, lastUpdated, refresh: load };
}
