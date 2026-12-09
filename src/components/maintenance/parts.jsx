// Pieces shared by the maintenance screens.
import { useState } from 'react';
import { PROGRESS_STEPS, STATUS, progressOf, urgencyOf, spareTotal, WORK_TYPES, jobSerial, HSE_CATEGORIES, LIKELIHOODS, RISK_TONES, riskOf, hseSummary, FILE_KINDS, FILE_MAX_BYTES } from '../../data/maintenance';

export const when = ms => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function lasted(from, to = Date.now()) {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return h < 48 ? `${h} h ${mins % 60} min` : `${Math.floor(h / 24)} days ${h % 24} h`;
}

export function Field({ label, children, wide = false }) {
  return (
    <label className={`kmc-field${wide ? ' mx-wide' : ''}`}>
      <span className="kmc-label">{label}</span>
      {children}
    </label>
  );
}

export function Select({ value, onChange, options, placeholder, ...rest }) {
  return (
    <select className="kmc-input" value={value} onChange={e => onChange(e.target.value)} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map(o => (typeof o === 'string'
        ? <option key={o} value={o}>{o}</option>
        : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  );
}

export function Chips({ options, value, onToggle, label }) {
  return (
    <div className="mx-chips" role="group" aria-label={label}>
      {options.map(o => {
        const item = typeof o === 'string' ? { value: o, label: o } : o;
        const on = Array.isArray(value) ? value.includes(item.value) : value === item.value;
        return <button key={item.value} type="button" className="mx-chip" aria-pressed={on} onClick={() => onToggle(item.value)}>{item.label}</button>;
      })}
    </div>
  );
}

export function Urgency({ id }) {
  const u = urgencyOf(id);
  return <span className="mx-urgency" style={{ background: u.colour }}>{u.label}</span>;
}

export function Progress({ job }) {
  const step = progressOf(job);
  const label = STATUS[job.status]?.label || job.status;
  return (
    <div className="mx-progress">
      <div className="mx-progress-bar" role="img" aria-label={`${label}: step ${step} of ${PROGRESS_STEPS.length}`}>
        {PROGRESS_STEPS.map((name, i) => <i key={name} title={name} className={i < step ? 'done' : ''} style={{ '--n': i }} />)}
      </div>
      <span className={`mx-state mx-${job.status}`}>{label}{job.status !== 'sent' && job.status !== 'cancelled' && !job.approvedAt ? ', approval still needed' : ''}</span>
    </div>
  );
}

const Row = ({ k, v }) => (v ? <><dt>{k}</dt><dd>{v}</dd></> : null);

export function RiskBadge({ risk }) {
  if (!risk) return null;
  return <span className="mx-risk" style={{ background: RISK_TONES[risk.level] }}>{risk.level} risk {risk.score}</span>;
}

/** IMS 5.2: tick each category the job touches, give its severity, then the likelihood. */
export function HsePicker({ hse = {}, likelihood = 0, onChange }) {
  const ticked = HSE_CATEGORIES.filter(c => hse[c.id]);
  const risk = riskOf(hse, likelihood);
  const setSeverity = (id, n) => {
    const next = { ...hse };
    if (n) next[id] = n; else delete next[id];
    onChange({ hse: next, likelihood: Object.keys(next).length ? likelihood : 0 });
  };
  return (
    <fieldset className="mx-hse">
      <legend className="kmc-label">Health, safety and environment (IMS risk)</legend>
      <p className="mx-hint">Tick every area this fault could affect and say how badly. Leave all clear if none.</p>
      {HSE_CATEGORIES.map(c => (
        <div key={c.id} className="mx-hse-row">
          <label className="mx-check">
            <input type="checkbox" checked={!!hse[c.id]} onChange={e => setSeverity(c.id, e.target.checked ? 1 : 0)} />
            {c.label}
          </label>
          {hse[c.id] ? (
            <select className="kmc-input" aria-label={`${c.label} severity`} value={hse[c.id]} onChange={e => setSeverity(c.id, Number(e.target.value))}>
              {c.levels.map((name, i) => <option key={name} value={i + 1}>{i + 1}. {name}</option>)}
            </select>
          ) : null}
        </div>
      ))}
      {ticked.length > 0 && (
        <div className="mx-hse-row">
          <span className="kmc-label">How likely</span>
          <select className="kmc-input" aria-label="Likelihood" value={likelihood || ''} onChange={e => onChange({ hse, likelihood: Number(e.target.value) })}>
            <option value="">Choose likelihood</option>
            {LIKELIHOODS.map((name, i) => <option key={name} value={i + 1}>{i + 1}. {name}</option>)}
          </select>
          {risk ? <RiskBadge risk={risk} /> : <small className="mx-hint">Choose the likelihood to see the risk score.</small>}
        </div>
      )}
    </fieldset>
  );
}

const size = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Picks files of one kind, checked before they are sent. */
export function FilePick({ kind, label, onPick, multiple = true }) {
  const [error, setError] = useState('');
  const spec = FILE_KINDS[kind];
  const pick = e => {
    const files = [...e.target.files];
    e.target.value = '';
    const wrong = files.find(f => !spec.test.test(f.name));
    const big = files.find(f => f.size > FILE_MAX_BYTES);
    if (wrong) { setError(`${wrong.name}: that type of file is not accepted here.`); return; }
    if (big) { setError(`${big.name} is too large. Keep each file under 15 MB.`); return; }
    setError('');
    onPick(files);
  };
  return (
    <span className="mx-filepick">
      <label className="kmc-btn sm">
        {label}
        <input type="file" hidden accept={spec.accept} multiple={multiple} onChange={pick} aria-label={label} />
      </label>
      {error && <span className="mx-error" role="alert">{error}</span>}
    </span>
  );
}

/** Files waiting to be sent with a form. */
export function PendingFiles({ files, onRemove }) {
  if (!files.length) return null;
  return (
    <ul className="mx-files">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`}>
          <span>{f.name} <small>{size(f.size)}</small></span>
          <button type="button" className="kmc-btn sm ghost" onClick={() => onRemove(i)}>Remove</button>
        </li>
      ))}
    </ul>
  );
}

/** Sends files one after another; returns the first error, if any. */
export async function sendFiles(store, jobId, kind, files) {
  for (const f of files) {
    const r = await store.upload(jobId, kind, f);
    if (!r.ok) return `${f.name}: ${r.error}`;
  }
  return '';
}

/** The files kept with a job, to download; and, where allowed, to add or remove. */
export function Attachments({ job, store, add = [], chief = false }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const files = job.files || [];
  const me = store?.me?.name;
  const run = async (what, work) => {
    setBusy(what); setError('');
    const r = await work();
    setBusy('');
    if (r && r.ok === false) setError(r.error);
    if (typeof r === 'string' && r) setError(r);
  };
  if (!files.length && !add.length) return null;
  return (
    <div className="mx-attachments">
      <span className="kmc-label">Attachments</span>
      {files.length ? (
        <ul className="mx-files">
          {files.map(f => (
            <li key={f.id}>
              <span><b>{FILE_KINDS[f.kind]?.label || f.kind}</b> {f.name} <small>{size(f.size)}, {f.by}</small></span>
              <button type="button" className="kmc-btn sm" disabled={!!busy} onClick={() => run(f.id, () => store.download(job.id, f))}>
                {busy === f.id ? 'Getting…' : 'Download'}
              </button>
              {(chief || f.by === me) && add.includes(f.kind) && (
                <button type="button" className="kmc-btn sm ghost" disabled={!!busy} onClick={() => run(f.id, () => store.removeFile(job.id, f.id))}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      ) : <small className="mx-hint">No files yet.</small>}
      {add.length > 0 && (
        <div className="mx-actions">
          {add.map(kind => (
            <FilePick key={kind} kind={kind} label={busy === kind ? 'Sending…' : FILE_KINDS[kind].add}
              onPick={list => run(kind, () => sendFiles(store, job.id, kind, list))} />
          ))}
        </div>
      )}
      {error && <span className="mx-error" role="alert">{error}</span>}
    </div>
  );
}

export function JobDetails({ job }) {
  const type = WORK_TYPES.find(t => t.id === job.workType)?.label;
  return (
    <div className="mx-details">
      <dl>
        <Row k="Requested by" v={`${job.name}${job.designation ? `, ${job.designation}` : ''}`} />
        <Row k="Department" v={job.department} />
        <Row k="Email" v={job.email} />
        <Row k="Sent" v={when(job.requestedAt)} />
        <Row k="Station" v={job.station || job.stationCode} />
        <Row k="Custodian" v={[job.custodian, job.custodianDesignation].filter(Boolean).join(', ')} />
        <Row k="Problem" v={[(job.chips || []).join(', '), job.problem].filter(Boolean).join('. ')} />
        <Row k="HSE (IMS)" v={job.risk && `${hseSummary(job)}. Likelihood ${job.likelihood} (${LIKELIHOODS[job.likelihood - 1]}). ${job.risk.level} risk, score ${job.risk.score}`} />
        <Row k="Approved by" v={job.approvedBy && `${job.approvedBy}, ${when(job.approvedAt)}`} />
        <Row k="Received by maintenance" v={when(job.receivedAt)} />
        <Row k="Work order" v={job.woId && `${job.woId}, ${when(job.orderedAt)}`} />
        <Row k="Type" v={[type, job.typeOfIssue].filter(Boolean).join(', ')} />
        <Row k="Assigned to" v={job.technicianName} />
        <Row k="Task" v={job.task} />
        <Row k="Task of work order" v={job.parentWoId} />
        <Row k="Needed by" v={job.dateNeeded} />
        <Row k="Instructions" v={job.instructions} />
        <Row k="Repair started" v={when(job.startedAt)} />
        <Row k="Completed" v={job.completedAt ? `${when(job.completedAt)} (${lasted(job.startedAt || job.completedAt, job.completedAt)}), ${job.completedBy}` : ''} />
        <Row k="Work done" v={job.workDone} />
        <Row k="Left incomplete" v={job.incomplete} />
        <Row k="Tools used" v={job.tools} />
        <Row k="Remarks" v={job.remarks} />
        <Row k="Safety incident" v={job.safetyIncident ? 'Yes' : ''} />
        <Row k="Spares and labour" v={job.spares?.length ? `${job.spares.map(s => `${s.description} x ${s.qty}`).join(', ')}: UGX ${spareTotal(job.spares).toLocaleString('en-US')}` : ''} />
        <Row k="Signed off by" v={job.closedBy && `${job.closedBy}, ${when(job.closedAt)}`} />
        <Row k="Comment" v={job.comment} />
      </dl>
    </div>
  );
}

export function JobCard({ job, children, open: startOpen = false, index = 0, store = null, attach = [], chief = false }) {
  const [open, setOpen] = useState(startOpen);
  const u = urgencyOf(job.urgency);
  return (
    <article className="kmc-panel mx-card" style={{ '--tone': u.colour, '--n': Math.min(index, 10) }}>
      <button type="button" className="mx-card-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="mx-card-title">
          <strong>{job.machineName}</strong>
          <small>{[job.woId && `WO ${job.woId}`, job.parentWoId && `task of ${job.parentWoId}`, (job.files || []).length && `${job.files.length} file${job.files.length > 1 ? 's' : ''}`, jobSerial(job) && `SN ${jobSerial(job)}`, job.workshop, when(job.requestedAt), job.outOfHours && 'Out of hours'].filter(Boolean).join(' · ')}</small>
        </span>
        <span className="mx-card-tags">
          <RiskBadge risk={job.risk} />
          <Urgency id={job.urgency} />
        </span>
      </button>
      <Progress job={job} />
      {open && <JobDetails job={job} />}
      {open && store && <Attachments job={job} store={store} add={attach} chief={chief} />}
      {children && <div className="mx-actions">{children}</div>}
    </article>
  );
}

/** A comment (or PIN) asked for in place, before a step that needs it. */
export function Ask({ label, button, needsText = true, canSign = false, onDone, tone = '' }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    if (needsText && !text.trim()) { setError('Add a comment saying why.'); return; }
    setBusy(true);
    const r = await onDone(text.trim(), pin);
    setBusy(false);
    if (r && !r.ok) { setError(r.error); return; }
    setOpen(false); setText(''); setPin(''); setError('');
  };
  if (!needsText && !canSign) {
    return (
      <>
        <button type="button" className={`kmc-btn sm ${tone}`} disabled={busy} onClick={go}>{label}</button>
        {error && <span className="mx-error" role="alert">{error}</span>}
      </>
    );
  }
  if (!open) return <button type="button" className={`kmc-btn sm ${tone}`} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <div className="mx-ask">
      {needsText && <input className="kmc-input" aria-label="Comment" placeholder="Why?" value={text} onChange={e => setText(e.target.value)} />}
      {canSign && <input className="kmc-input mx-pin" aria-label="Signing PIN" type="password" inputMode="numeric" maxLength={4} autoComplete="off" placeholder="PIN to sign (optional)" value={pin} onChange={e => setPin(e.target.value)} />}
      <button type="button" className="kmc-btn sm primary" disabled={busy} onClick={go}>{button || label}</button>
      <button type="button" className="kmc-btn sm ghost" onClick={() => { setOpen(false); setError(''); }}>Back</button>
      {error && <span className="mx-error" role="alert">{error}</span>}
    </div>
  );
}

export const Empty = ({ children }) => <div className="kmc-panel mx-empty">{children}</div>;
