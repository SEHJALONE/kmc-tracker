import { useMemo, useState } from 'react';
import { projectTrack, PROJECT_STATES } from '../../data/projectProcess';
import { projectUnitsSummary, UNIT_STATES, runsWithCards, unitCardProjectId } from '../../data/projectUnits';
import { groupByKra } from '../../data/jobOrders';
import { useSubmissionsData } from '../../hooks/useSubmissionsData';
import { StatTile, ColumnChart, SectionHead, grad } from '../ui/Charts';
import { fmtClock, useNow } from '../TaskRunner';

// Other Projects dashboard. Every project small, under its KRA (how far the
// whole project is); picking one opens its dashboard:
//   - tracked unit by unit (chargers, cabinets): each unit ID on the process,
//     the running clocks, station times against the standard, the bottleneck
//     and units finished per day
//   - tracked by job orders: where the project is on its lines and stations

const fmtMin = m => {
  const n = Math.round(Number(m) || 0);
  if (!n) return '-';
  const h = Math.floor(n / 60), r = n % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
};
const when = iso => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
const th = { fontSize: 9, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text-muted)', textAlign: 'left', padding: '6px 8px', whiteSpace: 'nowrap' };
const td = { padding: '7px 8px', fontSize: 13, borderTop: '1px solid var(--border-subtle)', verticalAlign: 'middle' };
const DOT = { running: '#10b981', done: '#2563eb', waiting: 'var(--border)' };

function Bar({ pct, color, height = 8 }) {
  return <div className="kmc-track" style={{ flex: 1, height }}><div className="kmc-fill" style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width .4s' }} /></div>;
}

// One row of station dots for a unit.
function Dots({ unit }) {
  return (
    <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
      {unit.stations.map(s => (
        <span key={`${s.line}|${s.code}`} title={`${s.code} ${s.name}: ${s.state}${s.actual ? `, ${fmtMin(s.actual)}` : ''}${s.closedCount > 1 ? `, done ${s.closedCount} times` : ''}`}
          style={{ width: 14, height: 14, borderRadius: 4, background: DOT[s.state], border: s.closedCount > 1 ? '2px solid #f59e0b' : '1px solid var(--border-subtle)',
            animation: s.state === 'running' ? 'pd-pulse 1.6s infinite' : undefined }} />
      ))}
    </div>
  );
}

