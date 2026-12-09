import { useEffect, useState } from 'react';
import { periodFor, spareTotal } from '../../data/maintenance';
import { StatTile } from '../ui/Charts';
import StartButton from './StartButton';
import { Chips, Empty, Field, HsePicker, JobCard, lasted } from './parts';

// What the person doing the work may attach: the photo of the finished work,
// the permit to work and the LOTOTO record.
const SAFETY_FILES = ['finished', 'permit', 'lototo'];

function Clock({ since }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const two = n => String(n).padStart(2, '0');
  return <div className="mx-clock" role="timer">{two(Math.floor(s / 3600))}:{two(Math.floor(s / 60) % 60)}:{two(s % 60)}</div>;
}

const ROW = { description: '', qty: '1', price: '' };
const draftKey = id => `kmc_maint_draft_${id}`;
const loadDraft = job => {
  try { const d = JSON.parse(localStorage.getItem(draftKey(job.id)) || 'null'); if (d) return d; } catch { /* start fresh */ }
  return {
    workDone: job.workDone || '', incomplete: job.incomplete || '', tools: job.tools || '', remarks: job.remarks || '',
    safetyIncident: !!job.safetyIncident, hse: job.hse || {}, likelihood: job.likelihood || 0, spares: job.spares?.length ? job.spares.map(s => ({ ...s })) : [{ ...ROW }],
  };
};

// What was done, filled in while the clock runs. Kept on the device until sent.
function CompletionForm({ job, store, onDone }) {
  const [f, setF] = useState(() => loadDraft(job));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { try { localStorage.setItem(draftKey(job.id), JSON.stringify(f)); } catch { /* not essential */ } }, [f, job.id]);
  const set = changes => setF(v => ({ ...v, ...changes }));
  const setRow = (i, changes) => set({ spares: f.spares.map((r, x) => (x === i ? { ...r, ...changes } : r)) });

  const finish = async () => {
    if (!f.workDone.trim()) { setError('Describe the work done.'); return; }
    if (Object.keys(f.hse || {}).length && !f.likelihood) { setError('Choose how likely it is (IMS likelihood).'); return; }
    setBusy(true);
    const r = await store.act(job.id, 'complete', { ...f, spares: f.spares.filter(s => s.description.trim()) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    try { localStorage.removeItem(draftKey(job.id)); } catch { /* ignore */ }
    onDone();
  };

  return (
    <div className="mx-complete">
      <Field label="Description of work completed"><textarea className="kmc-input" rows={3} value={f.workDone} onChange={e => set({ workDone: e.target.value })} /></Field>
      <div className="kmc-label">Spares and supplies used, and labour</div>
      <div className="mx-scroll">
        <table className="kmc-table mx-spares">
          <thead><tr><th>SN</th><th>Description</th><th>Qty</th><th>Price per unit</th><th>Amount</th><th /></tr></thead>
          <tbody>
            {f.spares.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td><input className="kmc-input" aria-label={`Description ${i + 1}`} value={r.description} onChange={e => setRow(i, { description: e.target.value })} /></td>
                <td><input className="kmc-input mx-num" aria-label={`Quantity ${i + 1}`} inputMode="decimal" value={r.qty} onChange={e => setRow(i, { qty: e.target.value })} /></td>
                <td><input className="kmc-input mx-num" aria-label={`Price ${i + 1}`} inputMode="numeric" value={r.price} onChange={e => setRow(i, { price: e.target.value })} /></td>
                <td className="mx-amount">{spareTotal([r]).toLocaleString('en-US')}</td>
                <td><button type="button" className="kmc-btn sm ghost" aria-label={`Remove line ${i + 1}`} onClick={() => set({ spares: f.spares.filter((_, x) => x !== i) })}>×</button></td>
              </tr>
            ))}
            <tr><td colSpan={4}><b>Total (UGX)</b></td><td className="mx-amount"><b>{spareTotal(f.spares).toLocaleString('en-US')}</b></td><td /></tr>
          </tbody>
        </table>
      </div>
      <button type="button" className="kmc-btn sm" onClick={() => set({ spares: [...f.spares, { ...ROW }] })}>Add a line</button>
      <div className="mx-grid">
        <Field label="Equipment and tools used"><input className="kmc-input" value={f.tools} onChange={e => set({ tools: e.target.value })} /></Field>
        <Field label="Explanation of incomplete work"><input className="kmc-input" value={f.incomplete} onChange={e => set({ incomplete: e.target.value })} /></Field>
        <Field label="Remarks" wide><input className="kmc-input" value={f.remarks} onChange={e => set({ remarks: e.target.value })} /></Field>
      </div>
      <HsePicker hse={f.hse || {}} likelihood={f.likelihood || 0} onChange={set} />
      {!(job.files || []).some(x => x.kind === 'finished') && (
        <p className="mx-hint">Add a photo of the finished work above (Add photo of finished work) before you finish.</p>
      )}
      <label className="mx-check"><input type="checkbox" checked={f.safetyIncident} onChange={e => set({ safetyIncident: e.target.checked })} /> A safety incident happened on this job</label>
      {error && <div className="mx-error" role="alert">{error}</div>}
      <div className="mx-go-wrap"><StartButton running onClick={finish} disabled={busy} /></div>
    </div>
  );
}

