// Maintenance downloads: the month, quarter or annual report (PDF and Excel)
// and the printable FM004 request and FM005 work order, in the look of the
// Travel Card reports (reportKit).
import { TOKENS, css, esc, hero, kpiBand, htmlToPdf, pill, safeName, stamp, topBar } from './reportKit';
import {
  KPI_ROWS, WORK_TYPES, STATUS, computeKpis, downtimeByWorkshop, formatKpi, kpiStatus, spareTotal, trend, urgencyOf, weeklySummary,
  jobSerial, machineLabel, HSE_CATEGORIES, LIKELIHOODS, FILE_KINDS,
} from '../data/maintenance';

const FM004 = 'KMC.DPN.03/26-FM004';
const FM005 = 'KMC.DPN.03/26-FM005';
const date = ms => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const time = ms => (ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
const dateTime = ms => (ms ? `${date(ms)} ${time(ms)}` : '');
const hoursText = (from, to) => (from && to ? `${((to - from) / 3600000).toFixed(1)} h` : '');
const percent = n => (n == null ? 'No data' : `${Math.round(n * 10) / 10}%`);
const STATUS_WORD = { met: ['ok', 'On target'], missed: ['crit', 'Off target'], unset: ['none', 'Set a figure'], none: ['none', 'No data'] };

export function reportData({ jobs, machines, settings, period, workshop = '', machineId = '', now = Date.now() }) {
  const scope = { jobs, machines, settings, period, workshop, machineId, now };
  const kpis = computeKpis(scope);
  const rows = KPI_ROWS.map((row, i) => {
    // The budget is its own target; the other figures use what the supervisor entered.
    const target = row.key === 'cost' ? kpis.budget ?? undefined : row.key === 'costVsBudget' ? (kpis.budget ? 100 : undefined) : settings.targets?.[row.key];
    const value = row.key === 'planned' && kpis.planned != null ? `${kpis.plannedCount} planned, ${kpis.unplannedCount} unplanned (${formatKpi(kpis.planned, '%')})` : formatKpi(kpis[row.key], row.unit);
    return {
      sn: i + 1, ...row, value,
      target: target === undefined || target === null ? 'Set a figure' : `${row.better === 'lower' ? 'At most' : 'At least'} ${formatKpi(Number(target), row.unit)}`,
      state: kpiStatus(kpis[row.key], target, row.better),
    };
  });
  const listed = jobs.filter(j => (!workshop || j.workshop === workshop) && (!machineId || j.machineId === machineId)
    && ((j.requestedAt >= period.start && j.requestedAt < period.end) || (j.completedAt >= period.start && j.completedAt < period.end)))
    .sort((a, b) => a.requestedAt - b.requestedAt);
  const machine = machines.find(m => m.id === machineId);
  return {
    kpis, rows, listed,
    summary: weeklySummary(scope),
    trend: trend(scope),
    downtime: downtimeByWorkshop({ ...scope, jobs: jobs.filter(j => (!workshop || j.workshop === workshop) && (!machineId || j.machineId === machineId)) }),
    scopeName: machine ? machineLabel(machine) : workshop || 'All workshops',
    kind: { month: 'Monthly', quarter: 'Quarterly', year: 'Annual' }[period.type],
  };
}

const table = (head, rows, empty) => (rows.length
  ? `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr data-break>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : `<div class="empty">${esc(empty)}</div>`);
const card = (title, body) => `<div class="card" data-break><h3>${esc(title)}</h3>${body}</div>`;

export function reportHtml(options, theme = 'light') {
  const t = TOKENS[theme];
  const d = reportData(options);
  const { period } = options;
  const s = d.summary;
  const widest = Math.max(1, ...d.downtime.map(x => x.hours));
  return `<div class="rp"><style>${css(t)}</style>
    ${topBar(t, `${d.kind} maintenance report`, [period.label, d.scopeName], 'Maintenance')}
    ${hero({ kicker: `${d.kind} report`, title: period.label, metaHtml: `<b>${esc(d.scopeName)}</b><br>Prepared ${esc(stamp())}`, slim: true })}
    ${kpiBand([
      { lab: 'Availability', val: percent(d.kpis.availability), cls: 'gold' },
      { lab: 'Issues reported', val: s.reported },
      { lab: 'Completion rate', val: percent(s.completionRate) },
      { lab: 'Downtime', val: `${d.kpis.downtime} h` },
      { lab: 'Cost', val: formatKpi(d.kpis.cost, 'UGX'), cls: 'dark' },
    ])}
    ${card('Summary', table(['Issues reported', 'Resolved', 'Pending', 'Completion rate', 'Pending rate', 'Total repair time', 'Mean time to repair'],
      [[s.reported, s.resolved, s.pending, percent(s.completionRate), percent(s.pendingRate), `${s.repairHours} h`, s.mttr == null ? 'No data' : `${s.mttr} h`].map(esc)], ''))}
    ${card('Key performance indicators', table(['SN', 'Metric', 'Target', 'Value', 'Status'],
      d.rows.map(r => [r.sn, esc(r.label), esc(r.target), `<b>${esc(r.value)}</b>`, pill(...STATUS_WORD[r.state])]), ''))}
    ${card('Reported and resolved', table([period.type === 'month' ? 'Days' : 'Month', 'Reported', 'Resolved'], d.trend.map(b => [esc(b.label), b.reported, b.resolved]), ''))}
    ${card('Downtime by workshop', d.downtime.length
      ? d.downtime.map(x => `<div class="msrow" data-break><span class="nm">${esc(x.workshop)}</span><span class="bar"><i style="width:${(x.hours / widest) * 100}%"></i></span><span class="pc">${x.hours} h</span></div>`).join('')
      : '<div class="empty">No downtime recorded.</div>')}
    ${card('Requests and work orders', table(['Work order', 'Machine', 'Workshop', 'Urgency', 'Status', 'Repair', 'Cost (UGX)'],
      d.listed.map(j => [esc(j.woId || '-'), esc(j.machineName), esc(j.workshop), esc(urgencyOf(j.urgency).label), esc(STATUS[j.status]?.label || j.status),
        esc(hoursText(j.startedAt, j.completedAt)), spareTotal(j.spares).toLocaleString('en-US')]), 'Nothing in this period.'))}
    <div class="sign" style="--sn:2" data-break><div>Prepared by (Maintenance engineer)</div><div>Reviewed by</div></div>
  </div>`;
}

export function reportName(options, ext) {
  const d = reportData(options);
  return `KMC_${d.kind}_Maintenance_${safeName(options.period.label)}_${safeName(d.scopeName)}.${ext}`;
}

export async function downloadReportPdf(options) {
  await htmlToPdf(reportHtml(options), { fileName: reportName(options, 'pdf'), footer: 'Maintenance report' });
}

export async function downloadReportExcel(options) {
  const XLSX = await import('xlsx');
  const d = reportData(options);
  const book = XLSX.utils.book_new();
  const add = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  add('KPIs', [[`${d.kind} maintenance report`, options.period.label, d.scopeName], [], ['SN', 'Metric', 'Target', 'Value', 'Status'],
    ...d.rows.map(r => [r.sn, r.label, r.target, r.value, STATUS_WORD[r.state][1]])]);
  const s = d.summary;
  add('Summary', [['Issues reported', s.reported], ['Resolved', s.resolved], ['Pending', s.pending], ['Completion rate %', s.completionRate ?? ''],
    ['Pending rate %', s.pendingRate ?? ''], ['Total repair time (h)', s.repairHours], ['Mean time to repair (h)', s.mttr ?? ''], [],
    ['Period', 'Reported', 'Resolved'], ...d.trend.map(b => [b.label, b.reported, b.resolved])]);
  add('Work orders', [['Work order', 'Requested', 'Serial number', 'Machine', 'Workshop', 'Urgency', 'Type', 'Status', 'Requested by', 'Assigned to', 'Started', 'Completed', 'Repair (h)', 'Cost (UGX)', 'Problem', 'Work done'],
    ...d.listed.map(j => [j.woId || '', dateTime(j.requestedAt), jobSerial(j), j.machineName, j.workshop, urgencyOf(j.urgency).label,
      WORK_TYPES.find(w => w.id === j.workType)?.label || '', STATUS[j.status]?.label || j.status, j.name, j.technicianName || '', dateTime(j.startedAt), dateTime(j.completedAt),
      j.startedAt && j.completedAt ? Math.round((j.completedAt - j.startedAt) / 36000) / 100 : '', spareTotal(j.spares),
      [(j.chips || []).join(', '), j.problem].filter(Boolean).join('. '), j.workDone || ''])]);
  XLSX.writeFile(book, reportName(options, 'xlsx'));
}

// ---- the paper forms -------------------------------------------------------
const kv = pairs => `<dl class="kv">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v || '-')}</dd>`).join('')}</dl>`;
const note = v => `<div class="note">${esc(v || '-')}</div>`;
const signature = (label, name, at, image) => `<div style="border:0;padding:0">
  <div style="border:0;height:44px">${/^data:image\/(png|jpeg);base64,/.test(image || '') ? `<img src="${image}" alt="" style="max-height:44px;max-width:180px">` : ''}</div>
  <div>${esc(label)}: ${esc(name || '')} ${esc(date(at))}</div></div>`;

