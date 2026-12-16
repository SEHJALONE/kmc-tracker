import { useMemo, useState } from 'react';
import { flatStations, projectRuns, runsWithCards, unitTrack, unitCardProject, unitCardProjectId } from '../../data/projectUnits';
import { unitProjects } from './ProjectUnitStart';
import { workingMinutes } from '../../utils/workTime';
import { SIX } from '../../data/travelCardSeed';
import { fileCard } from '../../data/cardOutbox';
import { sessionUser } from '../../data/session';
import { notifyApprovers, needsApproval, describeCardEmail } from '../../utils/cardEmail';
import { makeTheme } from '../TravelCard';
import { TRAVEL_CARD_DOC } from '../../data/travelCardRef';

// The Travel Card for one unit of a project tracked unit by unit (a charger by
// its CIN, a cabinet by its serial). Same template and steps as the bus card:
//   Identity    project, unit, station, operators
//   Activities  clock in and out, each activity's status, HSE and notes
//   Downtime    only when the work ran over its standard time: the 6Ms,
//               the minutes each cost, corrective action
//   Sign-off    approvers only (a general user's card goes straight to
//               review, as on a bus card): reviewer, decision, date
//   Done        the summary
// It is filed as an ordinary Travel Card (project "PU:<id> · <name>"), so it
// appears in Cards and reviews and My Submissions, and is edited the same way.
// Three ways in: closing a timed run (task), filling in past work (legacy),
// and editing a card already filed (edit).

