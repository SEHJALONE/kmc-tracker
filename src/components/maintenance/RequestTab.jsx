import { useMemo, useState } from 'react';
import { PROBLEMS, URGENCIES, WORKSHOPS, machineLabel, isOutOfHours } from '../../data/maintenance';
import { LINES, stationsByLine, lookupStation } from '../../data/stations';
import { Ask, Chips, Empty, Field, FilePick, JobCard, PendingFiles, Select, sendFiles } from './parts';

const BLANK = { workshop: '', machineId: '', machineName: '', stationCode: '', custodian: '', custodianDesignation: '', urgency: 'medium', machineStopped: false, chips: [], problem: '' };

// Every active station in the live catalog, line by line.
const allStations = () => {
  const byLine = stationsByLine();
  return [...new Set([...LINES.map(l => l.id), ...Object.keys(byLine)])]
    .flatMap(id => byLine[id] || []).map(st => ({ value: st.code, label: `${st.code} ${st.name || ''}`.trim() }));
};

const stationFields = code => {
  const st = lookupStation(code);
  return { stationCode: code, station: st ? `${code}: ${st.name || ''}` : code, lineId: st?.line || '' };
};

function startFrom(initial, me) {
  const own = (me.stations || [])[0] || '';
  return { ...BLANK, ...(own ? stationFields(own) : {}), ...initial };
}

