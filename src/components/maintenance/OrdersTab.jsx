import { useState } from 'react';
import { ISSUE_TYPES, URGENCIES, WORK_TYPES } from '../../data/maintenance';
import { Ask, Chips, Empty, Field, JobCard, JobDetails, Select } from './parts';

const RANK = Object.fromEntries(URGENCIES.map((u, i) => [u.id, i]));
const DAYS_ALLOWED = { critical: 0, high: 1, medium: 7, low: 14 };
const isoDay = (ahead = 0) => new Date(Date.now() + ahead * 86400000 + 3 * 3600000).toISOString().slice(0, 10);

const guessType = job => ((job.chips || []).includes('Routine service due') ? 'preventive' : ['critical', 'high'].includes(job.urgency) ? 'breakdown' : 'scheduled');
const guessIssue = job => {
  const chips = job.chips || [];
  if (chips.includes('Routine service due')) return 'Service';
  if (chips.includes('Electrical fault')) return 'Electrical';
  return 'Mechanical';
};

// FM005, prefilled from the request: the supervisor only chooses who and by when.
function WorkOrderForm({ job, store, onDone }) {
  const [f, setF] = useState(() => ({
    technician: job.technician || '', typeOfIssue: job.typeOfIssue || guessIssue(job), workType: job.workType || guessType(job),
    priority: job.priority || job.urgency, dateNeeded: job.dateNeeded || isoDay(DAYS_ALLOWED[job.urgency] ?? 7),
    instructions: job.instructions || '', machineStopped: !!job.machineStopped,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = changes => setF(v => ({ ...v, ...changes }));
  const openFor = username => store.jobs.filter(j => j.technician === username && ['ordered', 'repairing'].includes(j.status)).length;
  const technician = store.technicians.find(t => t.username === f.technician);

  const issue = async e => {
    e.preventDefault();
    if (!f.technician) { setError('Choose who will do the work.'); return; }
    setBusy(true);
    const r = await store.act(job.id, 'order', f);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onDone(r.job);
  };

  return (
    <form className="kmc-panel mx-form mx-unfold" onSubmit={issue} aria-label={`Work order for ${job.machineName}`}>
      <header className="mx-form-head">
        <h2>Work order {job.woId || ''}</h2>
        <small>KMC.DPN.03/26-FM005</small>
      </header>
      <JobDetails job={job} />
      <div className="mx-grid">
        <Field label="Work assigned to">
          <Select value={f.technician} placeholder="Choose technician" onChange={technician => set({ technician })}
            options={store.technicians.map(t => ({ value: t.username, label: `${t.name} (${openFor(t.username)} open)` }))} />
        </Field>
        <Field label="Technician designation"><input className="kmc-input" value={technician?.designation || ''} readOnly /></Field>
        <Field label="Type of issue"><Select value={f.typeOfIssue} options={ISSUE_TYPES} onChange={typeOfIssue => set({ typeOfIssue })} /></Field>
        <Field label="Date needed"><input className="kmc-input" type="date" value={f.dateNeeded} onChange={e => set({ dateNeeded: e.target.value })} /></Field>
        <Field label="Priority"><Select value={f.priority} options={URGENCIES.map(u => ({ value: u.id, label: `${u.label}: ${u.note}` }))} onChange={priority => set({ priority })} /></Field>
      </div>
      <div className="kmc-label">Type of work</div>
      <Chips label="Type of work" options={WORK_TYPES.map(t => ({ value: t.id, label: t.label }))} value={f.workType} onToggle={workType => set({ workType })} />
      <label className="mx-check"><input type="checkbox" checked={f.machineStopped} onChange={e => set({ machineStopped: e.target.checked })} /> The machine is stopped (counts as downtime)</label>
      <textarea className="kmc-input" aria-label="Instructions" rows={2} placeholder="Instructions for the technician (optional)" value={f.instructions} onChange={e => set({ instructions: e.target.value })} />
      {!store.technicians.length && <div className="mx-error">No one is marked as maintenance technician yet. Tick the role in User Management.</div>}
      {error && <div className="mx-error" role="alert">{error}</div>}
      <div className="mx-actions">
        <button type="submit" className="kmc-btn primary" disabled={busy}>{busy ? 'Saving…' : job.woId ? 'Save changes' : 'Issue work order'}</button>
        <button type="button" className="kmc-btn ghost" onClick={() => onDone(null)}>Back</button>
      </div>
    </form>
  );
}

export default function OrdersTab({ store, onDownload }) {
  const [forming, setForming] = useState(null);
  const [filter, setFilter] = useState('queue');
  const lists = {
    queue: store.jobs.filter(j => j.status === 'received').sort((a, b) => RANK[a.urgency] - RANK[b.urgency] || a.requestedAt - b.requestedAt),
    open: store.jobs.filter(j => ['ordered', 'repairing'].includes(j.status)).sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.orderedAt - b.orderedAt),
    signoff: store.jobs.filter(j => j.status === 'completed').sort((a, b) => a.completedAt - b.completedAt),
    done: store.jobs.filter(j => ['closed', 'cancelled', 'returned'].includes(j.status)).sort((a, b) => b.requestedAt - a.requestedAt),
  };
  const names = { queue: 'New requests', open: 'Open work orders', signoff: 'To sign off', done: 'History' };
  const shown = lists[filter].slice(0, 80);

  return (
    <div>
      <Chips label="Work order lists" value={filter} onToggle={id => { setFilter(id); setForming(null); }}
        options={Object.keys(lists).map(id => ({ value: id, label: `${names[id]} (${lists[id].length})` }))} />
      {!shown.length && <Empty>{store.loading ? 'Loading…' : `Nothing under ${names[filter].toLowerCase()}.`}</Empty>}
      <div className="mx-list">
        {shown.map((job, i) => (forming === job.id ? (
          <WorkOrderForm key={job.id} job={job} store={store} onDone={() => setForming(null)} />
        ) : (
          <JobCard key={job.id} job={job} index={i} open={filter === 'signoff'}>
            {job.status === 'received' && <button type="button" className="kmc-btn sm primary" onClick={() => setForming(job.id)}>Create work order</button>}
            {job.status === 'received' && <Ask label="Return" onDone={comment => store.act(job.id, 'return', { comment })} />}
            {job.status === 'ordered' && <button type="button" className="kmc-btn sm" onClick={() => setForming(job.id)}>Change or reassign</button>}
            {job.status === 'completed' && <Ask label="Approve and close" tone="ok" needsText={false} canSign onDone={(_, pin) => store.act(job.id, 'close', {}, pin)} />}
            {job.status === 'completed' && <Ask label="Send back" onDone={comment => store.act(job.id, 'sendback', { comment })} />}
            {!['closed', 'cancelled'].includes(job.status) && <Ask label="Cancel" tone="danger" onDone={comment => store.act(job.id, 'cancel', { comment })} />}
            <button type="button" className="kmc-btn sm ghost" onClick={() => onDownload(job)}>{job.woId ? 'Download forms' : 'Download request'}</button>
          </JobCard>
        )))}
      </div>
    </div>
  );
}
