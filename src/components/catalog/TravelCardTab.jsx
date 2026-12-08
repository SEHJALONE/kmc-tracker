import { useEffect, useMemo, useState } from 'react';
import { resolveTcCatalog, BUS_MODELS, modelKindOf, codeOf, activityModelTag } from '../../utils/tcCatalog';
import { stationLabelForModel } from '../../data/travelCardSeed';
import { fetchStationTimes } from '../../hooks/useStationTimes';
import { canonicalStationCode } from '../../data/stations';
import { syncStationToTravelCard, ensureTrackerStation } from '../../utils/catalogGaps';
import { lineMatchesStation, lineFamilyOf, splitCodeAndName } from '../../utils/stationLine';
import { PAINT_LINE, PAINT_TC_LINE, applyPaintProcess } from '../../data/paintShopProcess';
import { eeProcessOutdated, applyEeProcess } from '../../data/eeTrimProcess';
import { chassisProcessOutdated, applyChassisProcess } from '../../data/chassisProcess';
import { trimProcessOutdated, applyTrimProcess } from '../../data/trimProcess';
import { applyModelEdit, renameForModels, splitStation, shareStation, sharingOf, sharedGroup, slotOf, readSlot } from '../../utils/modelOverrides';

// Catalog Admin → Travel Card. Laid out the way the card itself is filled:
// pick the bus model, the production line and the station exactly as an
// operator would, then edit what that card shows — the station list on the
// line, which models see it, its Activities and its Consumables & Materials.
// It reads through the same resolver as the card (src/utils/tcCatalog.js), so
// what is listed here is what the card will show for that model.