const R = '#dc2626', GR = '#10b981', AM = '#f59e0b';
// The bus card's look (TravelCard.jsx), built from the same theme.
function cardCss(isDark) {
  const T = makeTheme(isDark);
  const scheme = isDark ? 'dark' : 'light';
  const inp = { width: '100%', fontSize: 13, padding: '8px 10px', border: `1px solid ${T.inpBor}`, borderRadius: 4, background: T.inpBg, color: T.text, outline: 'none', boxSizing: 'border-box', fontFamily: T.fm, colorScheme: scheme };
  return {
    T,
    wrap: { maxWidth: 680, margin: '0 auto', padding: '0 0 100px', fontFamily: T.fm, fontSize: 14, color: T.text, background: T.bg, boxSizing: 'border-box' },
    topbar: { display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', borderBottom: `1px solid ${T.border}`, marginBottom: 20, background: T.topbar, flexWrap: 'wrap' },
    logo: { height: 36, width: 'auto', objectFit: 'contain' },
    t1: { fontSize: 17, fontWeight: 800, color: T.text },
    t2: { fontSize: 10, color: T.dimmer, letterSpacing: '0.06em', marginTop: 2 },
    segsWrap: { display: 'flex', gap: 3, marginBottom: 5, padding: '0 20px' },
    seg: { flex: 1, height: 2, borderRadius: 1, background: T.border, transition: 'background .3s' },
    segDone: { background: GR }, segAct: { background: R },
    lblsWrap: { display: 'flex', marginBottom: 22, padding: '0 20px' },
    lbl: { flex: 1, fontSize: 9, textAlign: 'center', color: T.dimmer, letterSpacing: '0.08em', textTransform: 'uppercase' },
    lblAct: { color: T.text, fontWeight: 600 }, lblDone: { color: T.dim },
    card: { border: `1px solid ${T.border}`, borderRadius: 8, padding: '16px 20px', background: T.card, margin: '0 20px 14px' },
    cardHd: { fontSize: 9, fontWeight: 600, color: R, textTransform: 'uppercase', letterSpacing: '0.14em', marginBottom: 14, paddingBottom: 8, borderBottom: '1px solid rgba(220,38,38,0.2)' },
    fld: { marginBottom: 14 },
    lbl_: { display: 'block', fontSize: 10, color: T.muted, letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 5 },
    inp, g2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 },
    stSel: { ...inp, fontSize: 11, padding: '5px 8px', borderRadius: 3, cursor: 'pointer' },
    actRow: { display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: `1px solid ${T.border}` },
    actName: { fontSize: 12, color: T.muted, lineHeight: 1.4 },
    tagRow: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 },
    tag: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, padding: '3px 10px', borderRadius: 3, border: '1px solid rgba(220,38,38,0.3)', background: 'rgba(220,38,38,0.07)', color: '#fca5a5' },
    tagX: { background: 'none', border: 'none', cursor: 'pointer', color: '#fca5a5', fontSize: 14, lineHeight: 1, padding: '0 0 0 3px' },
    addRow: { display: 'flex', gap: 6, marginTop: 8 },
    addInp: { ...inp, flex: 1, fontSize: 12, padding: '7px 10px' },
    addBtn: { fontSize: 11, padding: '7px 13px', border: '1px solid rgba(220,38,38,0.3)', borderRadius: 4, background: 'rgba(220,38,38,0.08)', color: R, cursor: 'pointer', letterSpacing: '0.06em', flexShrink: 0 },
    pill: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '4px 12px', borderRadius: 3, background: 'rgba(16,185,129,0.1)', color: GR, border: '1px solid rgba(16,185,129,0.25)' },
    banner: { display: 'flex', gap: 12, alignItems: 'flex-start', padding: '12px 16px', borderRadius: 6, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)', margin: '0 20px 14px' },
    stat3: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, margin: '0 20px 14px' },
    statC: { borderRadius: 6, padding: 12, textAlign: 'center', background: T.card, border: `1px solid ${T.border}` },
    statV: { fontSize: 28, fontWeight: 700, letterSpacing: '0.04em' },
    statL: { fontSize: 9, color: T.dimmer, marginTop: 3, textTransform: 'uppercase', letterSpacing: '0.1em' },
    sixGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 },
    mCard: { border: `1px solid ${T.border}`, borderRadius: 6, padding: '10px 13px', cursor: 'pointer', background: 'rgba(255,255,255,0.02)' },
    mCardSel: { border: `1px solid ${R}`, background: 'rgba(220,38,38,0.12)' },
    mTitle: { fontSize: 13, fontWeight: 700, letterSpacing: '0.06em' },
    mSub: { fontSize: 10, color: T.dim, marginTop: 3 },
    note: { fontSize: 10, color: T.dimmer, marginTop: 4 },
    confC: { background: T.card, borderRadius: 6, padding: 16, margin: '0 20px 14px', border: `1px solid ${T.border}` },
    confRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '7px 0', borderBottom: `1px solid ${T.border}`, fontSize: 12, gap: 10 },
    confLbl: { color: T.dim, flexShrink: 0, fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em' },
    confVal: { fontWeight: 600, textAlign: 'right', maxWidth: '60%', wordBreak: 'break-word', color: T.text },
    btnP: { width: '100%', padding: '11px 0', background: R, color: '#fff', border: 'none', borderRadius: 4, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: T.fm },
    btnS: { width: '100%', padding: '10px 0', background: 'transparent', color: T.muted, border: `1px solid ${T.inpBor}`, borderRadius: 4, fontSize: 13, cursor: 'pointer', fontFamily: T.fm },
    nav2: { display: 'flex', gap: 8, marginTop: 12, padding: '0 20px' },
  };
}
const ACT_STATUS = [['complete', 'Complete'], ['incomplete', 'Incomplete'], ['issue', 'Issue noted'], ['rework', 'Rework needed'], ['na', 'N/A']];

