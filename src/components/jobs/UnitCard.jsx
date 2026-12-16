import { useMemo, useState } from 'react';
import { flatStations, projectRuns, runsWithCards, unitTrack, unitCardProject, unitCardProjectId } from '../../data/projectUnits';
import { unitProjects } from './ProjectUnitStart';
import { workingMinutes } from '../../utils/workTime';
import { SIX } from '../../data/travelCardSeed';
import { fileCard } from '../../data/cardOutbox';
import { sessionUser } from '../../data/session';
import { notifyApprovers, needsApproval, describeCardEmail } from '../../utils/cardEmail';

// The Travel Card for one unit of a project tracked unit by unit (a charger by
// its CIN, a cabinet by its serial). Same four stages as a bus card:
//   Info        project, unit, station, who, clock in and out
//   Activities  each activity's status and, if known, its minutes
//   Downtime    what held the work up (the 6Ms), with minutes per cause
//   Approval    comments, then sent to a supervisor for approval (a
//               supervisor filing their own may approve it at once)
// It is filed as an ordinary Travel Card (project "PU:<id> · <name>"), so it
// appears in Cards and reviews and My Submissions, and is edited the same way.
// Three ways in: closing a timed run (task), filling in past work (legacy),
// and editing a card already filed (edit).

const label = { display: 'block', fontSize: 10, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 };
const inp = { width: '100%', padding: '9px 11px', borderRadius: 10, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit' };
const STAGES = ['Info', 'Activities', 'Downtime', 'Approval'];
const ACT_STATUS = [['complete', 'Complete'], ['incomplete', 'Incomplete'], ['issue', 'Issue noted'], ['rework', 'Rework needed'], ['na', 'N/A']];

const pad = n => String(n).padStart(2, '0');
export const toLocalInput = iso => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
};
const fromLocalInput = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toISOString() : ''; };
const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
  : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`);
const splitNames = t => [...new Set(String(t || '').split(/[,;\n]/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean))];

// Times of a card: worked minutes inside the tracker's working hours.
export function unitCardTimes(clockIn, clockOut) {
  const s = clockIn ? new Date(clockIn) : null, e = clockOut ? new Date(clockOut) : null;
  const w = workingMinutes(s, e);
  return { actual: w.net, gross: w.gross, breaks: Math.max(0, w.gross - w.net) };
}

// What still stops a stage from moving on ('' when it may).
export function unitCardProblem(stage, c) {
  if (stage === 0) {
    if (!c.proc) return 'Choose the project.';
    if (!c.unitId) return `Enter the ${c.proc.unitLabel || 'unit ID'}.`;
    if (!c.station) return 'Choose the station.';
    if (!c.operators.length) return 'Enter who did the work.';
    if (!c.clockIn || !c.clockOut) return 'Enter the clock in and clock out times.';
    if (new Date(c.clockOut) <= new Date(c.clockIn)) return 'Clock out must be after clock in.';
    if (new Date(c.clockOut).getTime() > Date.now() + 5 * 60000) return 'Clock out cannot be in the future.';
    if (!c.times.actual) return 'No working time between clock in and clock out (outside working hours).';
  }
  if (stage === 1) {
    if (!c.acts.length) return 'Add at least one activity.';
    const unset = c.acts.filter(a => !a.status);
    if (unset.length) return `Give a status for: ${unset.map(a => a.name).join(', ')}.`;
  }
  if (stage === 2 && c.hasDowntime && !c.editing) {
    if (!c.causes.length) return 'Pick what caused the downtime, or answer No.';
    if (!c.corrective.trim()) return 'Say what was done about it (corrective action).';
  }
  return '';
}

export default function UnitCard({ catalog, runs = [], cards = [], currentUserName = '', canApprove = false, task = null, editCard = null, onFiled, onSaveEdit, onExit }) {
  const projects = useMemo(() => unitProjects(catalog), [catalog]);
  const editing = !!editCard;
  const seed = editCard || task || {};
  const seedPid = editCard ? unitCardProjectId(editCard.project) : task ? String(task.jobOrderId || '').replace(/^PU:/, '') : (projects.length === 1 ? projects[0].id : '');
  const [pid, setPid] = useState(seedPid);
  const proc = projects.find(p => p.id === pid) || null;
  const stations = useMemo(() => (proc ? flatStations(proc) : []), [proc]);
  const [unit, setUnit] = useState(seed.vin || '');
  const unitId = unit.trim().toUpperCase();
  const listed = proc?.units?.find(u => u.id === unitId) || null;
  const findKey = (code, line) => { const s = stations.find(x => x.code === code && (!line || x.line === line)) || stations.find(x => x.code === code); return s ? `${s.line}|${s.code}` : ''; };
  const [key, setKey] = useState(() => {
    if (!seed.stationCode || !proc) return '';
    const fl = flatStations(proc);
    const s = fl.find(x => x.code === seed.stationCode && x.line === seed.line) || fl.find(x => x.code === seed.stationCode);
    return s ? `${s.line}|${s.code}` : '';
  });
  const station = stations.find(s => `${s.line}|${s.code}` === key) || null;
  const [designed, setDesigned] = useState(() => String(seed.designedTime ?? seed.designedMin ?? '') || '');
  const [clockIn, setClockIn] = useState(toLocalInput(editCard?.clockIn || task?.startedAt || ''));
  const [clockOut, setClockOut] = useState(toLocalInput(editCard?.clockOut || task?.endedAt || (task ? new Date().toISOString() : '')));
  const [opsText, setOpsText] = useState(() => (editCard?.operators?.length ? editCard.operators : [currentUserName]).filter(Boolean).join(', '));

  // Activities: the station's list, plus any added. A timed run brings its ticks.
  const actsFor = (st, prev = []) => {
    const names = st ? (st.activities?.length ? st.activities : [st.name || st.code]) : [];
    const base = names.map(name => prev.find(a => a.name === name) || { name, status: '', min: '', added: false });
    return [...base, ...prev.filter(a => a.added && !names.includes(a.name))];
  };
  const [acts, setActs] = useState(() => {
    if (editCard) {
      const st = editCard.activityStatuses || {}, tm = editCard.activityTimes || {};
      const added = editCard.addedActivities || [];
      return [...new Set([...Object.keys(st), ...added])].map(name => ({ name, status: st[name] || '', min: tm[name] ? String(tm[name]) : '', added: added.includes(name) }));
    }
    if (task) {
      const fl = proc ? flatStations(proc) : [];
      const st = fl.find(x => x.code === task.stationCode) || null;
      const names = st?.activities?.length ? st.activities : [];
      return (task.activities || []).map(a => ({ name: a.name, status: a.doneAt ? 'complete' : '', min: '', added: !names.includes(a.name) }))
        .concat(names.filter(n => !(task.activities || []).some(a => a.name === n)).map(name => ({ name, status: '', min: '', added: false })));
    }
    return [];
  });
  const [newAct, setNewAct] = useState('');

  const [hasDowntime, setHasDowntime] = useState(!!editCard?.hasDowntime);
  const [causes, setCauses] = useState([]);
  const [causeDetail, setCauseDetail] = useState({});
  const [causeMin, setCauseMin] = useState({});
  const [corrective, setCorrective] = useState('');
  const [dtComments, setDtComments] = useState('');

  const [ohs, setOhs] = useState(editCard?.ohsIssue || '');
  const [waste, setWaste] = useState(editCard?.wasteGenerated || '');
  const [comments, setComments] = useState(editCard?.generalComments || '');
  const [reviewer, setReviewer] = useState(editCard?.reviewer || '');
  const [approveNow, setApproveNow] = useState(false);

  const [stage, setStage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [filed, setFiled] = useState(null);

  const ciIso = fromLocalInput(clockIn), coIso = fromLocalInput(clockOut);
  const times = unitCardTimes(ciIso, coIso);
  const designedMin = Number(designed) || 0;
  const over = designedMin > 0 && times.actual > designedMin;
  const operators = splitNames(opsText);
  const allRuns = useMemo(() => (proc ? projectRuns(proc, runsWithCards(runs, cards)) : []), [proc, runs, cards]);
  const track = proc && unitId ? unitTrack(proc, listed || { id: unitId }, allRuns) : null;
  const ctx = { proc, unitId, station, operators, clockIn: ciIso, clockOut: coIso, times, acts, hasDowntime, causes, corrective, editing };
  const problem = unitCardProblem(stage, ctx);

  function chooseProject(v) { setPid(v); setUnit(''); setKey(''); setDesigned(''); setActs([]); }
  function chooseUnit(v) {
    setUnit(v);
    const id = v.trim().toUpperCase();
    if (!proc || !id || key) return;
    const t = unitTrack(proc, { id }, allRuns);
    if (t.at && !t.at.running) chooseStation(findKey(t.at.code, t.at.line));
  }
  function chooseStation(k) {
    setKey(k);
    const s = stations.find(x => `${x.line}|${x.code}` === k);
    setDesigned(s?.minutes ? String(s.minutes) : '');
    setActs(prev => actsFor(s, prev.filter(a => a.added)));
  }
  const setAct = (i, patch) => setActs(as => as.map((a, k) => (k === i ? { ...a, ...patch } : a)));
  function addAct() {
    const n = newAct.trim();
    if (!n || acts.some(a => a.name.toLowerCase() === n.toLowerCase())) return;
    setActs(as => [...as, { name: n, status: '', min: '', added: true }]);
    setNewAct('');
  }
  const toggleCause = m => setCauses(cs => (cs.includes(m) ? cs.filter(x => x !== m) : [...cs, m]));

  function next() {
    if (problem) { setMsg(problem); return; }
    setMsg('');
    // Over the standard time: the downtime stage asks why.
    if (stage === 1 && over && !hasDowntime && !editing) setHasDowntime(true);
    setStage(s => s + 1);
    window.scrollTo(0, 0);
  }

  function buildCard() {
    const statuses = Object.fromEntries(acts.map(a => [a.name, a.status]));
    const actTimes = Object.fromEntries(acts.filter(a => Number(a.min) > 0).map(a => [a.name, Number(a.min)]));
    const approve = canApprove && approveNow;
    return {
      busModel: listed?.variant || proc.name, project: unitCardProject(proc), vin: unitId,
      line: station.line, station: station.name ? `${station.code}: ${station.name}` : station.code, stationCode: station.code,
      operators, hseResources: 0,
      clockIn: ciIso, clockOut: coIso, actualTime: times.actual, designedTime: designedMin, hasDowntime,
      grossTime: times.gross, breakMinutes: times.breaks,
      activityStatuses: statuses, activityTimes: actTimes, addedActivities: acts.filter(a => a.added).map(a => a.name),
      resourcesUsed: {}, otherResources: [],
      ohsIssue: ohs.trim() || null, wasteGenerated: waste.trim(), generalComments: comments.trim() || null,
      reviewer: approve ? currentUserName : reviewer.trim(),
      approvalStatus: approve ? 'approved' : 'pending_review',
      reviewDate: approve ? new Date().toISOString().slice(0, 10) : '',
      reviewComments: '',
    };
  }

  async function submit() {
    for (let s = 0; s < 3; s++) { const p = unitCardProblem(s, ctx); if (p) { setStage(s); setMsg(p); return; } }
    setBusy(true); setMsg('Saving...');
    try {
      if (editing) {
        const wasSentBack = ['rejected', 'pending'].includes(editCard.approvalStatus);
        const { reviewer: _r, reviewDate: _d, reviewComments: _c, ...rest } = buildCard();
        const patch = { ...rest, recordId: editCard.recordId, timestamp: editCard.timestamp, approvalStatus: 'pending_review', ...(wasSentBack ? { reviewDate: '' } : {}) };
        const r = await onSaveEdit(patch);
        if (!r?.ok) throw new Error(r?.error || 'The changes were not saved.');
        const saved = { ...editCard, ...patch };
        setFiled(saved);
        setMsg(wasSentBack ? 'Resubmitted. Awaiting supervisor review.' : 'Changes saved.');
        if (wasSentBack) notifyApprovers(saved).then(rep => setMsg(m => `${m} ${describeCardEmail(rep)}`.trim())).catch(() => {});
      } else {
        const sub = {
          recordId: newId(), timestamp: new Date().toISOString(), ...buildCard(),
          downtime: hasDowntime ? { selMs: causes, subCauses: Object.fromEntries(causes.filter(m => causeDetail[m]).map(m => [m, causeDetail[m]])),
            causeTimes: Object.fromEntries(causes.filter(m => Number(causeMin[m]) > 0).map(m => [m, Number(causeMin[m])])),
            customCauses: [], correctiveAction: corrective.trim(), comments: dtComments.trim() } : null,
          submittedBy: currentUserName || null,
        };
        const r = await fileCard(sub, sessionUser() || localStorage.getItem('kmc_username') || '', task?.id ? { taskId: task.id } : {});
        if (!r.ok) throw new Error(`${r.error || 'Not saved.'} ${r.kept ? 'The card is kept on this device and will be sent again.' : ''}`.trim());
        setFiled(sub);
        setMsg(sub.approvalStatus === 'approved' ? 'Filed and approved.' : 'Filed. Awaiting supervisor approval.');
        onFiled?.(sub, task);
        if (needsApproval(sub)) notifyApprovers(sub).then(rep => setMsg(m => `${m} ${describeCardEmail(rep)}`.trim())).catch(() => {});
      }
      setStage(4);
    } catch (e) { setMsg(`Error: ${e.message}`); }
    setBusy(false);
  }

  if (!projects.length) return (
    <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>
      No project is set up to be tracked unit by unit yet. An admin sets one up in Other Projects, Projects.
    </div>
  );

  const unitWord = proc?.unitLabel || 'Unit ID';
  const heading = editing ? 'Edit project card' : task ? 'Close and file the card' : 'Fill in past work';

  if (stage === 4 && filed) return (
    <div className="kmc-panel" style={{ padding: '18px 20px', display: 'grid', gap: 10 }}>
      <div className="kmc-label" style={{ color: 'var(--accent-text)' }}>Project work</div>
      <h3 style={{ margin: 0, color: 'var(--text-heading)' }}>{filed.stationCode} · {filed.vin}</h3>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{msg}</div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{filed.actualTime} min worked{filed.designedTime ? ` of ${filed.designedTime} min standard` : ''} · {filed.operators.join(', ')}</div>
      <div style={{ display: 'flex', gap: 8 }}><button className="kmc-btn primary" onClick={onExit}>Done</button></div>
    </div>
  );

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="kmc-panel" style={{ padding: '14px 16px' }}>
        <div className="kmc-label" style={{ color: 'var(--accent-text)' }}>Project work</div>
        <h3 style={{ margin: '6px 0 10px', fontSize: 20, color: 'var(--text-heading)' }}>{heading}</h3>
        <div role="tablist" aria-label="Card stages" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {STAGES.map((s, i) => (
            <button key={s} type="button" role="tab" aria-selected={stage === i} className={`kmc-btn${stage === i ? ' primary' : ''}`}
              disabled={i > stage} onClick={() => { setStage(i); setMsg(''); }}>{i + 1}. {s}</button>
          ))}
        </div>
      </div>

      {stage === 0 && (
        <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div>
              <label style={label} htmlFor="uc-project">Project</label>
              <select id="uc-project" style={inp} value={pid} disabled={!!task || editing} onChange={e => chooseProject(e.target.value)}>
                <option value="">Select project…</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
              </select>
            </div>
            <div>
              <label style={label} htmlFor="uc-unit">{unitWord}</label>
              <input id="uc-unit" style={inp} list="uc-units" value={unit} disabled={!proc || !!task} onChange={e => chooseUnit(e.target.value)} placeholder={proc?.units?.length ? `Type or pick (${proc.units.length} listed)` : 'Type the ID'} />
              <datalist id="uc-units">{(proc?.units || []).map(u => <option key={u.id} value={u.id}>{u.variant}</option>)}</datalist>
            </div>
          </div>
          {track && !listed && proc?.units?.length > 0 && <div style={{ fontSize: 12, color: '#f59e0b' }}>{unitId} is not on the project's list. Check the ID.</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12 }}>
            <div>
              <label style={label} htmlFor="uc-station">Station</label>
              <select id="uc-station" style={inp} value={key} disabled={!proc} onChange={e => chooseStation(e.target.value)}>
                <option value="">Select station…</option>
                {proc?.lines.map(l => (
                  <optgroup key={l.line} label={l.line}>
                    {l.stations.map(s => {
                      const st = track?.stations.find(x => x.code === s.code && x.line === l.line)?.state;
                      return <option key={s.code} value={`${l.line}|${s.code}`}>{s.code} · {s.name}{st === 'done' ? ' (done)' : st === 'running' ? ' (running)' : ''}</option>;
                    })}
                  </optgroup>
                ))}
              </select>
            </div>
            <div>
              <label style={label} htmlFor="uc-designed">Standard time (min)</label>
              <input id="uc-designed" style={inp} type="number" min="0" value={designed} onChange={e => setDesigned(e.target.value)} placeholder="optional" />
            </div>
          </div>
          <div>
            <label style={label} htmlFor="uc-ops">Who did the work (names, separated by commas)</label>
            <input id="uc-ops" style={inp} value={opsText} onChange={e => setOpsText(e.target.value)} placeholder="e.g. Amani Kigozi, Juma Okello" />
            {station?.crew && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Crew for this station: {station.crew}</div>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div><label style={label} htmlFor="uc-in">Clock in</label><input id="uc-in" type="datetime-local" style={inp} value={clockIn} onChange={e => setClockIn(e.target.value)} /></div>
            <div><label style={label} htmlFor="uc-out">Clock out</label><input id="uc-out" type="datetime-local" style={inp} value={clockOut} onChange={e => setClockOut(e.target.value)} /></div>
          </div>
          {times.gross > 0 && (
            <div style={{ fontSize: 13, color: over ? '#f59e0b' : 'var(--text-secondary)' }}>
              {times.actual} min worked{times.breaks ? ` (${times.breaks} min of breaks and off hours left out)` : ''}{designedMin ? ` against ${designedMin} min standard` : ''}{over ? ': over the standard, the Downtime stage asks why.' : '.'}
            </div>
          )}
        </div>
      )}

      {stage === 1 && (
        <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{station?.code} · {station?.name}: give each activity a status. Minutes are optional.</div>
          {acts.map((a, i) => (
            <div key={a.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 160px 110px auto', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 13 }}>{a.name}{a.added && <span className="kmc-label" style={{ marginLeft: 6 }}>added</span>}</span>
              <select style={inp} value={a.status} onChange={e => setAct(i, { status: e.target.value })} aria-label={`Status: ${a.name}`}>
                <option value="">Status…</option>
                {ACT_STATUS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
              <input style={inp} type="number" min="0" value={a.min} onChange={e => setAct(i, { min: e.target.value })} placeholder="min" aria-label={`Minutes: ${a.name}`} />
              {a.added ? <button className="kmc-btn ghost" onClick={() => setActs(as => as.filter((_, k) => k !== i))} aria-label={`Remove ${a.name}`}>Remove</button> : <span />}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="kmc-btn ghost" onClick={() => setActs(as => as.map(a => (a.status ? a : { ...a, status: 'complete' })))}>Mark the rest complete</button>
            <input style={{ ...inp, width: 260 }} value={newAct} onChange={e => setNewAct(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addAct(); }} placeholder="Another activity done" aria-label="Another activity" />
            <button className="kmc-btn" onClick={addAct} disabled={!newAct.trim()}>Add</button>
          </div>
        </div>
      )}

      {stage === 2 && (
        <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
          {editing ? (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              {editCard.hasDowntime ? 'This card was filed with downtime. The causes stay as they were filed.' : 'This card was filed with no downtime.'}
            </div>
          ) : (
            <>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Was the work held up (waiting for parts, a tool, a breakdown, a test failure)?{over && <strong style={{ color: '#f59e0b' }}> The work went {times.actual - designedMin} min over the standard.</strong>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className={`kmc-btn${hasDowntime ? ' primary' : ''}`} onClick={() => setHasDowntime(true)}>Yes</button>
                <button className={`kmc-btn${!hasDowntime ? ' primary' : ''}`} onClick={() => setHasDowntime(false)}>No</button>
              </div>
              {hasDowntime && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                    {SIX.map(m => {
                      const on = causes.includes(m.m);
                      return (
                        <div key={m.m} className="kmc-panel" style={{ padding: '10px 12px', borderColor: on ? 'var(--accent-border)' : undefined }}>
                          <label style={{ display: 'flex', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                            <input type="checkbox" checked={on} onChange={() => toggleCause(m.m)} />{m.m}
                          </label>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', margin: '2px 0 6px' }}>{m.d}</div>
                          {on && (
                            <div style={{ display: 'grid', gap: 6 }}>
                              <select style={inp} value={causeDetail[m.m] || ''} onChange={e => setCauseDetail(d => ({ ...d, [m.m]: e.target.value }))} aria-label={`${m.m}: what happened`}>
                                <option value="">What happened…</option>
                                {m.subs.map(s => <option key={s} value={s}>{s}</option>)}
                              </select>
                              <input style={inp} type="number" min="0" value={causeMin[m.m] || ''} onChange={e => setCauseMin(d => ({ ...d, [m.m]: e.target.value }))} placeholder="Minutes lost" aria-label={`${m.m}: minutes lost`} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div><label style={label} htmlFor="uc-corr">Corrective action</label><input id="uc-corr" style={inp} value={corrective} onChange={e => setCorrective(e.target.value)} placeholder="What was done about it" /></div>
                  <div><label style={label} htmlFor="uc-dtc">Comments (optional)</label><input id="uc-dtc" style={inp} value={dtComments} onChange={e => setDtComments(e.target.value)} /></div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {stage === 3 && (
        <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            {unitId} · {station?.code} · {times.actual} min worked{designedMin ? ` of ${designedMin} min standard` : ''} · {acts.filter(a => a.status === 'complete').length} of {acts.length} activities complete{hasDowntime ? ' · downtime noted' : ''}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div><label style={label} htmlFor="uc-ohs">Safety issue (optional)</label><input id="uc-ohs" style={inp} value={ohs} onChange={e => setOhs(e.target.value)} placeholder="Anything unsafe seen" /></div>
            <div><label style={label} htmlFor="uc-waste">Waste (optional)</label><input id="uc-waste" style={inp} value={waste} onChange={e => setWaste(e.target.value)} placeholder="e.g. packaging, cable offcuts" /></div>
          </div>
          <div><label style={label} htmlFor="uc-comments">Comments (optional)</label><input id="uc-comments" style={inp} value={comments} onChange={e => setComments(e.target.value)} /></div>
          {!editing && canApprove && (
            <label style={{ display: 'flex', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={approveNow} onChange={e => setApproveNow(e.target.checked)} />
              Approve it now as {currentUserName || 'the supervisor'}
            </label>
          )}
          {!(canApprove && approveNow) && (
            <div>
              <label style={label} htmlFor="uc-rev">Supervisor to approve (optional)</label>
              <input id="uc-rev" style={inp} value={reviewer} onChange={e => setReviewer(e.target.value)} placeholder="Every Other Projects supervisor is asked" disabled={editing} />
            </div>
          )}
        </div>
      )}

      {msg && <div role="status" style={{ fontSize: 13, color: msg.startsWith('Error:') ? 'var(--accent-text)' : '#f59e0b' }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="kmc-btn ghost" onClick={onExit}>Cancel</button>
        {stage > 0 && <button className="kmc-btn" onClick={() => { setStage(s => s - 1); setMsg(''); }}>Back</button>}
        {stage < 3 && <button className="kmc-btn primary" onClick={next}>Next: {STAGES[stage + 1]}</button>}
        {stage === 3 && <button className="kmc-btn primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : editing ? 'Save and resubmit' : 'Submit for approval'}</button>}
      </div>
    </div>
  );
}
