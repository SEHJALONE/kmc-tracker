// Maintenance rules and figures: who sees what, work order numbers, planned time,
// the KPIs and the machine list. No screens here; see components/maintenance.
// The server enforces the same permissions (tools/mail-relay/Maintenance.gs).
import { parseCsv } from '../utils/csv';

export const WORKSHOPS = ['Machine Shop', 'Parts Making', 'Welding Line', 'Chassis Line', 'Warehouse', 'Paint Shop', 'Trim Shop', 'QIT'];
// Workshops that used to be one and are now two. Requests filed under the old
// name keep it; machines move by editing them or uploading the list again.
export const SPLIT_WORKSHOPS = {
  'Parts Making & Welding Line': ['Parts Making', 'Welding Line'],
  'Chassis Line and Warehouse': ['Chassis Line', 'Warehouse'],
};
// The workshops to offer: today's, then any older name still in use.
export const workshopChoices = (...inUse) => [...new Set([...WORKSHOPS, ...inUse.flat().filter(Boolean)])];

export const URGENCIES = [
  { id: 'critical', label: 'Critical', note: 'Production halted', colour: '#dc2626' },
  { id: 'high', label: 'High', note: 'Risk of breakdown', colour: '#ea580c' },
  { id: 'medium', label: 'Medium', note: 'Scheduled repair', colour: '#d97706' },
  { id: 'low', label: 'Low', note: 'Minor issue', colour: '#1c78a6' },
];
export const urgencyOf = id => URGENCIES.find(u => u.id === id) || URGENCIES[2];

export const PROBLEMS = ['Not starting', 'Abnormal noise', 'Leak', 'Overheating', 'Electrical fault', 'Damaged part', 'Poor output quality', 'Routine service due'];
// IMS Manual 5.2: the consequence categories, each with its severity 1 to 5,
// and the likelihood 1 to 4. Risk score = worst severity x likelihood (5.3).
export const HSE_CATEGORIES = [
  { id: 'people', label: 'Harm to people', levels: ['No health effect', 'Slight health effect', 'Minor health effect or injury', 'Major health effect or injury', 'Death'] },
  { id: 'assets', label: 'Damage to assets or financial loss', levels: ['Zero damage', 'Slight damage (down 1 h or less, up to $1,000)', 'Minor damage (1 h to 1 day, $1,000 to $5,000)', 'Major damage (1 to 7 days, $5,000 to $10,000)', 'Extensive damage (7 days to 1 month, over $10,000)'] },
  { id: 'environment', label: 'Environmental impact', levels: ['Zero effect', 'Slight effect', 'Minor effect', 'Major effect', 'Massive effect'] },
  { id: 'reputation', label: 'Impact on reputation', levels: ['No impact', 'Slight impact', 'Limited or local impact', 'National impact', 'International impact'] },
  { id: 'business', label: 'Impact on business performance', levels: ['No impact', 'Customer complaint', 'Loss of process integrity', 'Contract termination', 'Legal implication'] },
];
export const SEVERITY_NAMES = ['Zero effect', 'Negligible', 'Marginal', 'Critical', 'Catastrophic'];
export const LIKELIHOODS = ['Rare', 'Probable', 'Likely', 'Frequent'];
export const RISK_TONES = { High: '#dc2626', Medium: '#d97706', Low: '#16a34a' };

export function riskOf(hse = {}, likelihood = 0) {
  const worst = Math.max(0, ...HSE_CATEGORIES.map(c => Number(hse[c.id]) || 0));
  if (!worst || !likelihood) return null;
  const score = worst * likelihood;
  return { score, level: score >= 12 ? 'High' : score >= 6 ? 'Medium' : 'Low' };
}

export const hseSummary = job => HSE_CATEGORIES.filter(c => job.hse?.[c.id])
  .map(c => `${c.label} ${job.hse[c.id]} (${c.levels[job.hse[c.id] - 1]})`).join('; ');

// Files kept with a job, and the types each accepts.
export const FILE_KINDS = {
  photo: { label: 'Photo', add: 'Add photos', accept: '.jpg,.jpeg,.png,.webp', test: /\.(jpe?g|png|webp)$/i },
  drawing: { label: 'Drawing', add: 'Add drawing', accept: '.dxf,.dwg,.pdf,.jpg,.jpeg,.png', test: /\.(dxf|dwg|pdf|jpe?g|png)$/i },
  permit: { label: 'Permit to work', add: 'Add permit to work', accept: '.pdf,.jpg,.jpeg,.png', test: /\.(pdf|jpe?g|png)$/i },
  lototo: { label: 'LOTOTO', add: 'Add LOTOTO record', accept: '.pdf,.jpg,.jpeg,.png', test: /\.(pdf|jpe?g|png)$/i },
  finished: { label: 'Finished work', add: 'Add photo of finished work', accept: '.jpg,.jpeg,.png,.webp', test: /\.(jpe?g|png|webp)$/i },
};
export const FILE_MAX_BYTES = 15 * 1024 * 1024;

