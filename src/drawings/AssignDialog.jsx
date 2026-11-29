import { useMemo, useState } from 'react';
import { BUS_MODELS } from '../utils/tcCatalog';
import { cleanAssignment } from './library';
import { projectChoices, stationGroups } from './stationOptions';

// Choose the project(s), bus model(s) and station(s) for one or many drawings.

const toggle = (list, value) => (list.includes(value) ? list.filter(v => v !== value) : [...list, value]);

export default function AssignDialog({ catalog, drawings, onSave, onClose }) {
  // Editing one drawing starts from what it has; several start empty.
  const start = drawings.length === 1 ? cleanAssignment(drawings[0]) : { projects: [], models: [], stations: [] };
  const [value, setValue] = useState(start);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const projects = useMemo(() => projectChoices(catalog), [catalog]);
  const groups = useMemo(() => stationGroups(catalog, value), [catalog, value.projects, value.models]);

  const flip = (field, item) => setValue(v => ({ ...v, [field]: toggle(v[field], item) }));
  const needle = find.trim().toLowerCase();
  const ready = value.projects.length && value.stations.length;

  const chip = (field, item, label = item) => (
    <label key={`${field}:${item}`} className={`dl-chip${value[field].includes(item) ? ' on' : ''}`}>
      <input type="checkbox" checked={value[field].includes(item)} onChange={() => flip(field, item)} />
      {label}
    </label>
  );

  const save = async () => {
    setBusy(true);
    try { await onSave(value); } finally { setBusy(false); }
  };

  return (
    <div className="dl-veil" role="dialog" aria-modal="true" aria-label="Assign drawings">
      <div className="dl-dialog kmc-panel">
        <div className="kmc-title">Assign {drawings.length === 1 ? drawings[0].name : `${drawings.length} drawings`}</div>

        <div className="kmc-label">1. Project(s)</div>
        <div className="dl-chips">
          {projects.bus.map(p => chip('projects', p))}
          {projects.other.map(p => chip('projects', p, `${p} (other project)`))}
          {!projects.bus.length && !projects.other.length && <span>No projects found in the catalog.</span>}
        </div>

        <div className="kmc-label">2. Bus model(s): none chosen means all</div>
        <div className="dl-chips">{BUS_MODELS.map(m => chip('models', m))}</div>

        <div className="kmc-label">3. Station(s): {value.stations.length} chosen</div>
        <input className="kmc-input" type="search" placeholder="Find a station by code or name" aria-label="Find a station"
          value={find} onChange={e => setFind(e.target.value)} />
        <div className="dl-stations">
          {groups.map(group => {
            const shown = group.stations.filter(s => !needle || s.label.toLowerCase().includes(needle));
            if (!shown.length) return null;
            const all = shown.every(s => value.stations.includes(s.code));
            return (
              <fieldset key={group.line}>
                <legend>
                  {group.line}
                  <button type="button" className="kmc-btn ghost" onClick={() => setValue(v => ({
                    ...v,
                    stations: all ? v.stations.filter(c => !shown.some(s => s.code === c)) : [...new Set([...v.stations, ...shown.map(s => s.code)])],
                  }))}>{all ? 'Clear line' : 'All'}</button>
                </legend>
                <div className="dl-chips">{shown.map(s => chip('stations', s.code, s.label))}</div>
              </fieldset>
            );
          })}
        </div>

        <div className="dl-actions">
          {!ready && <span>Choose at least one project and one station.</span>}
          <button type="button" className="kmc-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="kmc-btn primary" disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Save assignment'}</button>
        </div>
      </div>
    </div>
  );
}