// IMS 5.2: each category ticked with its severity, the likelihood and the risk.
const hseCard = job => card('Health, safety and environment (IMS risk)', job.risk
  ? kv([...HSE_CATEGORIES.filter(c => job.hse?.[c.id]).map(c => [c.label, `${job.hse[c.id]}: ${c.levels[job.hse[c.id] - 1]}`]),
    ['Likelihood', `${job.likelihood}: ${LIKELIHOODS[job.likelihood - 1] || ''}`], ['Risk score', `${job.risk.score} (${job.risk.level})`]])
  : note('No HSE risk recorded.'));
const filesCard = job => ((job.files || []).length
  ? card('Attachments (kept in the tracker)', table(['Kind', 'File', 'Added by', 'Date'],
    job.files.map(x => [esc(FILE_KINDS[x.kind]?.label || x.kind), esc(x.name), esc(x.by), esc(date(x.at))]), ''))
  : '');

export function requestFormHtml(job, theme = 'light') {
  const t = TOKENS[theme];
  return `<div class="rp"><style>${css(t)}</style>
    ${topBar(t, 'Maintenance request', [FM004, date(job.requestedAt)], 'Maintenance')}
    <div class="grid2" data-break>
      ${card('Requested by', kv([['Name', job.name], ['Department', job.department], ['Email', job.email], ['Designation', job.designation], ['Date', date(job.requestedAt)], ['Time', time(job.requestedAt)]]))}
      ${card('Equipment', kv([['Machine name', job.machineName], ['Serial number', jobSerial(job)], ['Workshop', job.workshop], ['Operator or custodian', job.custodian], ['Designation', job.custodianDesignation], ['Station', job.station || job.stationCode]]))}
    </div>
    ${card('Problem description', note([(job.chips || []).join(', '), job.problem].filter(Boolean).join('\n')))}
    ${hseCard(job)}
    ${card('Urgency', ['critical', 'high', 'medium', 'low'].map(id => { const u = urgencyOf(id); return pill(job.urgency === id ? 'crit' : 'none', `${job.urgency === id ? '[x]' : '[  ]'} ${u.label} (${u.note})`); }).join(' '))}
    ${card('Approval', kv([["Supervisor's name", job.approvedBy], ['Date', date(job.approvedAt)]]) + `<div class="sign" style="--sn:2">${signature('Requester', job.name, job.requestedAt)}${signature('Supervisor', job.approvedBy, job.approvedAt, job.approverSignature)}</div>`)}
    ${card('Response tracking', kv([['Request received', dateTime(job.receivedAt)], ['Work order issued', dateTime(job.orderedAt)], ['Time to first response', hoursText(job.receivedAt, job.startedAt)]]))}
  </div>`;
}