export const ISSUE_TYPES = ['Mechanical', 'Electrical', 'Pneumatic', 'Hydraulic', 'Control or software', 'Civil or facility', 'Service', 'Other'];
export const WORK_TYPES = [
  { id: 'breakdown', label: 'Breakdown' },
  { id: 'scheduled', label: 'Scheduled repair' },
  { id: 'preventive', label: 'Preventive maintenance' },
];

export const STATUS = {
  sent: { label: 'Waiting for approval', step: 1 },
  received: { label: 'With maintenance', step: 2 },
  ordered: { label: 'Work order issued', step: 3 },
  repairing: { label: 'Being repaired', step: 4 },
  completed: { label: 'Completed, awaiting sign-off', step: 5 },
  closed: { label: 'Approved and closed', step: 6 },
  returned: { label: 'Returned with a comment', step: 0 },
  cancelled: { label: 'Cancelled', step: 0 },
};
export const PROGRESS_STEPS = ['Sent', 'With maintenance', 'Work order', 'Repairing', 'Completed', 'Closed'];
export const progressOf = job => STATUS[job?.status]?.step || 0;

const ALL_TABS = ['request', 'orders', 'execute', 'equipment', 'dashboard'];
export const isMaintSupervisor = (role, roles = []) => role === 'director' || role === 'systemadmin' || role === 'maintsup' || roles.includes('maintsup');
export const isTechnician = (role, roles = []) => role === 'mainttech' || roles.includes('mainttech');
export function tabsFor(role, roles = []) {
  if (isMaintSupervisor(role, roles)) return ALL_TABS;
  if (isTechnician(role, roles)) return ['request', 'execute'];
  return ['request'];
}

// ---- time: the plant runs on Kampala time (UTC+3, no daylight saving) ------
const OFFSET = 3 * 3600000;
const DAY = 86400000;
const local = ms => new Date(ms + OFFSET);
const fromLocal = (y, m, d = 1, h = 0) => Date.UTC(y, m, d, h) - OFFSET;
const dayStart = ms => { const d = local(ms); return fromLocal(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
export const dateEnd = isoDate => { const [y, m, d] = String(isoDate).split('-').map(Number); return fromLocal(y, m - 1, d + 1); };

export function nextWorkOrderId(existing, now = Date.now()) {
  const d = local(now);
  const prefix = String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCFullYear() % 100).padStart(2, '0');
  const last = existing.reduce((n, id) => (String(id).startsWith(prefix) ? Math.max(n, Number(String(id).slice(4)) || 0) : n), 0);
  return prefix + String(last + 1).padStart(3, '0');
}

export const DEFAULT_SETTINGS = { hoursPerDay: 8, startHour: 8, workDays: [1, 2, 3, 4, 5], budgetMonthly: null, targets: {} };

// Minutes between two moments that fall inside planned operating hours.
export function plannedMinutes(from, to, settings = DEFAULT_SETTINGS) {
  const { hoursPerDay, startHour, workDays } = { ...DEFAULT_SETTINGS, ...settings };
  let total = 0;
  for (let day = dayStart(from); day < to; day += DAY) {
    if (!workDays.includes(local(day).getUTCDay())) continue;
    const open = day + startHour * 3600000;
    total += Math.max(0, Math.min(to, open + hoursPerDay * 3600000) - Math.max(from, open));
  }
  return total / 60000;
}

// Outside working hours (Kampala time)? Same rule as maintOutOfHours_ in
// Maintenance.gs, which decides; this copy only explains it on the form.
export function isOutOfHours(now = Date.now(), settings = DEFAULT_SETTINGS) {
  const { hoursPerDay, startHour, workDays } = { ...DEFAULT_SETTINGS, ...settings };
  const at = ms => { const d = local(ms); return { day: d.getUTCDay(), hour: d.getUTCHours() + d.getUTCMinutes() / 60 }; };
  const start = Number(startHour) || 0, end = start + (Number(hoursPerDay) || 0);
  const t = at(now);
  if (workDays.includes(t.day) && t.hour >= start && t.hour < end) return false;
  if (end > 24 && t.hour < end - 24 && workDays.includes(at(now - DAY).day)) return false;
  return true;
}

// ---- periods: quarters and years run July to June -------------------------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function periodFor(type, anchor = Date.now()) {
  const d = local(anchor);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const fy = m >= 6 ? y : y - 1;
  const fyName = `FY${fy}/${String((fy + 1) % 100).padStart(2, '0')}`;
  if (type === 'year') return { type, start: fromLocal(fy, 6), end: fromLocal(fy + 1, 6), months: 12, label: fyName };
  if (type === 'quarter') {
    const q = Math.floor(((m + 6) % 12) / 3);
    return { type, start: fromLocal(fy, 6 + q * 3), end: fromLocal(fy, 9 + q * 3), months: 3, label: `Q${q + 1} ${fyName}` };
  }
  return { type: 'month', start: fromLocal(y, m), end: fromLocal(y, m + 1), months: 1, label: `${MONTHS[m]} ${y}` };
}
export function shiftPeriod(period, by) {
  const d = local(period.start);
  return periodFor(period.type, fromLocal(d.getUTCFullYear(), d.getUTCMonth() + by * period.months, 2));
}