const KINDS = ['EVS', 'KDC', 'KEC'];
const box = { border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 14, marginBottom: 12 };
const hd = { fontSize: 13, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.04em', margin: '0 0 10px', fontWeight: 700 };
const note = { fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5 };

function ModelChecks({ value, onChange, label }) {
  // No entry (or all three ticked) = applies to every model.
  const on = Array.isArray(value) && value.length ? value : KINDS;
  const toggle = k => {
    const next = on.includes(k) ? on.filter(x => x !== k) : [...on, k];
    if (!next.length) return;   // at least one model
    onChange(next.length === KINDS.length ? null : KINDS.filter(x => next.includes(x)));
  };
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
      <span style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</span>
      {KINDS.map(k => (
        <label key={k} style={{ display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={on.includes(k)} onChange={() => toggle(k)} /> {k}
        </label>
      ))}
    </div>
  );
}

// A built-in process that differs from the catalog. Renaming a station or
// editing its activities also makes it differ, so the banner says so and can
// be closed for good ("Keep my edits", saved with the catalog).
function ProcessBanner({ title, children, onUse, useLabel, onKeep, btn }) {
  return (
    <div style={{ ...box, borderColor: 'rgba(255,154,10,0.45)', background: 'rgba(255,154,10,0.08)' }}>
      <div style={hd}>{title}</div>
      <div style={{ ...note, marginBottom: 10 }}>
        {children} Station names and activities you changed here yourself are replaced too.
        If these differences are your own edits, keep them. Nothing is saved until you press Save all.
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button style={btn} onClick={onUse}>{useLabel}</button>
        <button style={btn} onClick={onKeep}>Keep my edits</button>
      </div>
    </div>
  );
}

export default function TravelCardTab({ draft, touch, inp, btn, ListEditor }) {
  const base = { tcLines: draft.tcLines, acts: draft.acts, res: draft.res, lineModels: draft.lineModels, stationModels: draft.stationModels };
  const tc = useMemo(() => resolveTcCatalog({}, base), [draft.tcLines, draft.acts, draft.res, draft.lineModels, draft.stationModels]);
  const [busModel, setBusModel] = useState('12m KDC');
  const [line, setLine] = useState('');
  const [code, setCode] = useState('');
  const [newLine, setNewLine] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [times, setTimes] = useState(null);
  // Other models this station's edits also go to. Unticked by default, and
  // cleared whenever another model or station is picked.
  const [also, setAlso] = useState([]);
  // Asked inside the page, not with confirm(): pop-ups are blocked in the
  // in-app browser and some others, and a blocked confirm() reads as Cancel.
  const [ask, setAsk] = useState(null);   // { text, ok, run }
  useEffect(() => { setAlso([]); setAsk(null); }, [busModel, line, code]);
  useEffect(() => { fetchStationTimes().then(setTimes).catch(() => setTimes(null)); }, []);

  const kind = modelKindOf(busModel);
  const lines = tc.visibleLines(busModel);
  const hiddenLines = Object.keys(draft.tcLines).filter(l => !lines.includes(l));
  const lineStations = line ? (draft.tcLines[line] || []) : [];
  const shownStations = line ? tc.stationsFor(line, busModel) : [];
  const station = lineStations.find(s => codeOf(s) === code) || '';
  const name = station ? station.replace(/^[^:]+:\s*/, '') : '';
  const actsKey = code ? tc.actsKey(code, busModel) : '';
  const actsList = (actsKey && draft.acts[actsKey]) || [];
  const shown = tc.actsFor(code, busModel);
  // Which models have this station, where each gets its data, and whether this
  // line is the one the picked model fills it on (else edit the line as is).
  const sharing = code ? sharingOf(draft, code, line) : [];
  const me = sharing.find(r => r.kind === kind && r.line === line);
  const others = sharing.filter(r => r.kind !== kind);
  const group = code ? sharedGroup(draft, code) : [];
  const inGroup = group.includes(kind);
  const resList = me ? readSlot(draft, slotOf(draft, 'res', code, kind, line)) : tc.resFor(line, code);
  const lineUsers = sharing.filter(r => r.line === line).map(r => r.kind);
  const canSplit = group.length > 0 || sharing.some(r => r.with.length || r.resWith.length);
  const designed = times && code ? (times.getMinutes(`${kind}:${code}`) ?? times.getMinutes(code)) : null;

  // ── edits ──
  const setStations = next => touch(d => { d.tcLines[line] = next; return d; });
  const moveStation = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= lineStations.length) return;
    const next = [...lineStations]; [next[i], next[j]] = [next[j], next[i]]; setStations(next);
  };
  // Renames on this line (and the ticked models' lines), and sets the same name
  // on the Bus Tracker for the models that see it (utils/modelOverrides.js).
  const renameStation = v => touch(d => renameForModels(d, { code, kind, line, name: v, also: me ? also : [] }));
  const removeStation = c => setAsk({
    text: `Remove ${c} from "${line}"? Its activities and consumables are kept (other lines may use the same code).`,
    ok: `Remove ${c}`,
    run: () => { touch(d => { d.tcLines[line] = (d.tcLines[line] || []).filter(s => codeOf(s) !== c); return d; }); if (c === code) setCode(''); },
  });
  const addStation = () => {
    // Travel Card EE stations are written "T01-07 EE" (space), so keep that
    // whether it is typed "T01-07 EE" or "T01-07-EE".
    // "T01-07 DOORS" in the code box is the code T01-07 and the name DOORS.
    const typed = splitCodeAndName(newCode);
    const c = typed.code.replace(/-EE$/, ' EE');
    const label = newName.trim() || typed.name;
    if (!c || !line) return;
    if (lineStations.some(s => codeOf(s) === c)) { setCode(c); return; }
    if (!lineMatchesStation(line, c)) { alert(`${c} belongs to ${lineFamilyOf(c)}, not "${line}". Pick that line first, then add the station.`); return; }
    if (!label) return;
    // Also on the Bus Tracker's list (Stations tab), so it can be given to people.
    touch(d => { d.tcLines[line] = [...(d.tcLines[line] || []), `${c}: ${label}`]; ensureTrackerStation(d, line, c, label); return d; });
    setCode(c); setNewCode(''); setNewName('');
  };
  const addLine = () => {
    const l = newLine.trim();
    if (!l) return;
    touch(d => { if (!d.tcLines[l]) d.tcLines[l] = []; if (!d.res[l]) d.res[l] = {}; return d; });
    setLine(l); setCode(''); setNewLine('');
  };
  // "All models" is stored as an explicit list. Deleting the entry instead let
  // the built-in restriction (e.g. "EVS only") come back on the next load.
  const setLineModels = v => touch(d => { d.lineModels[line] = v || [...KINDS]; return d; });
  // The station's ticks here and its models on the Bus Tracker are kept the same,
  // and a model it gains gets the station on its own line (utils/catalogGaps.js).
  const setStationModels = v => touch(d => {
    const fams = v || [...KINDS];
    d.stationModels[code] = fams;
    const key = Object.keys(d.stations || {}).find(k => canonicalStationCode(k) === canonicalStationCode(code));
    if (key) { d.stations[key].models = [...fams]; syncStationToTravelCard(d, key); }
    return d;
  });
  // An edit for this model reaches only the ticked models (and a shared group);
  // every other model keeps what it shows now (utils/modelOverrides.js).
  const setActs = next => touch(d => {
    if (me) return applyModelEdit(d, { field: 'acts', code, kind, line, next, also });
    d.acts[actsKey] = next; return d;
  });
  const toggleAlso = k => setAlso(a => (a.includes(k) ? a.filter(x => x !== k) : [...a, k]));
  const split = () => setAsk({
    text: `Split ${code}? Every model keeps its own copy of what it shows now, and later edits only change the model they are made for.`,
    ok: 'Split',
    run: () => touch(d => splitStation(d, code, line)),
  });
  const newSharers = also.filter(k => !group.includes(k));
  const share = () => {
    const kinds = [...new Set([...group, ...also])];
    setAsk({
      text: `Share ${code} between ${[kind, ...newSharers].join(', ')}? ${newSharers.join(', ')} will show the ${kind} activities and consumables from now on, and later edits to any of them go to all of them.`,
      ok: 'Share',
      run: () => { touch(d => shareStation(d, code, kinds, kind, line)); setAlso([]); },
    });
  };
  // The live catalog can still hold the old Paint Shop list (the Nov 2026
  // process was only half applied). One button puts the whole process in.
  const paintOutdated = JSON.stringify(draft.tcLines[PAINT_LINE] || []) !== JSON.stringify(PAINT_TC_LINE);
  const usePaintProcess = () => touch(d => {
    const t = applyPaintProcess({ tcLines: d.tcLines, acts: d.acts, res: d.res, stationModels: d.stationModels, stations: d.stations });
    return { ...d, tcLines: t.tcLines, acts: t.acts, res: t.res, stationModels: t.stationModels, stations: t.stations };
  });
  // EVS / KDC EE stations from the 2026 EE Trim Line travel card tools.
  const eeOutdated = eeProcessOutdated({ tcLines: draft.tcLines, acts: draft.acts });
  const useEeProcess = () => touch(d => {
    const t = applyEeProcess({ tcLines: d.tcLines, acts: d.acts, stations: d.stations });
    return { ...d, tcLines: t.tcLines, acts: t.acts, stations: t.stations };
  });
  // Chassis Lines 01 and 02 from "CHASSIS LINE STATIONS" (Nov 2026).
  const chassisOutdated = chassisProcessOutdated({ tcLines: draft.tcLines, acts: draft.acts });
  const useChassisProcess = () => touch(d => {
    const t = applyChassisProcess({ tcLines: d.tcLines, acts: d.acts, res: d.res, stations: d.stations });
    return { ...d, tcLines: t.tcLines, acts: t.acts, res: t.res, stations: t.stations };
  });
  // KDC main trim stations from the Trim Travel Card (FM004 Rev #01).
  const trimOutdated = trimProcessOutdated({ tcLines: draft.tcLines, acts: draft.acts });
  const useTrimProcess = () => touch(d => {
    const t = applyTrimProcess({ tcLines: d.tcLines, acts: d.acts });
    return { ...d, tcLines: t.tcLines, acts: t.acts };
  });
  const kept = draft.keptProcessEdits || {};
  const keep = k => touch(d => { d.keptProcessEdits = { ...(d.keptProcessEdits || {}), [k]: true }; return d; });
  const setRes = next => touch(d => {
    if (me) return applyModelEdit(d, { field: 'res', code, kind, line, next, also });
    if (!d.res[line]) d.res[line] = {}; d.res[line][code] = next; return d;
  });

  return (
    <div>
      {ask && (
        <div role="alertdialog" style={{ ...box, borderColor: 'rgba(255,154,10,0.45)', background: 'rgba(255,154,10,0.08)' }}>
          <div style={{ ...note, color: 'var(--text-primary)', marginBottom: 10 }}>{ask.text}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button style={btn} onClick={() => { const run = ask.run; setAsk(null); run(); }}>{ask.ok}</button>
            <button style={btn} onClick={() => setAsk(null)}>Cancel</button>
          </div>
        </div>
      )}
      <div style={{ ...hd, marginBottom: 6 }}>Travel card - choose the bus and station the way the card does, then edit what it shows</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, marginBottom: 14 }}>
        <label style={note}>Bus model
          <select style={inp} value={busModel} onChange={e => { setBusModel(e.target.value); setCode(''); }}>
            {BUS_MODELS.map(m => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label style={note}>Production line
          <select style={inp} value={line} onChange={e => { setLine(e.target.value); setCode(''); }}>
            <option value="">Select line…</option>
            {lines.map(l => <option key={l}>{l}</option>)}
            {hiddenLines.length > 0 && <optgroup label={`Not shown for ${kind}`}>{hiddenLines.map(l => <option key={l}>{l}</option>)}</optgroup>}
          </select>
        </label>
        <label style={note}>Station
          <select style={inp} value={code} disabled={!line} onChange={e => setCode(e.target.value)}>
            <option value="">Select station…</option>
            {lineStations.map(s => (
              <option key={s} value={codeOf(s)}>{stationLabelForModel(s, kind)}{shownStations.includes(s) ? '' : ` (not shown for ${kind})`}</option>
            ))}
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <input style={{ ...inp, width: 220 }} value={newLine} onChange={e => setNewLine(e.target.value)} placeholder="New line, e.g. Trim Line 03 — EVS" />
        <button style={btn} onClick={addLine}>+ Add line</button>
      </div>

      {line && !code && (
        <div style={box}>
          <div style={hd}>Line · {line}</div>
          <ModelChecks label="Whole line shown for" value={draft.lineModels[line]} onChange={setLineModels} />
          <div style={{ ...note, marginTop: 6 }}>
            These ticks are for the <strong>whole line</strong>: unticking a model removes this line from every Travel Card for that model.
            To change one station, click its code below and use the ticks there.
          </div>
          <div style={{ ...note, margin: '10px 0 8px' }}>Stations in the order the card lists them. Click a code to edit its activities and consumables.</div>
          {lineStations.map((s, i) => {
            const c = codeOf(s);
            const m = draft.stationModels[c];
            return (
              <div key={s} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 5 }}>
                <button style={{ ...btn, fontFamily: 'inherit', minWidth: 92, textAlign: 'left' }} onClick={() => setCode(c)}>{c}</button>
                <span style={{ flex: 1, fontSize: 13, color: shownStations.includes(s) ? 'var(--text-primary)' : 'var(--text-dim)' }}>
                  {s.replace(/^[^:]+:\s*/, '')}{m && m.length < 3 && <em style={{ fontSize: 12, color: 'var(--text-dim)', marginLeft: 6 }}>{m.join(' + ')} only</em>}
                </span>
                <button style={btn} title="Move up" onClick={() => moveStation(i, -1)}>↑</button>
                <button style={btn} title="Move down" onClick={() => moveStation(i, 1)}>↓</button>
                <button style={btn} title="Remove from this line" onClick={() => removeStation(c)}>×</button>
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            <input style={{ ...inp, width: 120, fontFamily: 'inherit' }} value={newCode} onChange={e => setNewCode(e.target.value)} placeholder="Code e.g. T03-07" />
            <input style={{ ...inp, flex: 1, minWidth: 160 }} value={newName} onChange={e => setNewName(e.target.value)} placeholder="Station name" onKeyDown={e => e.key === 'Enter' && addStation()} />
            <button style={btn} disabled={!newCode.trim() || !(newName.trim() || splitCodeAndName(newCode).name)} title={newName.trim() ? '' : 'Type the station name too'} onClick={addStation}>+ Add station</button>
          </div>
        </div>
      )}

      {line && code && (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
            <button style={btn} onClick={() => setCode('')}>← All stations on {line}</button>
            <span style={note}>
              For a <strong>{busModel}</strong> the card shows <strong>{shown.length}</strong> activit{shown.length === 1 ? 'y' : 'ies'} and <strong>{resList.length}</strong> preset consumable{resList.length === 1 ? '' : 's'} here.
            </span>
          </div>

          <div style={box}>
            <div style={hd}>Station</div>
            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8, marginBottom: 10 }}>
              <label style={note}>Code<input style={{ ...inp, fontFamily: 'inherit' }} value={code} disabled /></label>
              <label style={note}>Name on the card<input style={inp} value={name} onChange={e => renameStation(e.target.value)} /></label>
            </div>
            {lineUsers.length > 1 && <div style={{ ...note, marginBottom: 10 }}>{lineUsers.join(', ')} all use this line, so the station name here is the same for them.</div>}
            <div style={{ ...note, marginBottom: 10 }}>A new name here is also the Bus Tracker name for the models that see it (Stations tab).</div>
            <ModelChecks label="This station shown for" value={draft.stationModels[code]} onChange={setStationModels} />
            <div style={{ ...note, marginTop: 10 }}>
              Designed time on the card: <strong>{designed ? `${designed} min` : 'not set'}</strong> - read from the Station Times sheet{designed ? '' : ' (operators are asked to type it)'}; change it there.
            </div>
          </div>

          {me && (
            <div style={box}>
              <div style={hd}>Models - editing for {kind}</div>
              <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
                {sharing.map(r => (
                  <div key={r.kind} style={{ fontSize: 13, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ minWidth: 40 }}>{r.kind}</strong>
                    <span style={{ color: 'var(--text-dim)' }}>
                      {r.shared
                        ? `Shared with ${group.filter(k => k !== r.kind).join(', ')}: an edit to one changes all`
                        : `Own data${r.with.length ? ` (same activities as ${r.with.join(', ')} today, not linked)` : ''}`}
                      {r.line !== line ? ` - on "${r.line}"` : ''}
                    </span>
                  </div>
                ))}
              </div>
              {others.length > 0 ? (
                <>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Edits here also change</span>
                    {others.map(r => {
                      const locked = inGroup && r.shared;
                      return (
                        <label key={r.kind} style={{ display: 'flex', gap: 5, alignItems: 'center', cursor: locked ? 'default' : 'pointer' }}>
                          <input type="checkbox" checked={locked || also.includes(r.kind)} disabled={locked} onChange={() => toggleAlso(r.kind)} /> {r.kind}{locked ? ' (shared)' : ''}
                        </label>
                      );
                    })}
                  </div>
                  <div style={{ ...note, marginTop: 6 }}>
                    Unticked models keep exactly what they show now. The ticks apply to the name, activities and consumables below, and clear when you pick another model or station.
                  </div>
                </>
              ) : <div style={note}>No other model has this station.</div>}
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {newSharers.length > 0 && <button style={btn} onClick={share}>Share with {newSharers.join(', ')} from now on</button>}
                {canSplit && <button style={btn} onClick={split}>Split: each model keeps its own copy</button>}
              </div>
            </div>
          )}

          <div style={box}>
            <div style={hd}>Activities - {code}</div>
            <ListEditor items={actsList} onChange={setActs} placeholder="Activity description" movable
              hint={a => { const t = activityModelTag(a); return t && t !== busModel ? `only shown for ${t}` : ''; }} />
            <div style={{ ...note, marginTop: 6 }}>End an activity with a model in brackets, e.g. “… (7m EVS)”, to show it for that model only.</div>
          </div>

          <div style={box}>
            <div style={hd}>Consumables &amp; Materials Used - {code}</div>
            <ListEditor items={resList} onChange={setRes} placeholder="Consumable or material name" movable />
            <div style={{ ...note, marginTop: 6 }}>Preset rows the operator enters quantities for. Items operators add themselves on the card are shared per station and are not edited here.</div>
          </div>
        </>
      )}
      {!line && <div style={note}>Pick a production line to see its stations.</div>}
      {trimOutdated && !kept.trim && (
        <ProcessBanner btn={btn} title="KDC trim process" onUse={useTrimProcess} useLabel="Use the KDC Trim Travel Card" onKeep={() => keep('trim')}>
          The KDC Trim Line main stations here are not the Trim Travel Card (KMC.DPD.04/26-FM004, Rev #01).
          Using it replaces the names and activities of T01-01 to T01-11 for KDC. EE stations, sub-assembly
          stations, consumables, EVS and KEC stay as they are.
        </ProcessBanner>
      )}
      {chassisOutdated && !kept.chassis && (
        <ProcessBanner btn={btn} title="Chassis lines process" onUse={useChassisProcess} useLabel="Use the Nov 2026 chassis process" onKeep={() => keep('chassis')}>
          The Chassis Line 01 and 02 lists here are not the Nov 2026 process (CHASSIS LINE STATIONS).
          Using it replaces the EVS, KDC and KEC chassis stations, activities and consumables (KEC follows EVS),
          moves the quality gates to the end of their lines (CQ-02 goes to Chassis Line 02) and archives
          stations no model uses any more. Some codes then mean different work (for example EVS C02-04 becomes
          Steering and Pneumatic), so do it between shifts.
        </ProcessBanner>
      )}
      {eeOutdated && !kept.ee && (
        <ProcessBanner btn={btn} title="EE stations process" onUse={useEeProcess} useLabel="Use the 2026 EE process" onKeep={() => keep('ee')}>
          The EVS or KDC EE stations here are not the 2026 process (EVS and KDC EE Trim Line Production Travel Card Tool 2026).
          Using it replaces their station names and activities, and adds T01-01 EE and T01-09 EE for EVS.
          Consumables and KEC stay as they are.
        </ProcessBanner>
      )}
      {paintOutdated && !kept.paint && (
        <ProcessBanner btn={btn} title="Paint Shop process" onUse={usePaintProcess} useLabel="Use the Nov 2026 Paint Shop process" onKeep={() => keep('paint')}>
          The Paint Shop list here is not the Nov 2026 process (KVP 12 KDC Paint Shop Production Travel Tool Form).
          Using it gives every model the same {PAINT_TC_LINE.length} paint stations with their activities and consumables,
          and archives P02-05 and P03-03. Some codes then mean different work (for example P07-02 becomes Branding),
          so do it between shifts.
        </ProcessBanner>
      )}
    </div>
  );
}