export function workOrderHtml(job, theme = 'light') {
  const t = TOKENS[theme];
  const total = spareTotal(job.spares);
  return `<div class="rp"><style>${css(t)}</style>
    ${topBar(t, `Maintenance work order ${job.woId}`, [FM005, date(job.orderedAt)], 'Maintenance')}
    <div class="grid2" data-break>
      ${card('Requestor', kv([['Name', job.name], ['Email', job.email], ['Designation', job.designation], ['Department', job.department]]))}
      ${card('Machine', kv([['Machine name', job.machineName], ['Serial number', jobSerial(job)], ['Workshop', job.workshop], ['Station', job.station || job.stationCode]]))}
    </div>
    <div class="grid2" data-break>
      ${card('Order', kv([['Work order ID', job.woId], ['Order date', date(job.orderedAt)], ['Priority', urgencyOf(job.priority || job.urgency).label], ['Date needed', job.dateNeeded], ['Date returned', date(job.closedAt)]]))}
      ${card('Assignment', kv([['Type of issue', job.typeOfIssue], ['Type of work', WORK_TYPES.find(w => w.id === job.workType)?.label], ['Work assigned to', job.technicianName], ['Designation', job.technicianDesignation], ['Task', job.task], ['Task of work order', job.parentWoId]]))}
    </div>
    <div class="grid2" data-break>${card('Request description', note([(job.chips || []).join(', '), job.problem, job.instructions].filter(Boolean).join('\n')))}${card('Description of work completed', note(job.workDone))}</div>
    <div class="grid2" data-break>${card('Explanation of incomplete work', note(job.incomplete))}${card('Equipment and tools used', note(job.tools))}</div>
    ${hseCard(job)}
    ${filesCard(job)}
    ${card('Remarks', note([job.remarks, job.safetyIncident ? 'A safety incident was reported on this job.' : ''].filter(Boolean).join('\n')))}
    ${card('Spares and supplies used, and labour', table(['SN', 'Description', 'Qty', 'Price per unit', 'Amount'],
      (job.spares || []).map((r, i) => [i + 1, esc(r.description), r.qty, Number(r.price).toLocaleString('en-US'), spareTotal([r]).toLocaleString('en-US')]), 'None recorded.')
      + `<dl class="kv" style="margin-top:8px"><dt>Total (UGX)</dt><dd>${total.toLocaleString('en-US')}</dd></dl>`)}
    <div class="sign" style="--sn:2" data-break>${signature('Work completed by', job.completedBy, job.completedAt)}${signature('Work approved by', job.closedBy, job.closedAt, job.closerSignature)}</div>
  </div>`;
}

export async function downloadForms(job) {
  const name = safeName(job.woId || job.machineName);
  await htmlToPdf(requestFormHtml(job), { fileName: `KMC_Maintenance_Request_${name}.pdf`, footer: FM004 });
  if (job.woId) await htmlToPdf(workOrderHtml(job), { fileName: `KMC_Work_Order_${name}.pdf`, footer: FM005 });
}