// ---- figures --------------------------------------------------------------
const within = (t, p) => !!t && t >= p.start && t < p.end;
const live = jobs => jobs.filter(j => j.status !== 'cancelled' && j.status !== 'returned');
const sum = list => list.reduce((a, b) => a + b, 0);
const mean = list => (list.length ? sum(list) / list.length : null);
const share = (part, whole) => (whole ? (part / whole) * 100 : null);
const hours = ms => ms / 3600000;
const round = n => (n == null ? null : Math.round(n * 100) / 100);

export const spareTotal = spares => sum((spares || []).map(s => (Number(s.qty) || 0) * (Number(s.price) || 0)));

const isBreakdown = j => (j.workType ? j.workType === 'breakdown' : !!j.machineStopped);
const isRequest = j => !j.parentId;

function scoped(jobs, { workshop, machineId }) {
  return live(jobs).filter(j => (!workshop || j.workshop === workshop) && (!machineId || j.machineId === machineId));
}
function downtimeHours(job, period, settings, now) {
  if (!job.machineStopped) return 0;
  const from = Math.max(job.requestedAt, period.start);
  const to = Math.min(job.completedAt || now, period.end, now);
  return to > from ? plannedMinutes(from, to, settings) / 60 : 0;
}

export function computeKpis({ jobs, machines, period, settings = DEFAULT_SETTINGS, now = Date.now(), workshop = '', machineId = '' }) {
  const list = scoped(jobs, { workshop, machineId });
  const count = machineId ? 1 : machines.filter(m => !workshop || m.workshop === workshop).length;
  const plannedHours = (plannedMinutes(period.start, Math.max(period.start, Math.min(period.end, now)), settings) / 60) * count;
  const downtime = sum(list.map(j => downtimeHours(j, period, settings, now)));
  const uptime = Math.max(0, plannedHours - downtime);
  const breakdowns = list.filter(j => isRequest(j) && isBreakdown(j) && within(j.requestedAt, period));
  const done = list.filter(j => within(j.completedAt, period));
  const started = list.filter(j => within(j.startedAt, period) && j.receivedAt);
  const issued = list.filter(j => within(j.orderedAt, period));
  const preventiveDue = list.filter(j => j.workType === 'preventive' && j.dateNeeded
    && within(dateEnd(j.dateNeeded) - 1, period) && (j.completedAt || dateEnd(j.dateNeeded) <= now));
  const cost = sum(done.map(j => spareTotal(j.spares)));
  const budget = Number(settings.budgetMonthly) > 0 ? Number(settings.budgetMonthly) * period.months : null;
  return {
    plannedHours: round(plannedHours),
    downtime: round(downtime),
    uptime: round(uptime),
    availability: round(share(uptime, plannedHours)),
    mtbf: breakdowns.length ? round(uptime / breakdowns.length) : null,
    mttr: round(mean(done.filter(j => j.startedAt).map(j => hours(j.completedAt - j.startedAt)))),
    response: round(mean(started.map(j => hours(j.startedAt - j.receivedAt)))),
    pm: round(share(preventiveDue.filter(j => j.completedAt && j.completedAt <= dateEnd(j.dateNeeded)).length, preventiveDue.length)),
    planned: round(share(issued.filter(j => !isBreakdown(j)).length, issued.length)),
    plannedCount: issued.filter(j => !isBreakdown(j)).length,
    unplannedCount: issued.filter(isBreakdown).length,
    cost,
    costVsBudget: budget ? round(share(cost, budget)) : null,
    budget,
    closed: round(share(issued.filter(j => j.status === 'closed').length, issued.length)),
    safety: done.filter(j => j.safetyIncident).length,
  };
}