function UnitDetail({ unit, onBack }) {
  return (
    <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <button className="kmc-btn ghost" onClick={onBack}>← All units</button>
        <strong style={{ fontSize: 16, color: 'var(--accent-text)' }}>{unit.id}</strong>
        {unit.variant && <span style={{ fontSize: 13 }}>{unit.variant}</span>}
        {unit.serial && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Serial {unit.serial}</span>}
        <span style={{ flex: 1 }} />
        <span style={{ fontWeight: 700, color: UNIT_STATES[unit.state][1] }}>{UNIT_STATES[unit.state][0]}</span>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Bar pct={unit.pct} color={UNIT_STATES[unit.state][1]} height={10} /><span style={{ fontSize: 12, minWidth: 40 }}>{unit.pct}%</span></div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
        Started {when(unit.startedAt)}{unit.finishedAt ? ` · finished ${when(unit.finishedAt)} · lead time ${fmtMin(unit.leadMin)} working` : ''} · {fmtMin(unit.actualMin)} worked against {fmtMin(unit.stdDoneMin)} standard for the stations done
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
          <thead><tr><th style={th}>Station</th><th style={th}>Line</th><th style={th}>State</th><th style={th}>Standard</th><th style={th}>Actual</th><th style={th}>Who and when</th></tr></thead>
          <tbody>{unit.stations.map(s => (
            <tr key={`${s.line}|${s.code}`}>
              <td style={td}><strong>{s.code}</strong> <span style={{ color: 'var(--text-secondary)' }}>{s.name}</span></td>
              <td style={{ ...td, fontSize: 12, color: 'var(--text-muted)' }}>{s.line}</td>
              <td style={{ ...td, color: DOT[s.state] === 'var(--border)' ? 'var(--text-muted)' : DOT[s.state], fontWeight: 700, fontSize: 12 }}>{s.state === 'running' ? 'Working' : s.state === 'done' ? (s.closedCount > 1 ? `Done (${s.closedCount} runs)` : 'Done') : 'Waiting'}</td>
              <td style={td}>{fmtMin(s.minutes)}</td>
              <td style={{ ...td, color: s.minutes && s.actual > s.minutes * s.closedCount ? '#dc2626' : undefined }}>{s.state === 'running' ? `${fmtMin(s.running)} so far` : fmtMin(s.actual)}</td>
              <td style={{ ...td, fontSize: 12, color: 'var(--text-secondary)' }}>{s.runs.map(r => `${r.ownerName || r.owner} ${when(r.startedAt)}${r.closedAt ? ` to ${when(r.closedAt)}` : ' (running)'}`).join('; ') || '-'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function UnitProject({ proc, sum, now }) {
  const [filter, setFilter] = useState('');
  const [variant, setVariant] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const variants = [...new Set(sum.units.map(u => u.variant).filter(Boolean))];
  const unitWord = proc.unitLabel || 'Unit';
  const shown = sum.units.filter(u => (!filter || u.state === filter) && (!variant || u.variant === variant) && (!q || u.id.includes(q.trim().toUpperCase())));
  const order = { running: 0, between: 1, waiting: 2, done: 3 };
  const unit = open && sum.units.find(u => u.id === open);
  if (unit) return <UnitDetail unit={unit} onBack={() => setOpen(null)} />;
  const maxLoad = Math.max(1, ...sum.stations.map(s => s.queued + s.running));

  return (
    <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <StatTile label="Project complete" value={`${sum.pct}%`} tone="blue" sub={`${sum.stdEarnedHours} of ${sum.stdTotalHours} standard hours`} />
        <StatTile label="Finished" value={`${sum.done} / ${sum.total}`} tone="lime" sub={`${sum.finishedWeek} in the last 7 days`} />
        <StatTile label="In progress" value={sum.running + sum.between} tone="amber" sub={`${sum.running} working now, ${sum.between} waiting`} />
        <StatTile label="Not started" value={sum.waiting} tone="slate" sub={`${unitWord}s not yet on the line`} />
        <StatTile label="Hours worked" value={sum.actualHours} tone="teal" sub={`${fmtMin(sum.stdPerUnit)} standard per ${unitWord.toLowerCase()}`} />
        <StatTile label="Efficiency" value={sum.efficiency == null ? '-' : `${sum.efficiency}%`} tone={sum.efficiency == null || sum.efficiency >= 90 ? 'lime' : sum.efficiency >= 70 ? 'amber' : 'red'} sub="standard time over time taken" />
        <StatTile label="Average lead time" value={sum.avgLeadMin ? fmtMin(sum.avgLeadMin) : '-'} tone="pink" sub="first start to last close, working time" />
        <StatTile label="Reworked" value={sum.reworked} tone={sum.reworked ? 'red' : 'lime'} sub="units with a station done twice or more" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
        <div className="kmc-panel" style={{ padding: '16px 18px' }}>
          <SectionHead right={<span className="kmc-chip"><span>14 days</span><b style={{ background: grad('lime') }}>{sum.perDay.reduce((n, d) => n + d.value, 0)}</b></span>}>{unitWord}s finished per day</SectionHead>
          <ColumnChart data={sum.perDay.map((d, i) => ({ ...d, label: i % 2 ? '' : d.label, tone: 'lime' }))} height={120} prefix={`pd-${proc.id}`} empty="Nothing finished in the last 14 days" />
        </div>
        <div className="kmc-panel" style={{ padding: '16px 18px', display: 'grid', gap: 8, alignContent: 'start' }}>
          <SectionHead right={<span className="kmc-label">{sum.openRuns.length} running</span>}>Running clocks</SectionHead>
          {!sum.openRuns.length && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Nobody is working on this project right now.</div>}
          {sum.openRuns.map(r => {
            const over = r.designedMin && (now - new Date(r.startedAt).getTime()) / 60000 > r.designedMin;
            return (
              <div key={r.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 13 }}>
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: over ? '#dc2626' : 'var(--text-heading)' }}>{fmtClock(now - new Date(r.startedAt).getTime())}</span>
                <strong style={{ color: 'var(--accent-text)' }}>{r.stationCode}</strong>
                <span>{r.vin}</span>
                <span style={{ color: 'var(--text-muted)' }}>{r.ownerName || r.owner}</span>
                {r.designedMin ? <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>standard {r.designedMin} min</span> : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="kmc-panel" style={{ padding: '14px 16px' }}>
        <SectionHead right={sum.bottleneck ? <span className="kmc-chip"><span>bottleneck {sum.bottleneck.code}</span><b style={{ background: grad('red') }}>{sum.bottleneck.queued + sum.bottleneck.running}</b></span> : null}>Stations</SectionHead>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
            <thead><tr><th style={th}>Station</th><th style={th}>Who</th><th style={th}>Standard</th><th style={th}>Average actual</th><th style={th}>Done</th><th style={th}>Working</th><th style={th}>Waiting for it</th><th style={{ ...th, width: '22%' }}>Load</th></tr></thead>
            <tbody>{sum.stations.map(s => {
              const slow = s.ratio > 1.1;
              return (
                <tr key={`${s.line}|${s.code}`} style={{ background: sum.bottleneck && sum.bottleneck.code === s.code && sum.bottleneck.line === s.line ? 'rgba(220,38,38,0.07)' : undefined }}>
                  <td style={td}><strong>{s.code}</strong> <span style={{ color: 'var(--text-secondary)' }}>{s.name}</span><div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{s.line}</div></td>
                  <td style={{ ...td, fontSize: 12, color: 'var(--text-secondary)' }}>{s.crew || '-'}</td>
                  <td style={td}>{fmtMin(s.minutes)}</td>
                  <td style={{ ...td, color: slow ? '#dc2626' : undefined, fontWeight: slow ? 700 : 400 }}>{fmtMin(s.avgActual)}{s.ratio ? ` (${Math.round(s.ratio * 100)}%)` : ''}</td>
                  <td style={td}>{s.done}</td>
                  <td style={{ ...td, color: s.running ? '#10b981' : undefined, fontWeight: s.running ? 700 : 400 }}>{s.running}</td>
                  <td style={{ ...td, color: s.queued ? '#f59e0b' : undefined, fontWeight: s.queued ? 700 : 400 }}>{s.queued}</td>
                  <td style={td}><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Bar pct={((s.queued + s.running) / maxLoad) * 100} color={grad('amber', 90)} /></div></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        {sum.slowest && sum.slowest.ratio > 1 && <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 8 }}>Slowest against its standard: <strong>{sum.slowest.code}</strong>, {Math.round(sum.slowest.ratio * 100)}% of standard on average.</div>}
      </div>

      <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <SectionHead>{unitWord}s</SectionHead>
          <span style={{ flex: 1 }} />
          {['', 'running', 'between', 'waiting', 'done'].map(s => (
            <button key={s || 'all'} className={`kmc-btn${filter === s ? ' primary' : ' ghost'}`} style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setFilter(s)}>
              {s ? UNIT_STATES[s][0] : 'All'} ({s ? sum[s] : sum.total})
            </button>
          ))}
          {variants.length > 1 && (
            <select aria-label="Variant" value={variant} onChange={e => setVariant(e.target.value)} style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 12 }}>
              <option value="">All variants</option>
              {variants.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          )}
          <input aria-label={`Search ${unitWord}`} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${unitWord}`}
            style={{ padding: '5px 10px', borderRadius: 999, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 12, width: 170 }} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>One square per station: green working, blue done, grey waiting, amber edge done more than once. Click a {unitWord.toLowerCase()} for its times.</div>
        {!sum.units.length && <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No {unitWord.toLowerCase()}s listed yet. Add them in Projects.</div>}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
            <thead><tr><th style={th}>{unitWord}</th><th style={th}>Variant</th><th style={th}>Where</th><th style={th}>Stations</th><th style={{ ...th, width: '18%' }}>Progress</th><th style={th}>Worked</th></tr></thead>
            <tbody>{[...shown].sort((a, b) => order[a.state] - order[b.state] || b.pct - a.pct || a.id.localeCompare(b.id)).map(u => (
              <tr key={u.id} onClick={() => setOpen(u.id)} style={{ cursor: 'pointer' }}>
                <td style={td}><strong style={{ color: 'var(--accent-text)' }}>{u.id}</strong>{u.unlisted && <div style={{ fontSize: 10, color: '#f59e0b' }}>not on the list</div>}</td>
                <td style={{ ...td, fontSize: 12 }}>{u.variant || '-'}</td>
                <td style={{ ...td, fontSize: 12, color: UNIT_STATES[u.state][1], fontWeight: 600 }}>{u.state === 'done' ? 'Finished' : u.at ? `${u.at.running ? 'At' : 'Next'} ${u.at.code}` : '-'}</td>
                <td style={td}><Dots unit={u} /></td>
                <td style={td}><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Bar pct={u.pct} color={UNIT_STATES[u.state][1]} /><span style={{ fontSize: 11, minWidth: 32 }}>{u.pct}%</span></div></td>
                <td style={{ ...td, fontSize: 12 }}>{fmtMin(u.actualMin)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function JobProject({ track }) {
  const [label, color] = PROJECT_STATES[track.state];
  return (
    <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <StatTile label="Project complete" value={`${track.pct}%`} tone="blue" sub={`${track.done} of ${track.total} stations`} />
        <StatTile label="State" value={label} tone="teal" valueColor={color} sub={track.at ? `at ${track.at.code}` : 'not started'} />
        <StatTile label="Job orders" value={track.jobs.length} tone="amber" sub={`${track.runs.length} runs`} />
        <StatTile label="Running now" value={track.open.length} tone="lime" sub={`last activity ${when(track.lastAt)}`} />
      </div>
      {track.lines.map(l => (
        <div key={l.line} style={{ display: 'grid', gap: 4 }}>
          <div className="kmc-label">{l.line}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {l.stations.map(s => (
              <span key={s.code} className="kmc-chip" title={s.name}><span>{s.code}</span><b style={{ background: s.state === 'running' ? grad('lime') : s.state === 'done' ? grad('blue') : grad('slate') }}>{s.state === 'running' ? 'ON' : s.state === 'done' ? 'OK' : '-'}</b></span>
            ))}
          </div>
        </div>
      ))}
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Tracked by job orders: see the Tracker tab for the runs.</div>
    </div>
  );
}

export default function ProjectDashboard({ processes, register = [], jobData }) {
  const now = useNow(1000);
  const { submissions } = useSubmissionsData();
  const retired = new Set(register.filter(p => p.active === false).map(p => p.id));
  const kraOf = id => register.find(r => String(r.id).toUpperCase() === String(id).toUpperCase())?.kra || '';
  const minute = Math.floor(now / 60000);
  // Unit work counts from the filed cards (timed or filled in after the fact)
  // and the clocks still running.
  const runs = useMemo(() => runsWithCards(jobData.runs, submissions), [jobData.runs, submissions]);
  const items = useMemo(() => Object.values(processes || {}).filter(p => !retired.has(p.id)).map(p => (p.independent
    ? { proc: p, kind: 'units', kra: p.kra || kraOf(p.id), sum: projectUnitsSummary(p, runs, Date.now()) }
    : { proc: p, kind: 'jobs', kra: p.kra || kraOf(p.id), track: projectTrack(p, jobData.jobOrders, jobData.runs) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [processes, jobData.jobOrders, runs, register, minute]);
  const [pick, setPick] = useState('');
  const sel = items.find(i => i.proc.id === pick) || null;

  if (!items.length) return (
    <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>
      No project is set up yet. An admin sets one up under Projects: tick "Track each unit by its ID" for chargers, cabinets and other products built in numbers.
    </div>
  );

  // One project, chosen from the list.
  if (sel) {
    const cards = submissions.filter(c => unitCardProjectId(c.project) === sel.proc.id);
    const awaiting = cards.filter(c => c.approvalStatus !== 'approved').length;
    return (
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <style>{'@keyframes pd-pulse { 50% { opacity: .45; } }'}</style>
        <div><button className="kmc-btn ghost" onClick={() => setPick('')}>← All projects</button></div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 20, color: 'var(--text-heading)' }}>{sel.proc.id} · {sel.proc.name}</h2>
          {sel.kra && <span className="kmc-label">{sel.kra}</span>}
          {sel.proc.client && <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>for {sel.proc.client}</span>}
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{sel.proc.lines.map(l => l.line).join(' then ')}</span>
        </div>
        {sel.kind === 'units' && cards.length > 0 && (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{cards.length} card{cards.length === 1 ? '' : 's'} filed · {cards.length - awaiting} approved · {awaiting} awaiting approval</div>
        )}
        {sel.kind === 'units' ? <UnitProject key={sel.proc.id} proc={sel.proc} sum={sel.sum} now={now} /> : <JobProject track={sel.track} />}
        {sel.kind === 'units' && <SocketBarNote />}
      </div>
    );
  }

  const unitItems = items.filter(i => i.kind === 'units');
  const totals = {
    projects: items.length,
    clocks: unitItems.reduce((n, i) => n + i.sum.openRuns.length, 0) + items.filter(i => i.kind === 'jobs').reduce((n, i) => n + i.track.open.length, 0),
    hours: Math.round(unitItems.reduce((n, i) => n + i.sum.actualHours, 0) * 10) / 10,
    finished: items.filter(i => (i.kind === 'units' ? i.sum.total > 0 && i.sum.done === i.sum.total : i.track.state === 'done')).length,
  };
  const groups = groupByKra(items.map(i => ({ id: i.proc.id, kra: i.kra, item: i })));

  // Every project, small, under its KRA. Pick one to see its dashboard.
  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <StatTile label="Projects" value={totals.projects} tone="blue" sub={`${unitItems.length} tracked unit by unit`} />
        <StatTile label="Finished" value={totals.finished} tone="teal" sub="projects complete" />
        <StatTile label="Running clocks" value={totals.clocks} tone="lime" sub="on every project now" />
        <StatTile label="Hours worked" value={totals.hours} tone="pink" sub="on project units, all time" />
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Pick a project to see its dashboard.</div>
      {groups.map(g => (
        <div key={g.kra || '-'} style={{ display: 'grid', gap: 8 }}>
          <div className="kmc-label">{g.kra || 'No KRA'}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
            {g.projects.map(({ item: i }) => {
              const pct = i.kind === 'units' ? i.sum.pct : i.track.pct;
              const color = i.kind === 'units' ? (i.sum.running ? '#10b981' : i.sum.done === i.sum.total && i.sum.total ? '#2563eb' : '#f59e0b') : PROJECT_STATES[i.track.state][1];
              return (
                <button key={i.proc.id} type="button" onClick={() => { setPick(i.proc.id); window.scrollTo(0, 0); }} className="kmc-panel"
                  style={{ textAlign: 'left', padding: '10px 12px', cursor: 'pointer', color: 'inherit', font: 'inherit', display: 'grid', gap: 6, border: '1px solid var(--border-subtle)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: 'var(--accent-text)', fontSize: 12.5 }}>{i.proc.id}</div>
                    <div style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.proc.name}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Bar pct={pct} color={color} /><span style={{ fontSize: 12, fontWeight: 700 }}>{pct}%</span></div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {i.kind === 'units'
                      ? `${i.sum.done} of ${i.sum.total} ${(i.proc.unitLabel || 'unit')}s finished · ${i.sum.openRuns.length} running`
                      : `${i.track.done} of ${i.track.total} stations · ${PROJECT_STATES[i.track.state][0].toLowerCase()}`}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function SocketBarNote() {
  return (
    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
      Times are working time (breaks and non-working hours taken off). Standard times come from the project's process and can be edited under Projects.
    </div>
  );
}
