import { useMemo, useState } from 'react';
import { normalizeProjectProcesses } from '../../data/projectProcess';
import { flatStations, projectRuns, unitJobId, unitTrack, UNIT_STATES, unitCardProject } from '../../data/projectUnits';
import { expectedEndFor } from '../TaskRunner';
import GlossButton from '../ui/GlossButton';

// Start work on one unit of a project tracked unit by unit (a charger by its
// CIN, a cabinet by its serial). Pick the project, the unit and the station
// (the next one not done is chosen for you); the standard time is filled in
// from the process and may be changed. The run is an ordinary Start/End task;
// Close opens the Travel Card in its project-unit mode, which goes for approval.

const label = { display: 'block', fontSize: 10, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 };
const inp = { width: '100%', padding: '9px 11px', borderRadius: 10, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit' };

export const unitProjects = catalog => Object.values(normalizeProjectProcesses(catalog?.projectProcesses)).filter(p => p.independent && p.lines.length);

export default function ProjectUnitStart({ catalog, runs = [], openTasks = [], onStart, onBack }) {
  const projects = useMemo(() => unitProjects(catalog), [catalog]);
  const [pid, setPid] = useState(projects.length === 1 ? projects[0].id : '');
  const proc = projects.find(p => p.id === pid) || null;
  const [unit, setUnit] = useState('');
  const [key, setKey] = useState('');          // "line|code"
  const [designed, setDesigned] = useState('');
  const stations = useMemo(() => (proc ? flatStations(proc) : []), [proc]);
  const unitId = unit.trim().toUpperCase();
  const listed = proc?.units?.find(u => u.id === unitId) || null;
  const mineRuns = useMemo(() => (proc ? projectRuns(proc, [...runs, ...openTasks]) : []), [proc, runs, openTasks]);
  const track = proc && unitId ? unitTrack(proc, listed || { id: unitId }, mineRuns) : null;
  const st = stations.find(s => `${s.line}|${s.code}` === key) || null;

  function chooseUnit(v) {
    setUnit(v);
    const id = v.trim().toUpperCase();
    if (!proc || !id) return;
    const t = unitTrack(proc, { id }, mineRuns);
    const next = t.at && !t.at.running ? stations.find(s => s.code === t.at.code && s.line === t.at.line) : null;
    if (next) { setKey(`${next.line}|${next.code}`); setDesigned(next.minutes ? String(next.minutes) : ''); }
  }
  function chooseStation(k) {
    setKey(k);
    const s = stations.find(x => `${x.line}|${x.code}` === k);
    setDesigned(s?.minutes ? String(s.minutes) : '');
  }
  const alreadyRunning = track && st ? track.stations.find(s => s.code === st.code && s.line === st.line)?.state === 'running' : false;

  function start() {
    if (!proc || !st || !unitId) return;
    const startedAt = new Date().toISOString();
    const designedMin = Number(designed) || 0;
    const acts = st.activities?.length ? st.activities : [st.name || st.code];
    onStart({
      project: unitCardProject(proc), busModel: listed?.variant || '', vin: unitId, vins: [unitId],
      line: st.line, station: st.name ? `${st.code}: ${st.name}` : st.code, stationCode: st.code,
      designedMin, startedAt, expectedEnd: expectedEndFor(startedAt, designedMin),
      jobOrderId: unitJobId(proc.id), activities: acts.map(name => ({ name, doneAt: '', added: true })),
    });
  }

  if (!projects.length) return (
    <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>
      <button className="kmc-btn ghost" onClick={onBack} style={{ marginRight: 10 }}>← Back</button>
      No project is set up to be tracked unit by unit yet. An admin sets one up in Other Projects, Projects.
    </div>
  );

  const unitWord = proc?.unitLabel || 'Unit ID';
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="kmc-panel" style={{ padding: '14px 16px' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <button className="kmc-btn ghost" onClick={onBack}>← Back</button>
          <div className="kmc-label" style={{ color: 'var(--accent-text)' }}>Project work</div>
        </div>
        <h3 style={{ margin: '6px 0 4px', fontSize: 20, color: 'var(--text-heading)' }}>Start work on a unit</h3>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Choose the project and the unit you are working on. The next station not yet done is picked for you; change it if you are doing another one.
        </div>
      </div>
      <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <div>
            <label style={label} htmlFor="pu-project">Project</label>
            <select id="pu-project" style={inp} value={pid} onChange={e => { setPid(e.target.value); setUnit(''); setKey(''); setDesigned(''); }}>
              <option value="">Select project…</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
            </select>
          </div>
          <div>
            <label style={label} htmlFor="pu-unit">{unitWord}</label>
            <input id="pu-unit" style={inp} list="pu-units" value={unit} disabled={!proc} onChange={e => chooseUnit(e.target.value)} placeholder={proc?.units?.length ? `Type or pick (${proc.units.length} listed)` : 'Type the ID'} />
            <datalist id="pu-units">{(proc?.units || []).map(u => <option key={u.id} value={u.id}>{u.variant}</option>)}</datalist>
          </div>
        </div>
        {track && (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            {listed ? (listed.variant ? `${listed.variant} · ` : '') : <strong style={{ color: '#f59e0b' }}>Not on the project's list. </strong>}
            <span style={{ color: UNIT_STATES[track.state][1], fontWeight: 700 }}>{UNIT_STATES[track.state][0]}</span>
            {` · ${track.done} of ${track.total} stations done (${track.pct}%)`}
            {track.at && ` · ${track.at.running ? 'working at' : 'next'} ${track.at.code}`}
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12 }}>
          <div>
            <label style={label} htmlFor="pu-station">Station</label>
            <select id="pu-station" style={inp} value={key} disabled={!proc} onChange={e => chooseStation(e.target.value)}>
              <option value="">Select station…</option>
              {proc?.lines.map(l => (
                <optgroup key={l.line} label={l.line}>
                  {l.stations.map(s => {
                    const done = track?.stations.find(x => x.code === s.code && x.line === l.line)?.state;
                    return <option key={s.code} value={`${l.line}|${s.code}`}>{s.code} · {s.name}{done === 'done' ? ' (done)' : done === 'running' ? ' (running)' : ''}</option>;
                  })}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label style={label} htmlFor="pu-designed">Standard time (min)</label>
            <input id="pu-designed" style={inp} type="number" min="0" value={designed} onChange={e => setDesigned(e.target.value)} placeholder="optional" />
          </div>
        </div>
        {st && (
          <>
            {st.crew && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Who: {st.crew}</div>}
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Activities to tick off once the clock runs:</div>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.6 }}>{(st.activities?.length ? st.activities : [st.name || st.code]).map(a => <li key={a}>{a}</li>)}</ol>
          </>
        )}
        {alreadyRunning && <div style={{ fontSize: 12, color: '#f59e0b' }}>Someone already has this station running on {unitId}. Start only if you are working on it too.</div>}
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
          <GlossButton text="START" size={150} live={!!(st && unitId)} onClick={start} disabled={!(st && unitId)} aria-label="Start work on this unit" />
        </div>
      </div>
    </div>
  );
}
