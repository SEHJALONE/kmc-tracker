import { useMemo, useRef, useState } from 'react';
import { groupByKra } from '../../data/jobOrders';
import { JO_LINES, LINE_TINT } from '../../data/jobOrders';
import { cleanProjectProcess, projectProcessErrors, withProjectProcess, registerRow, needsRegister, makeProjectStation, cleanUnits } from '../../data/projectProcess';
import { parseUnitList } from '../../data/projectUnits';
import { PROJECT_TEMPLATES } from '../../data/projectTemplates';
import { projectImageFromFile } from '../../utils/projectImage';
import { lineStations } from '../../utils/machines';
import { readLiveCatalog } from '../../hooks/useCatalog';
import { JOB_ERRORS } from '../../hooks/useJobData';
import NameInput from '../ui/NameInput';

// Set up (or change) an other project in one place, like Catalog Admin does for
// a bus model: its ID and name, the lines that work on it in the order the work
// flows, the stations on each line in order, and a PNG for its card.
// Saving puts the ID in the job-order register (so job orders can be filed
// under it) and the process in the shared catalog.
// A project tracked unit by unit (chargers, cabinets) runs on lines of its own
// and lists its unit IDs; each station carries an editable standard time, who
// does it and its activities. It is kept apart from the buses.

const label = { display: 'block', fontSize: 10, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 6 };
const inp = { width: '100%', padding: '8px 10px', borderRadius: 10, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit' };
const small = { fontSize: 12, padding: '3px 9px' };

const move = (list, i, d) => {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

function LineEditor({ catalog, value, index, count, onChange, onMove, onRemove, unitMode = false, onRename = null }) {
  const known = useMemo(() => (unitMode && !JO_LINES.includes(value.line) ? [] : lineStations(catalog, value.line)), [catalog, value.line, unitMode]);
  const [openActs, setOpenActs] = useState(null);
  const [actText, setActText] = useState({});
  const [pick, setPick] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const used = new Set(value.stations.map(s => s.code));
  const add = st => { if (st.code && !used.has(st.code)) onChange({ ...value, stations: [...value.stations, makeProjectStation(st)] }); };
  const setStation = (i, patch) => onChange({ ...value, stations: value.stations.map((s, k) => (k === i ? makeProjectStation({ ...s, ...patch }) : s)) });

  return (
    <div className="kmc-panel" style={{ padding: '12px 14px', borderLeft: `4px solid ${LINE_TINT[value.line] || '#0f766e'}`, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>{index + 1}.</span>
        {onRename && !JO_LINES.includes(value.line)
          ? <input style={{ ...inp, width: 260, fontWeight: 700 }} aria-label={`Line ${index + 1} name`} value={value.line} onChange={e => onRename(e.target.value)} />
          : <strong style={{ fontSize: 14 }}>{value.line}</strong>}
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{value.stations.length} station{value.stations.length === 1 ? '' : 's'}
          {unitMode && value.stations.some(s => s.minutes) ? ` · ${value.stations.reduce((n, s) => n + (Number(s.minutes) || 0), 0)} min standard` : ''}</span>
        <span style={{ flex: 1 }} />
        <button className="kmc-btn ghost" style={small} disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${value.line} up`}>Up</button>
        <button className="kmc-btn ghost" style={small} disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${value.line} down`}>Down</button>
        <button className="kmc-btn ghost" style={small} onClick={onRemove}>Remove line</button>
      </div>
      {value.stations.length > 0 && (
        <ol style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
          {value.stations.map((s, i) => (
            <li key={`${s.code}-${i}`} style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'grid', gridTemplateColumns: unitMode ? '28px 110px minmax(140px, 1fr) 84px minmax(120px, 0.7fr) auto' : '28px 130px 1fr auto', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'right' }}>{i + 1}</span>
              <input style={inp} aria-label={`${value.line} station ${i + 1} code`} value={s.code} onChange={e => setStation(i, { code: e.target.value })} />
              <input style={inp} aria-label={`${value.line} station ${i + 1} name`} value={s.name} onChange={e => setStation(i, { name: e.target.value })} />
              {unitMode && <input style={inp} type="number" min="0" step="0.5" aria-label={`${value.line} station ${i + 1} standard minutes`} title="Standard time in minutes"
                value={s.minutes ?? ''} placeholder="min" onChange={e => setStation(i, { minutes: e.target.value })} />}
              {unitMode && <NameInput multi style={inp} aria-label={`${value.line} station ${i + 1} who`} value={s.crew || ''} placeholder="Who (team)" onChange={v => setStation(i, { crew: v })} />}
              <span style={{ display: 'flex', gap: 4 }}>
                {unitMode && <button className="kmc-btn ghost" style={small} onClick={() => setOpenActs(o => (o === i ? null : i))} aria-expanded={openActs === i}>
                  Activities ({(s.activities || []).length})</button>}
                <button className="kmc-btn ghost" style={small} disabled={i === 0} onClick={() => onChange({ ...value, stations: move(value.stations, i, -1) })}>Up</button>
                <button className="kmc-btn ghost" style={small} disabled={i === value.stations.length - 1} onClick={() => onChange({ ...value, stations: move(value.stations, i, 1) })}>Down</button>
                <button className="kmc-btn ghost" style={small} onClick={() => onChange({ ...value, stations: value.stations.filter((_, k) => k !== i) })}>Remove</button>
              </span>
              </div>
              {unitMode && openActs === i && (
                <textarea style={{ ...inp, minHeight: 110, marginLeft: 36, width: 'calc(100% - 36px)' }} aria-label={`${s.code} activities, one per line`}
                  value={actText[i] ?? (s.activities || []).join('\n')} placeholder="One activity per line"
                  onChange={e => { const t = e.target.value; setActText(a => ({ ...a, [i]: t })); setStation(i, { activities: t.split(/\r?\n/).map(x => x.trim()).filter(Boolean) }); }} />
              )}
            </li>
          ))}
        </ol>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {known.length > 0 && (
          <div style={{ minWidth: 240, flex: '1 1 240px' }}>
            <label style={label} htmlFor={`pp-pick-${value.line}`}>Add a {value.line} station</label>
            <select id={`pp-pick-${value.line}`} style={inp} value={pick} onChange={e => {
              const st = known.find(k => k.code === e.target.value);
              if (st) add({ code: st.code, name: st.label });
              setPick('');
            }}>
              <option value="">Choose a station...</option>
              {known.filter(k => !used.has(k.code.toUpperCase())).map(k => <option key={k.code} value={k.code}>{k.code}: {k.label}</option>)}
            </select>
          </div>
        )}
        <div style={{ width: 120 }}>
          <label style={label} htmlFor={`pp-code-${value.line}`}>Or a new code</label>
          <input id={`pp-code-${value.line}`} style={inp} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="e.g. PS-02" />
        </div>
        <div style={{ flex: '1 1 160px' }}>
          <label style={label} htmlFor={`pp-name-${value.line}`}>Station name</label>
          <input id={`pp-name-${value.line}`} style={inp} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Primer booth" />
        </div>
        <button className="kmc-btn" disabled={!code.trim() || used.has(code.trim().toUpperCase())} onClick={() => { add({ code, name }); setCode(''); setName(''); }}>Add station</button>
      </div>
    </div>
  );
}

function UnitsEditor({ label, units, onChange }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const file = useRef(null);
  const variants = [...new Set(units.map(u => u.variant).filter(Boolean))];
  function addList(list, how) {
    const before = units.length;
    const next = cleanUnits([...units, ...list]);
    const skipped = list.length - (next.length - before);
    onChange(next);
    setMsg(`${next.length - before} added${skipped ? `, ${skipped} skipped (already listed or not a valid ID)` : ''} from ${how}.`);
  }
  function upload(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const r = new FileReader();
    r.onload = () => addList(parseUnitList(String(r.result || '')), f.name);
    r.readAsText(f);
  }
  return (
    <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <div className="kmc-label">{label || 'Unit'} IDs</div>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{units.length} unit{units.length === 1 ? '' : 's'}{variants.length ? ` · ${variants.map(v => `${units.filter(u => u.variant === v).length} ${v}`).join(', ')}` : ''}</span>
        <span style={{ flex: 1 }} />
        <label className="kmc-btn" style={{ cursor: 'pointer' }}>Upload CSV<input ref={file} type="file" accept=".csv,.txt,text/csv" onChange={upload} style={{ display: 'none' }} aria-label="Unit list (CSV)" /></label>
        {units.length > 0 && <button className="kmc-btn ghost" onClick={() => { if (window.confirm(`Remove all ${units.length} units from the list? Work already recorded is kept.`)) onChange([]); }}>Clear list</button>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>One unit per line: <code>ID</code> or <code>ID, variant, serial</code>. A CSV with those columns works too.</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <textarea style={{ ...inp, minHeight: 70, flex: '1 1 320px' }} value={text} onChange={e => setText(e.target.value)} aria-label="Paste unit IDs" placeholder={'e.g.\nCAB-0001, 600 mm\nCAB-0002, 800 mm'} />
        <button className="kmc-btn" disabled={!text.trim()} onClick={() => { addList(parseUnitList(text), 'the pasted list'); setText(''); }}>Add</button>
      </div>
      {msg && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{msg}</div>}
      {units.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: 150, overflowY: 'auto' }}>
          {units.map(u => (
            <span key={u.id} className="kmc-chip" title={[u.variant, u.serial].filter(Boolean).join(' · ')}>
              <span>{u.id}</span>
              <button type="button" aria-label={`Remove ${u.id}`} onClick={() => onChange(units.filter(x => x.id !== u.id))}
                style={{ border: 0, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', padding: '0 4px' }}>x</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ProjectProcessEditor({ catalog, saveCatalog, jobData, existing, project, registerEntry, onDone }) {
  const isNew = !project;
  const [draft, setDraft] = useState(() => cleanProjectProcess(project || registerEntry || {}));
  // A register project without a process starts with its lines, empty.
  const [lines, setLines] = useState(() => (project ? cleanProjectProcess(project).lines
    : (registerEntry?.lines || []).filter(l => JO_LINES.includes(l)).map(l => ({ line: l, stations: [] }))));
  const [newLine, setNewLine] = useState('');
  // A new project may be filed under a project already in the register (for
  // example one uploaded from the KRA list): it takes that ID, name and KRA.
  const [fromRegister, setFromRegister] = useState(!!registerEntry);
  const register = (jobData?.otherProjects || []).filter(r => r.active !== false);
  const kras = [...new Set(register.map(r => r.kra).filter(Boolean))].sort();
  const unset = register.filter(r => !existing?.[String(r.id).toUpperCase()]);
  function pickRegister(id) {
    const r = register.find(x => x.id === id);
    if (!r) { setFromRegister(false); return; }
    setFromRegister(true);
    setDraft(d => ({ ...d, id: String(r.id).toUpperCase(), name: r.name || d.name, kra: r.kra || d.kra || '', client: r.client || d.client, description: d.description || r.description || '' }));
  }
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const unitMode = !!draft.independent;
  const free = JO_LINES.filter(l => !lines.some(x => x.line === l));
  const proc = { ...draft, lines, units: draft.units || [] };
  const errors = projectProcessErrors(proc, existing, isNew && !registerEntry);
  const set = patch => setDraft(d => ({ ...d, ...patch }));

  function applyTemplate(key) {
    const t = PROJECT_TEMPLATES.find(x => x.key === key);
    if (!t) return;
    if (lines.some(l => l.stations.length) && !window.confirm('Replace the lines and stations set up here with the template?')) return;
    const p = cleanProjectProcess({ ...t.process, id: draft.id, units: draft.units, image: draft.image });
    setDraft(d => ({ ...d, ...p, id: d.id, name: d.name || p.name, description: d.description || p.description }));
    setLines(p.lines);
  }

  async function pickImage(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setMsg('');
    try { set({ image: await projectImageFromFile(f) }); }
    catch (err) { setMsg(`Error: ${err.message}`); }
  }

  async function save() {
    if (errors.length) { setMsg(`Error: ${errors.join(' ')}`); return; }
    setBusy(true); setMsg('Saving...');
    try {
      const clean = { ...cleanProjectProcess(proc), updatedBy: localStorage.getItem('kmc_username') || '', updatedAt: new Date().toISOString() };
      // 1. The register, which the server checks when a job order is filed.
      //    A project on its own lines only takes no job orders, so it is not registered.
      if (needsRegister(clean)) {
        const r = await jobData.saveOtherProjects([registerRow(clean)]);
        if (r?.result?.invalid?.length) throw new Error(`The register refused ${r.result.invalid.join(', ')}.`);
      }
      // 2. The catalog: the live copy with only this project changed, so bus
      //    data edited meanwhile in Catalog Admin is never overwritten.
      const live = await readLiveCatalog();
      if (!live) throw new Error('The live catalog could not be read, so nothing was changed there. Try again.');
      const res = await saveCatalog(withProjectProcess(live, clean.id, clean, catalog?.projectProcesses));
      if (!res?.ok) throw new Error(res?.error === 'unauthorized' ? 'The server refused this sign-in for the catalog (admins only). Sign in again as an admin.' : `The catalog was not saved${res?.error ? ` (${res.error})` : ''}.`);
      setMsg('Saved - visible to everyone.');
      onDone?.(clean);
    } catch (e) { setMsg(`Error: ${JOB_ERRORS[e.message] || e.message}`); }
    setBusy(false);
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <button className="kmc-btn ghost" onClick={() => onDone?.(null)}>Back</button>
        <strong style={{ fontSize: 16 }}>{isNew ? (registerEntry ? `Set up ${registerEntry.id}` : 'New project') : `Edit ${project.id}`}</strong>
      </div>

      <div className="kmc-panel" style={{ padding: '14px 16px', display: 'grid', gap: 12 }}>
        <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={unitMode} onChange={e => set({ independent: e.target.checked })} style={{ marginTop: 3 }} />
          <span><strong>Track each unit by its ID</strong> (chargers, cabinets and the like): the project runs on lines of its own, separate from the buses,
            with a standard time on each station and a dashboard per unit and for the whole project.</span>
        </label>
        {unitMode && isNew && (
          <div style={{ maxWidth: 520 }}>
            <label style={label} htmlFor="pp-template">Start from a template (optional)</label>
            <select id="pp-template" style={inp} value="" onChange={e => applyTemplate(e.target.value)}>
              <option value="">Choose a template...</option>
              {PROJECT_TEMPLATES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </div>
        )}
        {isNew && !registerEntry && unset.length > 0 && (
          <div style={{ maxWidth: 520 }}>
            <label style={label} htmlFor="pp-register">File under a project in the register (optional)</label>
            <select id="pp-register" style={inp} value={fromRegister ? draft.id : ''} onChange={e => pickRegister(e.target.value)}>
              <option value="">A new project ID</option>
              {groupByKra(unset).map(g => (
                <optgroup key={g.kra || '-'} label={g.kra || 'No KRA'}>
                  {g.projects.map(r => <option key={r.id} value={String(r.id).toUpperCase()}>{r.id} · {r.name}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <div>
            <label style={label} htmlFor="pp-id">Project ID</label>
            <input id="pp-id" style={inp} value={draft.id} disabled={!isNew || fromRegister} onChange={e => set({ id: e.target.value.toUpperCase() })} placeholder="e.g. PRJ-001" />
          </div>
          <div><label style={label} htmlFor="pp-name">Name</label><input id="pp-name" style={inp} value={draft.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Steel water tank" /></div>
          <div><label style={label} htmlFor="pp-client">Client (optional)</label><input id="pp-client" style={inp} value={draft.client} onChange={e => set({ client: e.target.value })} /></div>
          <div><label style={label} htmlFor="pp-kra">Key result area (KRA)</label>
            <input id="pp-kra" style={inp} list="pp-kras" value={draft.kra || ''} onChange={e => set({ kra: e.target.value })} placeholder="e.g. 4. Product Development" />
            <datalist id="pp-kras">{kras.map(k => <option key={k} value={k} />)}</datalist></div>
          {unitMode && <div><label style={label} htmlFor="pp-unit">Units are called</label><input id="pp-unit" style={inp} value={draft.unitLabel || ''} onChange={e => set({ unitLabel: e.target.value })} placeholder="e.g. CIN, serial" /></div>}
        </div>
        <div><label style={label} htmlFor="pp-desc">Description (optional)</label><input id="pp-desc" style={inp} value={draft.description} onChange={e => set({ description: e.target.value })} /></div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ width: 180, height: 110, borderRadius: 12, border: '1px dashed var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', background: 'var(--input-bg)' }}>
            {draft.image ? <img src={draft.image} alt={`${draft.id || 'Project'} picture`} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
              : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No picture</span>}
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            <label className="kmc-btn" style={{ cursor: 'pointer' }}>{draft.image ? 'Change picture' : 'Upload PNG'}
              <input type="file" accept="image/png,.png" onChange={pickImage} style={{ display: 'none' }} aria-label="Project picture (PNG)" />
            </label>
            {draft.image && <button className="kmc-btn ghost" style={small} onClick={() => set({ image: '' })}>Remove picture</button>}
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Shrunk to fit the card, so it stays small.</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 10 }}>
        <div className="kmc-label">Lines, in the order the work goes through them</div>
        {lines.map((l, i) => (
          <LineEditor key={i} catalog={catalog} value={l} index={i} count={lines.length} unitMode={unitMode}
            onRename={unitMode ? name => setLines(ls => ls.map((x, k) => (k === i ? { ...x, line: name } : x))) : null}
            onChange={v => setLines(ls => ls.map((x, k) => (k === i ? v : x)))}
            onMove={d => setLines(ls => move(ls, i, d))}
            onRemove={() => { if (!l.stations.length || window.confirm(`Remove ${l.line} and its ${l.stations.length} stations from this project?`)) setLines(ls => ls.filter((_, k) => k !== i)); }} />
        ))}
        {free.length > 0 && !unitMode && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {free.map(l => <button key={l} className="kmc-btn" onClick={() => setLines(ls => [...ls, { line: l, stations: [] }])}>+ {l}</button>)}
          </div>
        )}
        {unitMode && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input style={{ ...inp, width: 280 }} value={newLine} onChange={e => setNewLine(e.target.value)} placeholder="e.g. Cabinet Assembly" aria-label="New line name" />
            <button className="kmc-btn" disabled={!newLine.trim() || lines.some(l => l.line.toLowerCase() === newLine.trim().toLowerCase())}
              onClick={() => { setLines(ls => [...ls, { line: newLine.trim(), stations: [] }]); setNewLine(''); }}>+ Add line</button>
          </div>
        )}
      </div>

      {unitMode && <UnitsEditor label={draft.unitLabel} units={draft.units || []} onChange={units => set({ units })} />}

      {errors.length > 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Still needed: {errors.join(' ')}</div>}
      {msg && <div style={{ fontSize: 13, color: msg.startsWith('Error:') ? 'var(--accent-text)' : 'var(--text-secondary)' }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="kmc-btn primary" disabled={busy || errors.length > 0} onClick={save}>{busy ? 'Saving...' : 'Save project'}</button>
        <button className="kmc-btn ghost" onClick={() => onDone?.(null)}>Cancel</button>
      </div>
    </div>
  );
}