export default function ExecuteTab({ store, username, supervisor }) {
  // Engineers see every issued work order first; technicians see their own.
  const [everyone, setEveryone] = useState(!!supervisor);
  useEffect(() => { if (supervisor) setEveryone(true); }, [supervisor]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const me = String(username).toLowerCase();
  const own = j => String(j.technician || '').toLowerCase() === me;
  const jobs = store.jobs.filter(j => j.woId && (supervisor && everyone ? true : own(j)));
  const running = jobs.filter(j => j.status === 'repairing');
  const waiting = jobs.filter(j => j.status === 'ordered').sort((a, b) => String(a.dateNeeded).localeCompare(String(b.dateNeeded)));
  const month = periodFor('month');
  const doneThisMonth = jobs.filter(j => j.completedAt >= month.start && j.completedAt < month.end && ['completed', 'closed'].includes(j.status));
  const repair = doneThisMonth.filter(j => j.startedAt).map(j => j.completedAt - j.startedAt);
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);

  const start = async job => {
    setBusy(true);
    const r = await store.act(job.id, 'start');
    setBusy(false);
    setError(r.ok ? '' : r.error);
  };

  return (
    <div>
      {supervisor && <Chips label="Whose jobs" value={everyone ? 'all' : 'mine'} onToggle={v => setEveryone(v === 'all')} options={[{ value: 'mine', label: 'My jobs' }, { value: 'all', label: 'Everyone' }]} />}
      <div className="mx-stats">
        <StatTile label="Waiting to start" value={waiting.length} tone="amber" sub={`${waiting.filter(j => j.dateNeeded < today).length} past the date needed`} />
        <StatTile label="Running now" value={running.length} tone="red" />
        <StatTile label="Completed this month" value={doneThisMonth.length} tone="lime" />
        <StatTile label="Average repair time" value={repair.length ? lasted(0, repair.reduce((a, b) => a + b, 0) / repair.length) : 'No data'} tone="teal" />
      </div>
      {error && <div className="mx-error" role="alert">{error}</div>}
      {!running.length && !waiting.length && <Empty>{store.loading ? 'Loading…' : 'No work orders waiting.'}</Empty>}

      {running.map(job => (
        <section key={job.id} className="mx-running" aria-label={`Repairing ${job.machineName}`}>
          <JobCard job={job} open store={store} attach={SAFETY_FILES} />
          <div className="kmc-panel mx-form">
            <p className="mx-hint">Attach a photo of the finished work, and the permit to work and LOTOTO record if this job needs them.</p>
            <Clock since={job.startedAt} />
            <CompletionForm job={job} store={store} onDone={() => setError('')} />
          </div>
        </section>
      ))}

      <div className="mx-list">
        {waiting.map((job, i) => (
          <JobCard key={job.id} job={job} index={i} open={i === 0 && !running.length} store={store} attach={SAFETY_FILES}>
            <div className="mx-go-wrap"><StartButton onClick={() => start(job)} disabled={busy} /></div>
          </JobCard>
        ))}
      </div>

      {doneThisMonth.length > 0 && <h3 className="mx-heading">Completed this month</h3>}
      <div className="mx-list">{doneThisMonth.map((job, i) => <JobCard key={job.id} job={job} index={i} store={store} attach={job.status === 'completed' ? SAFETY_FILES : []} />)}</div>
    </div>
  );
}