// The figures of the report, in its order.
export const KPI_ROWS = [
  { key: 'downtime', label: 'Total downtime', unit: 'h', better: 'lower' },
  { key: 'uptime', label: 'Machine uptime', unit: 'h', better: 'higher' },
  { key: 'availability', label: 'Availability', unit: '%', better: 'higher' },
  { key: 'mtbf', label: 'Mean time between failures', unit: 'h', better: 'higher' },
  { key: 'mttr', label: 'Mean time to repair', unit: 'h', better: 'lower' },
  { key: 'response', label: 'Response time', unit: 'h', better: 'lower' },
  { key: 'pm', label: 'Preventive maintenance compliance', unit: '%', better: 'higher' },
  { key: 'planned', label: 'Planned work (against unplanned)', unit: '%', better: 'higher' },
  { key: 'cost', label: 'Maintenance cost', unit: 'UGX', better: 'lower' },
  { key: 'costVsBudget', label: 'Cost against budget', unit: '%', better: 'lower' },
  { key: 'closed', label: 'Work orders closed', unit: '%', better: 'higher' },
  { key: 'safety', label: 'Safety incidents', unit: '', better: 'lower' },
];

export function formatKpi(value, unit) {
  if (value == null) return 'No data';
  if (unit === 'UGX') return `UGX ${Math.round(value).toLocaleString('en-US')}`;
  const n = Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 });
  return unit === '%' ? `${n}%` : unit ? `${n} ${unit}` : n;
}

export function kpiStatus(value, target, better) {
  if (target === undefined || target === null || target === '') return 'unset';
  if (value == null) return 'none';
  return (better === 'lower' ? value <= Number(target) : value >= Number(target)) ? 'met' : 'missed';
}

const isResolved = j => j.status === 'completed' || j.status === 'closed';

export function weeklySummary({ jobs, period, workshop = '', machineId = '' }) {
  const list = scoped(jobs, { workshop, machineId });
  const reported = list.filter(j => isRequest(j) && within(j.requestedAt, period));
  const resolved = reported.filter(isResolved);
  const repairs = list.filter(j => within(j.completedAt, period) && j.startedAt).map(j => hours(j.completedAt - j.startedAt));
  return {
    reported: reported.length,
    resolved: resolved.length,
    pending: reported.length - resolved.length,
    completionRate: share(resolved.length, reported.length),
    pendingRate: share(reported.length - resolved.length, reported.length),
    repairHours: round(sum(repairs)),
    mttr: round(mean(repairs)),
  };
}

// Weeks within a month, months within a quarter or year.
export function buckets(period) {
  const out = [];
  if (period.type === 'month') {
    for (let start = period.start, day = 1; start < period.end; start += 7 * DAY, day += 7) {
      const end = Math.min(period.end, start + 7 * DAY);
      out.push({ start, end, label: `${day}-${local(end - 1).getUTCDate()}` });
    }
  } else {
    for (let i = 0; i < period.months; i++) {
      const d = local(period.start);
      const start = fromLocal(d.getUTCFullYear(), d.getUTCMonth() + i);
      out.push({ start, end: fromLocal(d.getUTCFullYear(), d.getUTCMonth() + i + 1), label: MONTHS[local(start).getUTCMonth()].slice(0, 3) });
    }
  }
  return out;
}

export function trend({ jobs, period, workshop = '', machineId = '' }) {
  const list = scoped(jobs, { workshop, machineId });
  return buckets(period).map(b => ({
    label: b.label,
    reported: list.filter(j => isRequest(j) && within(j.requestedAt, b)).length,
    resolved: list.filter(j => within(j.completedAt, b)).length,
  }));
}

// The jobs behind one dashboard figure, so each figure opens its own list.
// what: reported | resolved | pending | repairs | downtime | preventive;
// bucket narrows to one bar of the trend, shop to one workshop's downtime.
export function jobsBehind(what, { jobs, period, workshop = '', machineId = '', settings = DEFAULT_SETTINGS, now = Date.now() }, { bucket = null, shop = '' } = {}) {
  const list = scoped(jobs, { workshop, machineId });
  const span = bucket || period;
  const reported = list.filter(j => isRequest(j) && within(j.requestedAt, span));
  const pick = {
    reported: () => reported,
    resolved: () => (bucket ? list.filter(j => within(j.completedAt, span)) : reported.filter(isResolved)),
    pending: () => reported.filter(j => !isResolved(j)),
    repairs: () => list.filter(j => within(j.completedAt, span) && j.startedAt),
    downtime: () => list.filter(j => (!shop || j.workshop === shop) && downtimeHours(j, span, settings, now) > 0),
    preventive: () => list.filter(j => j.workType === 'preventive' && (within(j.requestedAt, span) || within(j.completedAt, span))),
  }[what];
  return (pick ? pick() : []).slice().sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));
}

