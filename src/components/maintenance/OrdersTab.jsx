import { useState } from 'react';
import { ISSUE_TYPES, URGENCIES, WORK_TYPES } from '../../data/maintenance';
import { Ask, Attachments, Chips, Empty, Field, JobCard, JobDetails, Select } from './parts';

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

// FM005, prefilled from the request: the supervisor chooses who does what, and by when.
// Each task after the first becomes its own work order for that person.
// `adding` adds more tasks to a work order already issued.
function WorkOrderForm({ job, store, onDone, adding = false }) {
  const needed = job.dateNeeded || isoDay(DAYS_ALLOWED[job.urgency] ?? 7);
  const [f, setF] = useState(() => ({
    typeOfIssue: job.typeOfIssue || guessIssue(job), workType: job.workType || guessType(job),
    priority: job.priority || job.urgency, instructions: job.instructions || '', machineStopped: !!job.machineStopped,
  }));
  const [tasks, setTasks] = useState(() => [{ technician: adding ? '' : job.technician || '', task: adding ? '' : job.task || '', dateNeeded: needed }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = changes => setF(v => ({ ...v, ...changes }));
  const setTask = (i, changes) => setTasks(list => list.map((t, x) => (x === i ? { ...t, ...changes } : t)));
  const openFor = username => store.jobs.filter(j => j.technician === username && ['ordered', 'repairing'].includes(j.status)).length;
  const designation = username => store.technicians.find(t => t.username === username)?.designation || '';
  // Only a new work order can be split; changing one keeps its single person.
  const canSplit = adding || !job.woId;

  const issue = async e => {
    e.preventDefault();
    const blank = tasks.findIndex(t => !t.technician);
    if (blank > -1) { setError(tasks.length > 1 ? `Task ${blank + 1}: choose who will do it.` : 'Choose who will do the work.'); return; }
    const vague = tasks.length > 1 ? tasks.findIndex(t => !t.task.trim()) : -1;
    if (vague > -1) { setError(`Task ${vague + 1}: say what this person is to do.`); return; }
    setBusy(true);
    const r = await store.act(job.id, adding ? 'addTasks' : 'order', { ...f, tasks });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onDone(r.job);
  };

  return (
    <form className="kmc-panel mx-form mx-unfold" onSubmit={issue} aria-label={`Work order for ${job.machineName}`}>
      <header className="mx-form-head">
        <h2>{adding ? `More tasks for work order ${job.woId}` : `Work order ${job.woId || ''}`}</h2>
        <small>KMC.DPN.03/26-FM005</small>
      </header>
      <JobDetails job={job} />
      <Attachments job={job} store={store} add={['drawing']} chief />
      <div className="kmc-label">{tasks.length > 1 ? 'Tasks: each one becomes a work order for that person' : 'Work assigned to'}</div>
      {tasks.map((t, i) => (
        <div key={i} className="mx-task">
          <Field label={tasks.length > 1 ? `Task ${i + 1}: person` : 'Technician'}>
            <Select value={t.technician} placeholder="Choose technician" onChange={technician => setTask(i, { technician })}
              options={store.technicians.map(p => ({ value: p.username, label: `${p.name} (${openFor(p.username)} open)` }))} />
          </Field>
          <Field label="Designation"><input className="kmc-input" value={designation(t.technician)} readOnly /></Field>
          <Field label="Date needed"><input className="kmc-input" type="date" value={t.dateNeeded} onChange={e => setTask(i, { dateNeeded: e.target.value })} /></Field>
          <Field label={tasks.length > 1 ? 'What this person is to do' : 'Task (optional)'} wide>
            <input className="kmc-input" value={t.task} onChange={e => setTask(i, { task: e.target.value })} />
          </Field>
          {tasks.length > 1 && <button type="button" className="kmc-btn sm ghost" onClick={() => setTasks(list => list.filter((_, x) => x !== i))}>Remove task</button>}
        </div>
      ))}
      {canSplit && tasks.length < 12 && (
        <button type="button" className="kmc-btn sm" onClick={() => setTasks(list => [...list, { technician: '', task: '', dateNeeded: needed }])}>Add a task for another person</button>
      )}
      <div className="mx-grid">
        <Field label="Type of issue"><Select value={f.typeOfIssue} options={ISSUE_TYPES} onChange={typeOfIssue => set({ typeOfIssue })} /></Field>
        <Field label="Priority"><Select value={f.priority} options={URGENCIES.map(u => ({ value: u.id, label: `${u.label}: ${u.note}` }))} onChange={priority => set({ priority })} /></Field>
      </div>
      <div className="kmc-label">Type of work</div>
      <Chips label="Type of work" options={WORK_TYPES.map(t => ({ value: t.id, label: t.label }))} value={f.workType} onToggle={workType => set({ workType })} />
      {!adding && <label className="mx-check"><input type="checkbox" checked={f.machineStopped} onChange={e => set({ machineStopped: e.target.checked })} /> The machine is stopped (counts as downtime)</label>}
      <textarea className="kmc-input" aria-label="Instructions" rows={2} placeholder="Instructions for the technician (optional)" value={f.instructions} onChange={e => set({ instructions: e.target.value })} />
      {!store.technicians.length && <div className="mx-error">No one is marked as maintenance technician yet. Tick the role in User Management.</div>}
      {error && <div className="mx-error" role="alert">{error}</div>}
      <div className="mx-actions">
        <button type="submit" className="kmc-btn primary" disabled={busy}>{busy ? 'Saving…' : adding ? `Issue ${tasks.length} more work order${tasks.length > 1 ? 's' : ''}` : job.woId ? 'Save changes' : tasks.length > 1 ? `Issue ${tasks.length} work orders` : 'Issue work order'}</button>
        <button type="button" className="kmc-btn ghost" onClick={() => onDone(null)}>Back</button>
      </div>
    </form>
  );
}

export default function OrdersTab({ store, onDownload }) {
  const [forming, setForming] = useState(null);
  const [adding, setAdding] = useState(false);
  const form = (id, more = false) => { setForming(id); setAdding(more); };
  const [filter, setFilter] = useState(() => (store.jobs.some(j => j.status === 'received') ? 'queue' : 'awaiting'));
  const lists = {
    // Still with the line supervisor: shown so the engineer knows they are coming.
    awaiting: store.jobs.filter(j => j.status === 'sent').sort((a, b) => RANK[a.urgency] - RANK[b.urgency] || a.requestedAt - b.requestedAt),
    queue: store.jobs.filter(j => j.status === 'received').sort((a, b) => RANK[a.urgency] - RANK[b.urgency] || a.requestedAt - b.requestedAt),
    open: store.jobs.filter(j => ['ordered', 'repairing'].includes(j.status)).sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.orderedAt - b.orderedAt),
    signoff: store.jobs.filter(j => j.status === 'completed').sort((a, b) => a.completedAt - b.completedAt),
    done: store.jobs.filter(j => ['closed', 'cancelled', 'returned'].includes(j.status)).sort((a, b) => b.requestedAt - a.requestedAt),
  };
  const names = { awaiting: 'Waiting line approval', queue: 'New requests', open: 'Open work orders', signoff: 'To sign off', done: 'History' };
  const [more, setMore] = useState(false);
  const shown = more ? lists[filter] : lists[filter].slice(0, 80);

  return (
    <div>
      <Chips label="Work order lists" value={filter} onToggle={id => { setFilter(id); setForming(null); setMore(false); }}
        options={Object.keys(lists).map(id => ({ value: id, label: `${names[id]} (${lists[id].length})` }))} />
      {!shown.length && <Empty>{store.loading ? 'Loading…' : `Nothing under ${names[filter].toLowerCase()}.`}</Empty>}
      <div className="mx-list">
        {shown.map((job, i) => (forming === job.id ? (
          <WorkOrderForm key={job.id} job={job} store={store} adding={adding} onDone={() => setForming(null)} />
        ) : (
          <JobCard key={job.id} job={job} index={i} open={filter === 'signoff'} store={store} chief
            attach={['closed', 'cancelled'].includes(job.status) ? [] : ['ordered', 'repairing', 'completed'].includes(job.status) ? ['photo', 'drawing', 'permit', 'lototo'] : ['photo', 'drawing']}>
            {job.status === 'sent' && <Ask label="Take in now" tone="ok" needsText={false} onDone={() => store.act(job.id, 'receive', {})} />}
            {job.canRestore && <Ask label="Restore" tone="ok" needsText={false} onDone={() => store.act(job.id, 'restore', {})} />}
            {job.status === 'received' && <button type="button" className="kmc-btn sm primary" onClick={() => form(job.id)}>Create work order</button>}
            {job.status === 'received' && <Ask label="Return" onDone={comment => store.act(job.id, 'return', { comment })} />}
            {['ordered', 'repairing'].includes(job.status) && <button type="button" className="kmc-btn sm" onClick={() => form(job.id)}>Change or reassign</button>}
            {['ordered', 'repairing', 'completed'].includes(job.status) && !job.parentId && <button type="button" className="kmc-btn sm" onClick={() => form(job.id, true)}>Add tasks</button>}
            {job.status === 'completed' && <Ask label="Approve and close" tone="ok" needsText={false} canSign onDone={(_, pin) => store.act(job.id, 'close', {}, pin)} />}
            {job.status === 'completed' && <Ask label="Send back" onDone={comment => store.act(job.id, 'sendback', { comment })} />}
            {!['closed', 'cancelled'].includes(job.status) && <Ask label="Cancel" tone="danger" onDone={comment => store.act(job.id, 'cancel', { comment })} />}
            <button type="button" className="kmc-btn sm ghost" onClick={() => onDownload(job)}>{job.woId ? 'Download forms' : 'Download request'}</button>
          </JobCard>
        )))}
      </div>
      {shown.length < lists[filter].length && (
        <button type="button" className="kmc-btn sm" onClick={() => setMore(true)}>Show all {lists[filter].length}</button>
      )}
    </div>
  );
}
