import { useState } from 'react';
import { KPI_ROWS, WORKSHOPS, machineLabel, periodFor, shiftPeriod } from '../../data/maintenance';
import { downloadReportExcel, downloadReportPdf, reportData } from '../../export/maintenanceReport';
import { StatTile } from '../ui/Charts';
import { Chips, Field, Select } from './parts';

const REPORTED = '#2492b3', RESOLVED = '#d97706';
const FLAG = { met: 'On target', missed: 'Off target', unset: 'Set a figure', none: 'No data' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Ring({ value, label, colour }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  const text = value == null ? 'No data' : `${Math.round(value * 10) / 10}%`;
  return (
    <div className="mx-ring">
      <svg viewBox="0 0 120 120" role="img" aria-label={`${label}: ${text}`}>
        <circle cx="60" cy="60" r="50" stroke="var(--socket-bg)" />
        {pct > 0 && <circle className="arc" cx="60" cy="60" r="50" stroke={colour} strokeDasharray={`${pct * 3.14159} 314.16`} transform="rotate(-90 60 60)" />}
        <text x="60" y="68" style={value == null ? { fontSize: 15 } : undefined}>{text}</text>
      </svg>
      <span className="kmc-label">{label}</span>
    </div>
  );
}

// Targets, budget and planned hours: entered here by the maintenance supervisor.
function Settings({ store }) {
  const [f, setF] = useState(() => ({ ...store.settings, targets: { ...store.settings.targets } }));
  const [message, setMessage] = useState('');
  const set = changes => { setMessage(''); setF(v => ({ ...v, ...changes })); };
  const save = async e => {
    e.preventDefault();
    const r = await store.saveSettings(f);
    setMessage(r.ok ? 'Saved.' : r.error);
  };
  return (
    <details className="kmc-panel mx-panel">
      <summary>Targets, budget and planned hours</summary>
      <form className="mx-form" onSubmit={save}>
        <div className="mx-grid">
          {KPI_ROWS.filter(r => !r.key.startsWith('cost')).map(r => (
            <Field key={r.key} label={`${r.label}: ${r.better === 'lower' ? 'at most' : 'at least'}${r.unit ? ` (${r.unit})` : ''}`}>
              <input className="kmc-input" inputMode="decimal" value={f.targets[r.key] ?? ''} onChange={e => set({ targets: { ...f.targets, [r.key]: e.target.value } })} />
            </Field>
          ))}
          <Field label="Maintenance budget per month (UGX)"><input className="kmc-input" inputMode="numeric" value={f.budgetMonthly ?? ''} onChange={e => set({ budgetMonthly: e.target.value })} /></Field>
          <Field label="Planned hours per day"><input className="kmc-input" inputMode="decimal" value={f.hoursPerDay} onChange={e => set({ hoursPerDay: e.target.value })} /></Field>
          <Field label="Day starts (hour, 0 to 23)"><input className="kmc-input" inputMode="numeric" value={f.startHour} onChange={e => set({ startHour: e.target.value })} /></Field>
        </div>
        <Chips label="Working days" options={DAYS.map((d, i) => ({ value: i, label: d }))} value={f.workDays}
          onToggle={d => set({ workDays: f.workDays.includes(d) ? f.workDays.filter(x => x !== d) : [...f.workDays, d].sort() })} />
        <div className="mx-actions">
          <button type="submit" className="kmc-btn primary">Save figures</button>
          {message && <span role="status">{message}</span>}
        </div>
      </form>
    </details>
  );
}

export default function DashboardTab({ store }) {
  const [period, setPeriod] = useState(() => periodFor('month'));
  const [workshop, setWorkshop] = useState('');
  const [machineId, setMachineId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const options = { jobs: store.jobs, machines: store.machines, settings: store.settings, period, workshop, machineId };
  const d = reportData(options);
  const s = d.summary;
  const tallest = Math.max(1, ...d.trend.flatMap(b => [b.reported, b.resolved]));
  const widest = Math.max(1, ...d.downtime.map(x => x.hours));
  const machines = store.machines.filter(m => !workshop || m.workshop === workshop);

  const download = async (kind, run) => {
    setBusy(kind);
    try { await run(options); setError(''); } catch (e) { setError(`The report could not be made: ${e.message}`); }
    setBusy('');
  };

  return (
    <div>
      <div className="kmc-panel mx-form">
        <Chips label="Report period" value={period.type} onToggle={type => setPeriod(periodFor(type))}
          options={[{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Annual' }]} />
        <div className="mx-toolbar">
          <button type="button" className="kmc-btn sm" aria-label="Earlier period" onClick={() => setPeriod(shiftPeriod(period, -1))}>‹</button>
          <strong aria-live="polite">{period.label}</strong>
          <button type="button" className="kmc-btn sm" aria-label="Later period" disabled={period.end > Date.now()} onClick={() => setPeriod(shiftPeriod(period, 1))}>›</button>
        </div>
        <div className="mx-grid">
          <Field label="Workshop"><Select value={workshop} placeholder="All workshops" options={WORKSHOPS} onChange={w => { setWorkshop(w); setMachineId(''); }} /></Field>
          <Field label="Machine"><Select value={machineId} placeholder="All machines" options={machines.map(m => ({ value: m.id, label: machineLabel(m) }))} onChange={setMachineId} /></Field>
        </div>
        <div className="mx-actions">
          <button type="button" className="kmc-btn primary" disabled={!!busy} onClick={() => download('pdf', downloadReportPdf)}>{busy === 'pdf' ? 'Preparing…' : `Download ${d.kind.toLowerCase()} report`}</button>
          <button type="button" className="kmc-btn" disabled={!!busy} onClick={() => download('xlsx', downloadReportExcel)}>{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</button>
        </div>
        {error && <div className="mx-error" role="alert">{error}</div>}
      </div>

      <div className="mx-two" key={`${period.label}${workshop}${machineId}`}>
        <section className="kmc-panel mx-panel">
          <div className="mx-rings">
            <Ring label="Availability" value={store.machines.length ? d.kpis.availability : null} colour="#20c464" />
            <Ring label="Completion rate" value={s.completionRate} colour={REPORTED} />
            <Ring label="PM compliance" value={d.kpis.pm} colour="#ff9a0a" />
          </div>
        </section>
        <div className="mx-stats" style={{ margin: 0 }}>
          <StatTile label="Issues reported" value={s.reported} tone="teal" sub={`${s.resolved} resolved`} />
          <StatTile label="Pending" value={s.pending} tone="amber" sub={s.pendingRate == null ? 'nothing reported' : `${Math.round(s.pendingRate)}% pending rate`} />
          <StatTile label="Total repair time" value={`${s.repairHours} h`} tone="red" />
          <StatTile label="Mean time to repair" value={s.mttr == null ? 'No data' : `${s.mttr} h`} tone="lime" />
        </div>
      </div>

      <div className="mx-two">
        <section className="kmc-panel mx-panel">
          <h3>Reported and resolved</h3>
          <span className="mx-key"><i style={{ background: REPORTED }} />Reported</span>
          <span className="mx-key"><i style={{ background: RESOLVED }} />Resolved</span>
          <div className="mx-bars" key={period.label}>
            {d.trend.map(b => (
              <div key={b.label} title={`${b.label}: ${b.reported} reported, ${b.resolved} resolved`}>
                <i style={{ height: `${(b.reported / tallest) * 100}%`, background: REPORTED }} />
                <i style={{ height: `${(b.resolved / tallest) * 100}%`, background: RESOLVED }} />
              </div>
            ))}
          </div>
          <div className="mx-axis">{d.trend.map(b => <span key={b.label}>{b.label}<br />{b.reported} / {b.resolved}</span>)}</div>
        </section>
        <section className="kmc-panel mx-panel">
          <h3>Downtime by workshop</h3>
          {!d.downtime.length && <p className="kmc-hint">No downtime recorded.</p>}
          {d.downtime.map(x => (
            <div key={x.workshop} className="mx-hbar">
              <span>{x.workshop}</span>
              <div className="kmc-track"><div className="kmc-fill" style={{ width: `${(x.hours / widest) * 100}%` }} /></div>
              <span className="mx-amount">{x.hours} h</span>
            </div>
          ))}
        </section>
      </div>

      <section className="kmc-panel mx-panel">
        <h3>Key performance indicators</h3>
        <div className="mx-scroll">
          <table className="kmc-table mx-kpis">
            <thead><tr><th>SN</th><th>Metric</th><th>Target</th><th>Value</th><th>Status</th></tr></thead>
            <tbody>
              {d.rows.map(r => (
                <tr key={r.key}><td>{r.sn}</td><td>{r.label}</td><td>{r.target}</td><td><b>{r.value}</b></td><td><span className={`mx-flag ${r.state}`}>{FLAG[r.state]}</span></td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="kmc-hint">Planned time: {store.settings.hoursPerDay} h a day, {(store.settings.workDays || []).map(x => DAYS[x]).join(', ')}, for {machineId ? 'one machine' : `${machines.length} machines`}.</p>
      </section>

      {!store.loading && !store.error && <Settings store={store} />}
    </div>
  );
}