// FM004. `initial` prefills it (a machine from the equipment list, or a returned request).
export function RequestForm({ store, initial = {}, onSent, submitLabel = 'Send request', send }) {
  const me = store.me;
  const [f, setF] = useState(() => startFrom(initial, me));
  const [other, setOther] = useState(() => !!initial.machineName && !initial.machineId);
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = changes => setF(v => ({ ...v, ...changes }));
  const machines = useMemo(() => store.machines.filter(m => m.workshop === f.workshop).sort((a, b) => a.name.localeCompare(b.name)), [store.machines, f.workshop]);
  const workshops = useMemo(() => [...new Set([...WORKSHOPS, ...store.machines.map(m => m.workshop)])], [store.machines]);
  // Read each time: the catalog can load after the form opens.
  const all = allStations();
  const own = all.filter(s => (me.stations || []).includes(s.value));
  const stations = [...own, ...all.filter(s => !own.includes(s))];

  const pickMachine = value => {
    if (value === '__other') { setOther(true); set({ machineId: '', machineName: '' }); return; }
    const m = machines.find(x => x.id === value);
    setOther(false);
    set({ machineId: m?.id || '', machineName: m?.name || '' });
  };

  const submit = async e => {
    e.preventDefault();
    const missing = !f.workshop ? 'Choose the workshop.' : !f.machineName.trim() ? 'Choose the machine.' : !f.problem.trim() && !f.chips.length ? 'Describe the problem.' : '';
    if (missing) { setError(missing); return; }
    setBusy(true);
    const data = { ...f, machineName: f.machineName.trim(), machineStopped: f.urgency === 'critical' || f.machineStopped };
    // The HSE assessment and files are not part of the request form.
    for (const k of ['files', 'hse', 'likelihood', 'risk']) delete data[k];
    const r = await (send ? send(data) : store.create(data));
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    const failed = photos.length ? await sendFiles(store, r.job.id, 'photo', photos) : '';
    setBusy(false);
    setError(failed ? `The request was sent, but a photo was not: ${failed}. Add it again from My requests.` : '');
    setF(startFrom({}, me));
    setPhotos([]);
    onSent?.(r.job);
  };

  const now = new Date();
  const afterHours = isOutOfHours(now.getTime(), store.settings);
  return (
    <form className="kmc-panel mx-form" onSubmit={submit} aria-label="Maintenance request">
      <header className="mx-form-head">
        <h2>Maintenance request</h2>
        <small>KMC.DPN.03/26-FM004</small>
      </header>

      <div className="mx-who">
        <div><span className="kmc-label">Name</span><b>{me.name || 'Your account name'}</b></div>
        <div><span className="kmc-label">Department</span><b>{me.department || 'Not on your account'}</b></div>
        <div><span className="kmc-label">Designation</span><b>{me.designation || 'Not on your account'}</b></div>
        <div><span className="kmc-label">Email</span><b>{me.email || 'Not on your account'}</b></div>
        <div><span className="kmc-label">Date and time</span><b>{now.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b></div>
      </div>

      <div className="mx-grid">
        <Field label="Workshop">
          <Select value={f.workshop} placeholder="Choose workshop" options={workshops} onChange={workshop => { setOther(false); set({ workshop, machineId: '', machineName: '' }); }} />
        </Field>
        <Field label="Machine">
          <Select value={other ? '__other' : f.machineId} placeholder={f.workshop ? 'Choose machine' : 'Choose the workshop first'} disabled={!f.workshop}
            options={[...machines.map(m => ({ value: m.id, label: machineLabel(m) })), { value: '__other', label: 'Not on the list' }]} onChange={pickMachine} />
        </Field>
        {other && <Field label="Machine name"><input className="kmc-input" value={f.machineName} onChange={e => set({ machineName: e.target.value })} /></Field>}
        <Field label="Station">
          <Select value={f.stationCode} placeholder="Not at a station" options={stations} onChange={code => set(stationFields(code))} />
        </Field>
        <Field label="Operator or custodian"><input className="kmc-input" value={f.custodian} onChange={e => set({ custodian: e.target.value })} /></Field>
        <Field label="Custodian designation"><input className="kmc-input" value={f.custodianDesignation} onChange={e => set({ custodianDesignation: e.target.value })} /></Field>
      </div>

      <div className="kmc-label">How urgent</div>
      <div className="mx-urgencies" role="radiogroup" aria-label="How urgent">
        {URGENCIES.map(u => (
          <button key={u.id} type="button" role="radio" aria-checked={f.urgency === u.id} style={{ '--tone': u.colour }}
            onClick={() => set({ urgency: u.id, machineStopped: u.id === 'critical' })}>
            <i /><b>{u.label}</b><small>{u.note}</small>
          </button>
        ))}
      </div>
      <label className="mx-check">
        <input type="checkbox" checked={f.urgency === 'critical' || f.machineStopped} disabled={f.urgency === 'critical'} onChange={e => set({ machineStopped: e.target.checked })} />
        The machine is stopped (counts as downtime)
      </label>

      <div className="kmc-label">What is wrong</div>
      <Chips label="Common problems" options={PROBLEMS} value={f.chips}
        onToggle={p => set({ chips: f.chips.includes(p) ? f.chips.filter(x => x !== p) : [...f.chips, p] })} />
      <textarea className="kmc-input" aria-label="Problem description" rows={3} placeholder="Anything else the technician should know" value={f.problem} onChange={e => set({ problem: e.target.value })} />

      <div className="kmc-label">Photos of what needs fixing (optional)</div>
      <div className="mx-actions">
        <FilePick kind="photo" label="Add photos" onPick={list => setPhotos(p => [...p, ...list].slice(0, 10))} />
      </div>
      <PendingFiles files={photos} onRemove={i => setPhotos(p => p.filter((_, x) => x !== i))} />

      {afterHours && (
        <div className="mx-note" role="note">
          It is outside working hours, so this request goes straight to maintenance. Your supervisor approves it afterwards.
        </div>
      )}
      {error && <div className="mx-error" role="alert">{error}</div>}
      <div className="mx-actions">
        <button type="submit" className="kmc-btn primary" disabled={busy}>{busy ? 'Sending…' : submitLabel}</button>
      </div>
    </form>
  );
}

export default function RequestTab({ store, username, prefill }) {
  const [sent, setSent] = useState(null);
  const [editing, setEditing] = useState(null);
  const newest = list => [...list].sort((a, b) => b.requestedAt - a.requestedAt);
  const waiting = newest(store.jobs.filter(j => j.canApprove));
  const mine = newest(store.jobs.filter(j => String(j.requester).toLowerCase() === String(username).toLowerCase()));

  return (
    <div className="mx-columns">
      <div>
        {sent && (
          <div className="kmc-panel mx-done" role="status">
            {sent.status === 'sent' ? 'Sent to your supervisor for approval.'
              : sent.outOfHours && !sent.approvedAt ? 'Sent to maintenance out of working hours. Your supervisor approves it afterwards.'
              : 'Sent to maintenance.'}
          </div>
        )}
        <RequestForm key={prefill?.machineId || 'new'} store={store} initial={prefill || {}} onSent={setSent} />
      </div>
      <div>
        {waiting.length > 0 && (
          <section aria-label="Waiting for your approval">
            <h3 className="mx-heading">Waiting for your approval ({waiting.length})</h3>
            {waiting.map((job, i) => (
              <JobCard key={job.id} job={job} index={i} open store={store} attach={['photo']}>
                <Ask label="Approve" tone="ok" needsText={false} canSign onDone={(_, pin) => store.act(job.id, 'approve', {}, pin)} />
                <Ask label="Return" onDone={comment => store.act(job.id, 'return', { comment })} />
                <Ask label="Cancel request" tone="danger" onDone={comment => store.act(job.id, 'cancel', { comment })} />
              </JobCard>
            ))}
          </section>
        )}
        <AssignedNotices jobs={mine} />
        <section aria-label="My requests">
          <h3 className="mx-heading">My requests</h3>
          {!mine.length && <Empty>{store.loading ? 'Loading…' : 'Nothing sent yet.'}</Empty>}
          {mine.map((job, i) => (editing === job.id ? (
            <div key={job.id}>
              <RequestForm store={store} initial={job} submitLabel="Send again" send={data => store.act(job.id, 'resubmit', data)} onSent={() => setEditing(null)} />
              <button type="button" className="kmc-btn sm ghost" onClick={() => setEditing(null)}>Keep as it is</button>
            </div>
          ) : (
            <JobCard key={job.id} job={job} index={i} open={job.status === 'returned'} store={store} attach={['closed', 'cancelled'].includes(job.status) ? [] : ['photo']}>
              {job.status === 'returned' && <button type="button" className="kmc-btn sm primary" onClick={() => setEditing(job.id)}>Correct and send again</button>}
              {job.canRestore && <Ask label="Restore request" tone="ok" needsText={false} onDone={() => store.act(job.id, 'restore', {})} />}
              {['sent', 'returned', 'received'].includes(job.status) && <Ask label="Cancel request" tone="danger" onDone={comment => store.act(job.id, 'cancel', { comment })} />}
            </JobCard>
          )))}
        </section>
      </div>
    </div>
  );
}

// In-app notice: who is coming to work on my request. Hidden once read.
const SEEN_KEY = 'kmc-maint-seen-assign';
function AssignedNotices({ jobs }) {
  const [seen, setSeen] = useState(() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch { return {}; } });
  const fresh = jobs.filter(j => j.assignedNotice && !['closed', 'cancelled'].includes(j.status) && seen[j.id] !== j.assignedNotice.at);
  if (!fresh.length) return null;
  const dismiss = job => {
    const next = { ...seen, [job.id]: job.assignedNotice.at };
    setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* private window */ }
  };
  return (
    <section aria-label="Notifications">
      <h3 className="mx-heading">Notifications ({fresh.length})</h3>
      {fresh.map(job => (
        <div key={job.id} className="kmc-panel mx-done" role="status">
          <strong>{job.machineName}</strong>: work order {job.woId} assigned.{' '}
          {job.assignedNotice.people.map(p => `${p.name}${p.designation ? `, ${p.designation}` : ''} is coming (needed by ${p.date})`).join('; ')}.{' '}
          <button type="button" className="kmc-btn sm ghost" onClick={() => dismiss(job)}>Got it</button>
        </div>
      ))}
    </section>
  );
}