const pad = n => String(n).padStart(2, '0');
export const toLocalInput = iso => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
};
const fromLocalInput = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toISOString() : ''; };
const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
  : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`);

// Times of a card: worked minutes inside the tracker's working hours.
export function unitCardTimes(clockIn, clockOut) {
  const s = clockIn ? new Date(clockIn) : null, e = clockOut ? new Date(clockOut) : null;
  const w = workingMinutes(s, e);
  return { actual: w.net, gross: w.gross, breaks: Math.max(0, w.gross - w.net) };
}

// What still stops a stage from moving on ('' when it may).
export function unitCardProblem(stage, c) {
  if (stage === 'identity') {
    if (!c.proc) return 'Choose the project.';
    if (!c.unitId) return `Enter the ${c.proc.unitLabel || 'unit ID'}.`;
    if (!c.station) return 'Choose the station.';
    if (!c.operators.length) return 'Add who did the work.';
  }
  if (stage === 'activities') {
    if (!c.clockIn || !c.clockOut) return 'Enter the clock in and clock out times.';
    if (new Date(c.clockOut) <= new Date(c.clockIn)) return 'Clock out must be after clock in.';
    if (new Date(c.clockOut).getTime() > Date.now() + 5 * 60000) return 'Clock out cannot be in the future.';
    if (!c.times.actual) return 'No working time between clock in and clock out (outside working hours).';
    if (!c.acts.length) return 'Add at least one activity.';
    const unset = c.acts.filter(a => !a.status);
    if (unset.length) return `Give a status for: ${unset.map(a => a.name).join(', ')}.`;
  }
  if (stage === 'downtime' && c.hasDowntime && !c.editing) {
    if (!c.causes.length) return 'Pick the root cause of the time lost.';
    if (!c.corrective.trim()) return 'Say what was done about it (corrective action).';
  }
  if (stage === 'signoff' && c.approver) {
    if (!c.reviewer) return 'Enter a reviewer name.';
    if (!c.appStatus) return 'Select an approval status.';
  }
  return '';
}

// The steps this card shows: Downtime only when the work ran over its
// standard time; Sign-off only for approvers.
export function unitCardSteps({ over, approver }) {
  return ['identity', 'activities', ...(over ? ['downtime'] : []), ...(approver ? ['signoff'] : []), 'done'];
}
const STEP_LABEL = { identity: 'Identity', activities: 'Activities', downtime: 'Downtime', signoff: 'Sign-off', done: 'Done' };

export default function UnitCard({ catalog, runs = [], cards = [], currentUserName = '', canApprove = false, task = null, editCard = null, onFiled, onSaveEdit, onExit, theme = null }) {
  const isDark = (theme || (typeof document !== 'undefined' && document.documentElement.dataset.theme) || 'dark') !== 'light';
  const css = cardCss(isDark);
  const T = css.T;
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
  const [ops, setOps] = useState(() => (editCard?.operators?.length ? editCard.operators : [currentUserName]).filter(Boolean));
  const [newOp, setNewOp] = useState('');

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

  const [causes, setCauses] = useState([]);
  const [causeDetail, setCauseDetail] = useState({});
  const [causeMin, setCauseMin] = useState({});
  const [corrective, setCorrective] = useState('');
  const [dtComments, setDtComments] = useState('');

  const [ohs, setOhs] = useState(editCard?.ohsIssue || '');
  const [waste, setWaste] = useState(editCard?.wasteGenerated || '');
  const [comments, setComments] = useState(editCard?.generalComments || '');
  // Sign-off (approvers only, as on the bus card).
  const approver = canApprove && !editCard;
  const [reviewer, setReviewer] = useState(currentUserName || '');
  const [appStatus, setAppStatus] = useState('');
  const [revDate, setRevDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [revComments, setRevComments] = useState('');

  const [stage, setStage] = useState('identity');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [filed, setFiled] = useState(null);

  const ciIso = fromLocalInput(clockIn), coIso = fromLocalInput(clockOut);
  const times = unitCardTimes(ciIso, coIso);
  const designedMin = Number(designed) || 0;
  // Downtime is logged only when the work ran over its standard time.
  const over = designedMin > 0 && times.actual > designedMin;
  const hasDowntime = editCard ? !!editCard.hasDowntime : over;
  const steps = unitCardSteps({ over: editCard ? hasDowntime : over, approver });
  const operators = ops;
  const allRuns = useMemo(() => (proc ? projectRuns(proc, runsWithCards(runs, cards)) : []), [proc, runs, cards]);
  const track = proc && unitId ? unitTrack(proc, listed || { id: unitId }, allRuns) : null;
  const ctx = { proc, unitId, station, operators, clockIn: ciIso, clockOut: coIso, times, acts, hasDowntime, causes, corrective, editing, approver, reviewer: reviewer.trim(), appStatus };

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
  function addOp() {
    const n = newOp.replace(/\s+/g, ' ').trim();
    if (n && !ops.some(o => o.toLowerCase() === n.toLowerCase())) setOps(o => [...o, n]);
    setNewOp('');
  }
  const toggleCause = m => setCauses(cs => (cs.includes(m) ? cs.filter(x => x !== m) : [...cs, m]));
  const goTo = st => { setStage(st); setMsg(''); window.scrollTo(0, 0); };

  // Next step, or file the card when the next step is Done.
  function next() {
    const p = unitCardProblem(stage, ctx);
    if (p) { setMsg(p); return; }
    const nxt = steps[steps.indexOf(stage) + 1];
    if (nxt === 'done') { submit(); return; }
    goTo(nxt);
  }
  function back() {
    const k = steps.indexOf(stage);
    if (k > 0) goTo(steps[k - 1]);
  }

  function buildCard() {
    const statuses = Object.fromEntries(acts.map(a => [a.name, a.status]));
    const actTimes = Object.fromEntries(acts.filter(a => Number(a.min) > 0).map(a => [a.name, Number(a.min)]));
    return {
      busModel: listed?.variant || proc.name, project: unitCardProject(proc), vin: unitId,
      line: station.line, station: station.name ? `${station.code}: ${station.name}` : station.code, stationCode: station.code,
      operators, hseResources: 0,
      clockIn: ciIso, clockOut: coIso, actualTime: times.actual, designedTime: designedMin, hasDowntime,
      grossTime: times.gross, breakMinutes: times.breaks,
      activityStatuses: statuses, activityTimes: actTimes, addedActivities: acts.filter(a => a.added).map(a => a.name),
      resourcesUsed: {}, otherResources: [],
      ohsIssue: ohs.trim() || null, wasteGenerated: waste.trim(), generalComments: comments.trim() || null,
      // A general user's card goes to review; an approver signs it off here.
      reviewer: approver ? reviewer.trim() : null,
      approvalStatus: approver ? appStatus : 'pending_review',
      reviewDate: approver ? revDate : null,
      reviewComments: approver ? (revComments.trim() || null) : null,
    };
  }

  async function submit() {
    for (const st of steps.filter(x => x !== 'done')) { const p = unitCardProblem(st, ctx); if (p) { goTo(st); setMsg(p); return; } }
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
        setMsg('');
        onFiled?.(sub, task);
        if (needsApproval(sub)) notifyApprovers(sub).then(rep => setMsg(describeCardEmail(rep))).catch(() => {});
      }
      goTo('done');
    } catch (e) { setMsg(`Error: ${e.message}`); }
    setBusy(false);
  }

  if (!projects.length) return (
    <div className="kmc-panel" style={{ padding: '14px 16px', fontSize: 13, color: 'var(--text-secondary)' }}>
      No project is set up to be tracked unit by unit yet. An admin sets one up in Other Projects, Projects.
    </div>
  );

  const unitWord = proc?.unitLabel || 'Unit ID';
  const visSeg = steps.indexOf(stage);
  const segStyle = i => ({ ...css.seg, ...(i < visSeg ? css.segDone : i === visSeg ? css.segAct : {}) });
  const lblStyle = i => ({ ...css.lbl, ...(i === visSeg ? css.lblAct : i < visSeg ? css.lblDone : {}) });
  const nextStep = steps[steps.indexOf(stage) + 1];
  const nextLabel = nextStep === 'done'
    ? (editing ? (['rejected', 'pending'].includes(editCard.approvalStatus) ? 'Resubmit for Review →' : 'Save Changes →') : approver ? 'Submit travel card' : 'Submit for Review →')
    : 'Continue →';
  const nav = (
    <>
      {msg && stage !== 'done' && <div role="status" style={{ fontSize: 12, color: msg.startsWith('Error:') ? R : AM, padding: '0 20px', marginTop: 8 }}>{msg}</div>}
      <div style={css.nav2}>
        <button style={{ ...css.btnS, flex: .35 }} onClick={stage === 'identity' ? onExit : back}>{stage === 'identity' ? 'Cancel' : '← Back'}</button>
        <button style={{ ...css.btnP, flex: 1 }} disabled={busy} onClick={next}>{busy ? 'Saving…' : nextLabel}</button>
      </div>
    </>
  );

  return (
    <div style={css.wrap}>
      <div style={css.topbar}>
        <img src={isDark ? '/kmc logo 2.png' : '/kmc logo.png'} alt="KMC" style={css.logo} />
        <div>
          <div style={css.t1}>Production Travel Card</div>
          <div style={css.t2}>{TRAVEL_CARD_DOC} · Project work{editing ? ' · editing' : task ? '' : ' · past work'}</div>
        </div>
      </div>

      <div style={css.segsWrap}>{steps.map((_, i) => <div key={i} style={segStyle(i)} />)}</div>
      <div style={css.lblsWrap}>{steps.map((st, i) => <span key={st} style={lblStyle(i)}>{STEP_LABEL[st]}</span>)}</div>

      {stage === 'identity' && <>
        <div style={css.card}>
          <div style={css.cardHd}>Project</div>
          <div style={css.fld}>
            <label style={css.lbl_} htmlFor="uc-project">Project</label>
            <select id="uc-project" style={css.inp} value={pid} disabled={!!task || editing} onChange={e => chooseProject(e.target.value)}>
              <option value="">Select project…</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.id} · {p.name}</option>)}
            </select>
          </div>
          <div style={{ ...css.fld, marginBottom: 0 }}>
            <label style={css.lbl_} htmlFor="uc-unit">{unitWord}</label>
            <input id="uc-unit" style={css.inp} list="uc-units" value={unit} disabled={!proc || !!task} onChange={e => chooseUnit(e.target.value)} placeholder={proc?.units?.length ? `Type or pick (${proc.units.length} listed)` : 'Type the ID'} />
            <datalist id="uc-units">{(proc?.units || []).map(u => <option key={u.id} value={u.id}>{u.variant}</option>)}</datalist>
            {track && listed?.variant && <div style={css.note}>{listed.variant}</div>}
            {track && !listed && proc?.units?.length > 0 && <div style={{ ...css.note, color: AM }}>{unitId} is not on the project's list. Check the ID.</div>}
          </div>
        </div>

        {proc && <div style={css.card}>
          <div style={css.cardHd}>Station</div>
          <div style={css.fld}>
            <label style={css.lbl_} htmlFor="uc-station">Station</label>
            <select id="uc-station" style={css.inp} value={key} onChange={e => chooseStation(e.target.value)}>
              <option value="">Select station…</option>
              {proc.lines.map(l => (
                <optgroup key={l.line} label={l.line}>
                  {l.stations.map(s => {
                    const st = track?.stations.find(x => x.code === s.code && x.line === l.line)?.state;
                    return <option key={s.code} value={`${l.line}|${s.code}`}>{s.code} · {s.name}{st === 'done' ? ' (done)' : st === 'running' ? ' (running)' : ''}</option>;
                  })}
                </optgroup>
              ))}
            </select>
          </div>
          {station && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ ...css.lbl_, marginBottom: 0 }} htmlFor="uc-designed">Designed time</label>
              <input id="uc-designed" type="number" min="0" style={{ ...css.inp, maxWidth: 90 }} value={designed} onChange={e => setDesigned(e.target.value)} placeholder="min" />
              <span style={{ fontSize: 10, color: T.dim }}>min</span>
              {station.crew && <span style={{ ...css.note, marginTop: 0, marginLeft: 'auto' }}>Crew: {station.crew}</span>}
            </div>
          )}
        </div>}

        {station && <div style={css.card}>
          <div style={css.cardHd}>Operators</div>
          <div style={css.tagRow}>
            {ops.map(o => <span key={o} style={css.tag}>{o}<button style={css.tagX} aria-label={`Remove ${o}`} onClick={() => setOps(x => x.filter(y => y !== o))}>×</button></span>)}
          </div>
          <div style={css.addRow}>
            <input style={css.addInp} value={newOp} onChange={e => setNewOp(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addOp(); }} placeholder="Add operator name…" aria-label="Add operator" />
            <button style={css.addBtn} onClick={addOp}>+ ADD</button>
          </div>
        </div>}
        {nav}
      </>}

      {stage === 'activities' && <>
        <div style={css.card}>
          <div style={css.cardHd}>Clock in / out</div>
          <div style={css.g2}>
            <div><label style={css.lbl_} htmlFor="uc-in">Clock in time</label><input id="uc-in" type="datetime-local" style={css.inp} value={clockIn} onChange={e => setClockIn(e.target.value)} /></div>
            <div><label style={css.lbl_} htmlFor="uc-out">Clock out time</label><input id="uc-out" type="datetime-local" style={css.inp} value={clockOut} onChange={e => setClockOut(e.target.value)} /></div>
          </div>
          {times.gross > 0 && (
            <div style={{ ...css.pill, marginTop: 10, ...(over ? { color: AM, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.25)' } : {}) }}>
              Actual: <strong style={{ marginLeft: 4 }}>{times.actual} min</strong>{designedMin ? ` of ${designedMin} min designed` : ''}
            </div>
          )}
          {times.breaks > 0 && <div style={css.note}>Excludes {times.breaks} min of breaks and non-working hours (gross {times.gross} min).</div>}
        </div>

        <div style={css.card}>
          <div style={{ ...css.cardHd, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>Activities - <span style={{ fontWeight: 400, color: T.dim }}>{station?.code}</span></span>
            {acts.length > 0 && (
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={() => setActs(as => as.map(a => ({ ...a, status: 'complete' })))}
                  style={{ fontSize: 10, padding: '3px 10px', border: '1px solid rgba(16,185,129,0.35)', borderRadius: 3, background: 'rgba(16,185,129,0.08)', color: GR, cursor: 'pointer', letterSpacing: '0.06em' }}>ALL COMPLETE</button>
                <button onClick={() => setActs(as => as.map(a => ({ ...a, status: '' })))}
                  style={{ fontSize: 10, padding: '3px 10px', border: `1px solid ${T.border}`, borderRadius: 3, background: 'transparent', color: T.dim, cursor: 'pointer', letterSpacing: '0.06em' }}>CLEAR</button>
              </div>
            )}
          </div>
          {acts.length === 0 && <div style={{ fontSize: 12, color: T.dim }}>No activities listed for this station - add one below.</div>}
          {acts.length > 0 && <div style={{ ...css.note, marginTop: 0, marginBottom: 4 }}>Minutes per activity are optional - fill them in where you know how long it took.</div>}
          {acts.map((a, i) => (
            <div key={a.name} style={{ ...css.actRow, ...(a.added ? { gridTemplateColumns: '1fr 140px 28px' } : {}), ...(i === acts.length - 1 ? { borderBottom: 'none' } : {}) }}>
              <div style={css.actName}>{a.name}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <select style={css.stSel} value={a.status} onChange={e => setAct(i, { status: e.target.value })} aria-label={`Status: ${a.name}`}>
                  <option value="">Status…</option>
                  {ACT_STATUS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
                <input type="number" min="0" style={{ ...css.stSel, cursor: 'text' }} value={a.min} onChange={e => setAct(i, { min: e.target.value })} placeholder="Time (optional)" aria-label={`Minutes: ${a.name}`} />
              </div>
              {a.added && <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: T.dimmer, fontSize: 16, lineHeight: 1 }} title="Remove activity" aria-label={`Remove ${a.name}`} onClick={() => setActs(as => as.filter((_, k) => k !== i))}>×</button>}
            </div>
          ))}
          <div style={css.addRow}>
            <input style={css.addInp} value={newAct} onChange={e => setNewAct(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addAct(); }} placeholder="Add another activity…" aria-label="Another activity" />
            <button style={css.addBtn} onClick={addAct}>+ ADD</button>
          </div>
        </div>

        <div style={css.card}>
          <div style={css.cardHd}>Health, safety &amp; environment</div>
          <div style={css.fld}><label style={css.lbl_} htmlFor="uc-ohs">OHS issue (optional)</label><input id="uc-ohs" style={css.inp} value={ohs} onChange={e => setOhs(e.target.value)} placeholder="Anything unsafe seen" /></div>
          <div style={{ ...css.fld, marginBottom: 0 }}><label style={css.lbl_} htmlFor="uc-waste">Waste generated</label><input id="uc-waste" style={css.inp} value={waste} onChange={e => setWaste(e.target.value)} placeholder="e.g. packaging, cable offcuts" /></div>
        </div>
        <div style={css.card}>
          <div style={css.cardHd}>Additional notes <span style={{ ...css.mSub, marginLeft: 6 }}>(optional)</span></div>
          <label style={css.lbl_} htmlFor="uc-comments">Comments</label>
          <input id="uc-comments" style={css.inp} value={comments} onChange={e => setComments(e.target.value)} />
        </div>
        {nav}
      </>}

      {stage === 'downtime' && <>
        <div style={css.banner}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: AM, letterSpacing: '0.06em' }}>Station time exceeded</div>
            <div style={{ fontSize: 11, color: AM, marginTop: 3 }}>{editing ? 'The root causes stay as they were filed.' : 'Please identify the root cause below before proceeding.'}</div>
          </div>
        </div>
        <div style={css.stat3}>
          <div style={css.statC}><div style={css.statV}>{designedMin}</div><div style={css.statL}>Designed (min)</div></div>
          <div style={css.statC}><div style={css.statV}>{times.actual}</div><div style={css.statL}>Actual (min)</div></div>
          <div style={css.statC}><div style={{ ...css.statV, color: R }}>+{Math.max(0, times.actual - designedMin)}</div><div style={css.statL}>Downtime (min)</div></div>
        </div>
        {!editing && <>
          <div style={css.card}>
            <div style={css.cardHd}>Root cause - 6Ms <span style={{ fontWeight: 400, textTransform: 'none', opacity: .5, fontSize: 10, letterSpacing: 0 }}>(select all that apply)</span></div>
            <div style={css.sixGrid}>
              {SIX.map(m => (
                <div key={m.m} role="checkbox" aria-checked={causes.includes(m.m)} aria-label={m.m} tabIndex={0}
                  style={{ ...css.mCard, ...(causes.includes(m.m) ? css.mCardSel : {}) }}
                  onClick={() => toggleCause(m.m)} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleCause(m.m); } }}>
                  <div style={css.mTitle}>{m.m}</div>
                  <div style={css.mSub}>{m.d}</div>
                </div>
              ))}
            </div>
          </div>
          {causes.length > 0 && <div style={css.card}>
            <div style={css.cardHd}>Root cause detail <span style={{ fontWeight: 400, textTransform: 'none', opacity: .5, fontSize: 10, letterSpacing: 0 }}>(add the delay each cause took)</span></div>
            {causes.map(m => {
              const md = SIX.find(x => x.m === m);
              return (
                <div key={m} style={{ ...css.fld, borderBottom: `1px solid ${T.border}`, paddingBottom: 10 }}>
                  <label style={css.lbl_}>{m} - specific cause</label>
                  <select style={css.inp} value={causeDetail[m] || ''} onChange={e => setCauseDetail(d => ({ ...d, [m]: e.target.value }))} aria-label={`${m}: what happened`}>
                    <option value="">Select…</option>
                    {md.subs.map(x => <option key={x}>{x}</option>)}
                    <option>Other (see comments)</option>
                  </select>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                    <label style={{ ...css.lbl_, marginBottom: 0 }}>Delay caused</label>
                    <input type="number" min="0" style={{ ...css.inp, maxWidth: 100 }} value={causeMin[m] || ''} onChange={e => setCauseMin(d => ({ ...d, [m]: e.target.value }))} placeholder="min" aria-label={`${m}: minutes lost`} />
                    <span style={{ fontSize: 10, color: T.dim }}>min</span>
                  </div>
                </div>
              );
            })}
          </div>}
          <div style={css.card}>
            <div style={css.cardHd}>Corrective action</div>
            <div style={css.fld}><label style={css.lbl_} htmlFor="uc-corr">Corrective action</label><input id="uc-corr" style={css.inp} value={corrective} onChange={e => setCorrective(e.target.value)} placeholder="What was done about it" /></div>
            <div style={{ ...css.fld, marginBottom: 0 }}><label style={css.lbl_} htmlFor="uc-dtc">Comments (optional)</label><input id="uc-dtc" style={css.inp} value={dtComments} onChange={e => setDtComments(e.target.value)} /></div>
          </div>
        </>}
        {nav}
      </>}

      {stage === 'signoff' && <>
        <div style={css.card}>
          <div style={css.cardHd}>Reviewer sign-off</div>
          <div style={css.fld}><label style={css.lbl_} htmlFor="uc-rev">Reviewer name</label><input id="uc-rev" style={css.inp} value={reviewer} onChange={e => setReviewer(e.target.value)} placeholder="Enter reviewer name…" /></div>
          <div style={css.g2}>
            <div>
              <label style={css.lbl_} htmlFor="uc-status">Approval status</label>
              <select id="uc-status" style={css.inp} value={appStatus} onChange={e => setAppStatus(e.target.value)}>
                <option value="">Select…</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending review</option>
                <option value="rejected">Rejected / Rework required</option>
              </select>
            </div>
            <div><label style={css.lbl_} htmlFor="uc-date">Review date</label><input id="uc-date" type="date" style={css.inp} value={revDate} onChange={e => setRevDate(e.target.value)} /></div>
          </div>
          <div style={{ ...css.fld, marginTop: 14, marginBottom: 0 }}><label style={css.lbl_} htmlFor="uc-revc">Comments (optional)</label><input id="uc-revc" style={css.inp} value={revComments} onChange={e => setRevComments(e.target.value)} placeholder="Any notes from the reviewer…" /></div>
        </div>
        {nav}
      </>}

      {stage === 'done' && filed && <>
        <div style={css.card}>
          <div style={{ textAlign: 'center', padding: '12px 0 6px' }}>
            <div style={{ fontSize: 42, color: filed.approvalStatus === 'pending_review' ? AM : GR }}>✓</div>
            <div style={{ fontSize: 18, fontWeight: 800, marginTop: 8 }}>
              {editing ? 'Changes saved' : filed.approvalStatus === 'pending_review' ? 'Submitted - Pending Review' : 'Travel card submitted'}
            </div>
            {!editing && filed.approvalStatus === 'pending_review' && <div style={{ fontSize: 12, color: AM, marginTop: 6 }}>Your supervisor will review this submission.</div>}
            {msg && <div style={{ fontSize: 11, color: msg.startsWith('Error:') ? R : T.dim, marginTop: 6 }}>{msg}</div>}
            <div style={{ fontSize: 10, color: T.dimmer, marginTop: 5 }}>{new Date(filed.timestamp || Date.now()).toLocaleString()}</div>
          </div>
        </div>
        <div style={css.confC}>
          <div style={css.cardHd}>Station summary</div>
          {[
            ['Project', unitCardProject(proc).replace(/^PU:/, '')],
            [unitWord, filed.vin],
            ['Line', filed.line],
            ['Station', filed.stationCode],
            ['Operators', (filed.operators || []).join(', ') || '-'],
            ['Clock in', filed.clockIn ? new Date(filed.clockIn).toLocaleString() : '-'],
            ['Clock out', filed.clockOut ? new Date(filed.clockOut).toLocaleString() : '-'],
            ['Actual time', `${filed.actualTime} min`],
            ['Designed time', filed.designedTime ? `${filed.designedTime} min` : '-'],
            ['Approval', filed.approvalStatus],
            ...(filed.reviewer ? [['Reviewer', filed.reviewer]] : []),
          ].map(([l, v]) => <div key={l} style={css.confRow}><span style={css.confLbl}>{l}</span><span style={css.confVal}>{v || '-'}</span></div>)}
        </div>
        <div style={css.nav2}><button style={{ ...css.btnP, flex: 1 }} onClick={onExit}>Done</button></div>
      </>}
    </div>
  );
}
