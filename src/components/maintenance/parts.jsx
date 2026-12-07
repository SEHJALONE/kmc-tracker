// Pieces shared by the maintenance screens.
import { useState } from 'react';
import { PROGRESS_STEPS, STATUS, progressOf, urgencyOf, spareTotal, WORK_TYPES, jobSerial } from '../../data/maintenance';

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
        <Row k="Approved by" v={job.approvedBy && `${job.approvedBy}, ${when(job.approvedAt)}`} />
        <Row k="Received by maintenance" v={when(job.receivedAt)} />
        <Row k="Work order" v={job.woId && `${job.woId}, ${when(job.orderedAt)}`} />
        <Row k="Type" v={[type, job.typeOfIssue].filter(Boolean).join(', ')} />
        <Row k="Assigned to" v={job.technicianName} />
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

export function JobCard({ job, children, open: startOpen = false, index = 0 }) {
  const [open, setOpen] = useState(startOpen);
  const u = urgencyOf(job.urgency);
  return (
    <article className="kmc-panel mx-card" style={{ '--tone': u.colour, '--n': Math.min(index, 10) }}>
      <button type="button" className="mx-card-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="mx-card-title">
          <strong>{job.machineName}</strong>
          <small>{[job.woId && `WO ${job.woId}`, jobSerial(job) && `SN ${jobSerial(job)}`, job.workshop, when(job.requestedAt)].filter(Boolean).join(' · ')}</small>
        </span>
        <Urgency id={job.urgency} />
      </button>
      <Progress job={job} />
      {open && <JobDetails job={job} />}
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