export function downtimeByWorkshop({ jobs, period, settings = DEFAULT_SETTINGS, now = Date.now() }) {
  const totals = new Map();
  for (const j of live(jobs)) {
    const h = downtimeHours(j, period, settings, now);
    if (h > 0) totals.set(j.workshop, (totals.get(j.workshop) || 0) + h);
  }
  return [...totals].map(([workshop, h]) => ({ workshop, hours: round(h) })).sort((a, b) => b.hours - a.hours);
}

// ---- machines -------------------------------------------------------------
// A machine is known by its serial number, or by its name until it has one.
export const machineKey = m => String(m.serial || '').trim() || String(m.name || '').trim();
export const machineLabel = m => (m.serial ? `${m.name} (SN ${m.serial})` : m.name);
// The serial a request was made against, if the machine had one.
export const jobSerial = j => (j.machineId && j.machineId !== j.machineName ? j.machineId : '');

export const MACHINE_CSV_HEADERS = ['Workshop', 'Equipment Name', 'Make/Model', 'Serial Number'];

export function readMachineCsv(text) {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const names = head.map(h => h.toLowerCase());
  const col = (...wanted) => names.findIndex(n => wanted.some(w => n.startsWith(w)));
  const at = { workshop: col('workshop', 'line'), name: col('equipment', 'name'), make: col('make'), serial: col('serial') };
  return rows.map((r, i) => ({ line: i + 2, ...Object.fromEntries(Object.entries(at).map(([k, c]) => [k, c < 0 ? '' : (r[c] || '').trim()])) }))
    .filter(r => r.workshop || r.name || r.make || r.serial);
}

const FIELDS = ['workshop', 'name', 'make', 'serial'];
const low = s => String(s || '').trim().toLowerCase();

// Which saved machine a row is: the same serial, or the same name where one
// of the two has no serial yet (that is how a serial gets added by upload).
function matchOf(existing, row) {
  if (row.serial) {
    const bySerial = existing.find(m => low(m.serial) === low(row.serial));
    if (bySerial) return { machine: bySerial };
    const named = existing.filter(m => !m.serial && low(m.name) === low(row.name));
    return named.length === 1 ? { machine: named[0] } : {};
  }
  const named = existing.filter(m => !m.serial && low(m.name) === low(row.name));
  if (named.length > 1) return { why: `${named.length} machines are called "${row.name}". Give its serial number` };
  return named.length ? { machine: named[0] } : {};
}

export function compareUpload(existing, rows) {
  const result = { added: [], changed: [], unchanged: [], invalid: [] };
  const keys = new Map(existing.map(m => [low(m.id || machineKey(m)), m]));
  const seen = new Map();
  for (const row of rows) {
    const workshop = WORKSHOPS.find(w => w.toLowerCase() === row.workshop.toLowerCase());
    const split = Object.entries(SPLIT_WORKSHOPS).find(([old]) => old.toLowerCase() === row.workshop.toLowerCase());
    if (!row.name || !workshop) {
      result.invalid.push({ ...row, why: !row.name ? 'No equipment name'
        : split ? `"${split[0]}" is now two workshops: put ${split[1][0]} or ${split[1][1]}` : `Unknown workshop "${row.workshop}"` });
      continue;
    }
    const clean = { workshop, name: row.name, make: row.make, serial: row.serial };
    const key = machineKey(clean);
    if (seen.has(low(key))) {
      result.invalid.push({ ...row, why: row.serial ? `Serial number ${key} is also on line ${seen.get(low(key))}` : `The name is also on line ${seen.get(low(key))}. Add the serial number or make the name different` });
      continue;
    }
    const { machine: old, why } = matchOf(existing, clean);
    if (why) { result.invalid.push({ ...row, why }); continue; }
    const holder = keys.get(low(key));
    if (holder && holder !== old) {
      result.invalid.push({ ...row, why: row.serial ? `Serial number ${key} is already on ${holder.name}` : 'Another saved machine already has this name. Add the serial number or make the name different' });
      continue;
    }
    seen.set(low(key), row.line);
    if (old) {
      const saved = { ...clean, id: key, was: old.id || machineKey(old) };
      (FIELDS.some(f => (old[f] || '') !== clean[f]) ? result.changed : result.unchanged).push(saved);
    } else {
      result.added.push({ ...clean, id: key });
    }
  }
  return result;
}
