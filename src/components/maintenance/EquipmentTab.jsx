import { useMemo, useState } from 'react';
import { MACHINE_CSV_HEADERS, WORKSHOPS, compareUpload, nextMachineId, readMachineCsv } from '../../data/maintenance';
import { downloadCsv } from '../../utils/csv';
import { Chips, Empty, Field, Select } from './parts';

function MachineForm({ machine, store, onClose }) {
  const [f, setF] = useState(() => ({ id: '', workshop: '', name: '', make: '', serial: '', ...machine }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = changes => setF(v => ({ ...v, ...changes }));
  const adding = !machine.id;
  const save = async e => {
    e.preventDefault();
    if (!f.workshop || !f.name.trim()) { setError('Give the workshop and the equipment name.'); return; }
    setBusy(true);
    const r = await store.saveMachines([{ ...f, name: f.name.trim(), id: f.id || nextMachineId(f.workshop, store.machines) }]);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onClose();
  };
  return (
    <div className="kmc-overlay" role="dialog" aria-modal="true" aria-label={adding ? 'Add equipment' : 'Edit equipment'}>
      <form className="kmc-dialog mx-dialog" onSubmit={save}>
        <h2>{adding ? 'Add equipment' : f.id}</h2>
        <Field label="Workshop"><Select value={f.workshop} placeholder="Choose workshop" options={WORKSHOPS} onChange={workshop => set({ workshop })} /></Field>
        <Field label="Equipment name"><input className="kmc-input" value={f.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Make or model"><input className="kmc-input" value={f.make} onChange={e => set({ make: e.target.value })} /></Field>
        <Field label="Serial number"><input className="kmc-input" value={f.serial} onChange={e => set({ serial: e.target.value })} /></Field>
        {adding && f.workshop && <p className="kmc-hint">Machine ID {nextMachineId(f.workshop, store.machines)} will be given to it.</p>}
        {error && <div className="mx-error" role="alert">{error}</div>}
        <div className="mx-actions">
          <button type="submit" className="kmc-btn primary" disabled={busy}>Save</button>
          <button type="button" className="kmc-btn ghost" onClick={onClose}>Back</button>
        </div>
      </form>
    </div>
  );
}

function UploadPreview({ result, store, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = [...result.added, ...result.changed];
  const save = async () => {
    setBusy(true);
    const r = await store.saveMachines(saving);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onClose();
  };
  const list = (title, rows) => (rows.length ? (
    <details open={rows.length <= 8}>
      <summary>{title} ({rows.length})</summary>
      <ul>{rows.slice(0, 200).map((m, i) => <li key={i}>{m.id || `line ${m.line}`}: {m.name || '(no name)'} {m.why ? `, ${m.why}` : `(${m.workshop})`}</li>)}</ul>
    </details>
  ) : null);
  return (
    <div className="kmc-overlay" role="dialog" aria-modal="true" aria-label="Check the upload">
      <div className="kmc-dialog mx-dialog">
        <h2>Check before saving</h2>
        <p>{result.added.length} new, {result.changed.length} changed, {result.unchanged.length} already the same, {result.invalid.length} left out.</p>
        {list('New', result.added)}
        {list('Changed', result.changed)}
        {list('Left out', result.invalid)}
        {result.repeatedSerials.length > 0 && <p className="mx-warn">These serial numbers appear on more than one item: {result.repeatedSerials.join(', ')}. Please check them.</p>}
        {error && <div className="mx-error" role="alert">{error}</div>}
        <div className="mx-actions">
          <button type="button" className="kmc-btn primary" disabled={busy || !saving.length} onClick={save}>{busy ? 'Saving…' : `Save ${saving.length}`}</button>
          <button type="button" className="kmc-btn ghost" onClick={onClose}>Back</button>
        </div>
      </div>
    </div>
  );
}

export default function EquipmentTab({ store, onRequest }) {
  const [workshop, setWorkshop] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [upload, setUpload] = useState(null);
  const [confirming, setConfirming] = useState('');
  const [limit, setLimit] = useState(60);
  const [error, setError] = useState('');
  const workshops = useMemo(() => [...new Set([...WORKSHOPS, ...store.machines.map(m => m.workshop)])], [store.machines]);
  const q = query.trim().toLowerCase();
  const shown = store.machines
    .filter(m => (!workshop || m.workshop === workshop) && (!q || `${m.id} ${m.name} ${m.make} ${m.serial}`.toLowerCase().includes(q)))
    .sort((a, b) => a.id.localeCompare(b.id));

  const readFile = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const rows = readMachineCsv(await file.text());
    if (!rows.length) { setError('That file has no rows under the headings.'); return; }
    setError('');
    setUpload(compareUpload(store.machines, rows));
  };

  const remove = async id => {
    const r = await store.removeMachine(id);
    setError(r.ok ? '' : r.error);
    setConfirming('');
  };

  return (
    <div>
      <div className="kmc-panel mx-form">
        <Chips label="Workshop" value={workshop} onToggle={w => { setWorkshop(w); setLimit(60); }}
          options={[{ value: '', label: `All (${store.machines.length})` }, ...workshops.map(w => ({ value: w, label: `${w} (${store.machines.filter(m => m.workshop === w).length})` }))]} />
        <div className="mx-toolbar">
          <input className="kmc-input mx-search" aria-label="Search equipment" placeholder="Search name, ID, model or serial" value={query} onChange={e => { setQuery(e.target.value); setLimit(60); }} />
          <button type="button" className="kmc-btn sm" onClick={() => downloadCsv('KMC_equipment_template.csv', [MACHINE_CSV_HEADERS, ['', 'Machine Shop', 'Equipment name here', 'Make or model', 'Serial number']])}>CSV template</button>
          <label className="kmc-btn sm mx-file">Bulk upload CSV<input type="file" accept=".csv,text/csv" aria-label="Bulk upload CSV" onChange={readFile} /></label>
          <button type="button" className="kmc-btn sm" onClick={() => downloadCsv('KMC_equipment.csv', [MACHINE_CSV_HEADERS, ...shown.map(m => [m.id, m.workshop, m.name, m.make, m.serial])])}>Download list</button>
          <button type="button" className="kmc-btn sm primary" onClick={() => setEditing({ workshop })}>Add equipment</button>
        </div>
      </div>
      {error && <div className="mx-error" role="alert">{error}</div>}
      {!shown.length && <Empty>{store.loading ? 'Loading…' : store.machines.length ? 'Nothing matches.' : 'No equipment yet. Use Bulk upload CSV to load the list.'}</Empty>}
      <div className="mx-machines">
        {shown.slice(0, limit).map((m, i) => (
          <article key={m.id} className="kmc-panel mx-machine" style={{ '--n': Math.min(i, 10) }}>
            <span className="kmc-label">{m.id}</span>
            <strong>{m.name}</strong>
            <small>{m.workshop}</small>
            <small>{m.make || 'No model recorded'} · {m.serial || 'no serial'}</small>
            <div className="mx-actions">
              <button type="button" className="kmc-btn sm primary" onClick={() => onRequest(m)}>Request repair</button>
              <button type="button" className="kmc-btn sm" onClick={() => setEditing(m)}>Edit</button>
              {confirming === m.id ? (
                <>
                  <button type="button" className="kmc-btn sm danger" onClick={() => remove(m.id)}>Confirm delete</button>
                  <button type="button" className="kmc-btn sm ghost" onClick={() => setConfirming('')}>Keep</button>
                </>
              ) : <button type="button" className="kmc-btn sm danger" onClick={() => setConfirming(m.id)}>Delete</button>}
            </div>
          </article>
        ))}
      </div>
      {shown.length > limit && <button type="button" className="kmc-btn" onClick={() => setLimit(n => n + 60)}>Show more ({shown.length - limit})</button>}
      {editing && <MachineForm machine={editing} store={store} onClose={() => setEditing(null)} />}
      {upload && <UploadPreview result={upload} store={store} onClose={() => setUpload(null)} />}
    </div>
  );
}
