import { useCallback, useEffect, useRef, useState } from 'react';
import DrawingPane from './DrawingPane';
import Icon from './icons';
import usePhone from './usePhone';
import useTapToHide from './useTapToHide';
import { hasUnsaved, loadAnnotations, saveAnnotations } from './annotationStore';
import { loadCalibration, saveCalibration } from './calibrationStore';
import { asFile, fingerprint } from './savedDrawings';
import { MAX_OPEN, fileKind } from './fileKinds';
import { UNIT_CHOICES } from './geometry';
import { DEFAULT_ZOOM_SPEED, buttonFactor } from './gestures';
import './drawings.css';

// The drawing reader: look at library drawings in tabs or side by side, zoom,
// pan, rotate, isolate layers, select text and measure.
//
// `canManage` (CAD Engineer) edits what everyone sees: notes, published
// measurements, units and calibration. Everyone else sees those read-only and
// keeps their own measurements on top.

const MEASURE_TOOLS = [
  ['distance', 'Distance'], ['angle', 'Angle'], ['area', 'Area'], ['radius', 'Radius'], ['calibrate', 'Calibrate'],
];

const HINTS = {
  text: 'Tap a word, or drag a box around several.',
  distance: 'Pick two points, or two parallel lines for the gap between them.',
  angle: 'Pick a point on one side, the corner, then a point on the other side.',
  area: 'Pick each corner, then the first corner again (or Finish area).',
  radius: 'Pick a circle or arc.',
  calibrate: 'Pick two points whose real distance you know.',
};

const toolFits = (tool, doc) => {
  if (tool === 'pan') return true;
  if (!doc) return false;
  if (tool === 'radius') return doc.kind === 'dxf';
  if (tool === 'calibrate') return doc.kind !== 'dxf';
  if (tool === 'text') return doc.kind !== 'image';
  return true;
};

// Per-device preferences. Storage can be blocked, so failures are ignored.
const remembered = (key, fallback) => {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};
const remember = (key, value) => {
  try { localStorage.setItem(key, value); } catch { /* not essential */ }
};

let nextId = 1;

export default function DrawingWorkspace({
  records = [], library, onBack = null, canManage = false, canCalibrate = false, userName = '',
}) {
  const [docs, setDocs] = useState([]);
  const [recent, setRecent] = useState([]);   // ids, most recently used first
  const [layout, setLayout] = useState(1);
  const [tool, setTool] = useState('pan');
  const [snapping, setSnapping] = useState(true);
  const [ortho, setOrtho] = useState(false);
  const [unit, setUnit] = useState(() => {
    const saved = remembered('kmc_drawing_unit', 'mm');
    return UNIT_CHOICES.includes(saved) ? saved : 'mm';
  });
  const [speed, setSpeed] = useState(() => Number(remembered('kmc_drawing_zoom_speed', '')) || DEFAULT_ZOOM_SPEED);
  const [background, setBackground] = useState('dark');
  const [showLayers, setShowLayers] = useState(false);
  const [notice, setNotice] = useState('');
  const [showList, setShowList] = useState(false);   // the other drawings
  const [showNotes, setShowNotes] = useState(!canManage);
  const phone = usePhone();
  const [sheet, setSheet] = useState('');          // phone: which bottom sheet is up
  const [measuring, setMeasuring] = useState(false);   // phone: measuring strip raised
  const panes = useRef(new Map());
  const seen = useRef(new Set());   // drawings that have been on screen
  const rootRef = useRef(null);
  const opened = useRef(new Set());  // record ids already loading or open
  const docsRef = useRef(docs);
  docsRef.current = docs;

  const activeId = recent[0] ?? null;
  const active = docs.find(d => d.id === activeId) || null;
  const onScreen = recent.slice(0, layout);
  const shownCount = docs.filter(d => onScreen.includes(d.id)).length;
  onScreen.forEach(id => seen.current.add(id));

  useEffect(() => remember('kmc_drawing_unit', unit), [unit]);
  useEffect(() => remember('kmc_drawing_zoom_speed', String(speed)), [speed]);

  const activate = useCallback(id => {
    setRecent(r => (r[0] === id ? r : [id, ...r.filter(x => x !== id)]));
  }, []);

  // Puts a library drawing on screen with what has been saved for it.
  const openRecord = useCallback(async record => {
    const already = docsRef.current.find(d => d.recordId === record.id);
    if (already) { activate(already.id); return; }
    if (opened.current.has(record.id)) return;
    if (opened.current.size >= MAX_OPEN) { setNotice(`Close a drawing first (${MAX_OPEN} at most).`); return; }
    opened.current.add(record.id);
    try {
      const file = asFile({ name: record.name, dxf: await library.file(record) });
      const kind = fileKind(record.name);
      const hash = await fingerprint(file);
      // The CAD Engineer edits the published set; others add their own beside it.
      const own = canManage ? null : loadAnnotations(hash, userName);
      const mine = canManage ? record.measurements : own?.measurements || [];
      const doc = {
        id: nextId++, recordId: record.id, record, hash, name: record.name, kind, url: URL.createObjectURL(file),
        page: 1, pages: 1, layers: [], notes: record.notes || '',
        shared: canManage ? [] : record.measurements,
        measurements: mine, savedJson: JSON.stringify(mine),
        calibration: { ...(kind === 'dxf' || canManage ? {} : loadCalibration(hash)), ...record.calibration },
        fileUnit: own?.fileUnit || record.fileUnit || '',
      };
      setDocs(all => [...all, doc]);
      setRecent(r => [...r, doc.id]);
    } catch (error) {
      opened.current.delete(record.id);
      setNotice(`${record.name} could not be opened: ${error.message}`);
    }
  }, [library, canManage, userName, activate]);

  useEffect(() => {
    records.slice(0, MAX_OPEN).reduce((chain, record) => chain.then(() => openRecord(record)), Promise.resolve());
  }, []);

  const discardOk = list => !list.some(hasUnsaved)
    || window.confirm('There are measurements you have not saved. Leave without saving them?');

  const close = id => {
    const doc = docs.find(d => d.id === id);
    if (!doc || !discardOk([doc])) return;
    URL.revokeObjectURL(doc.url);
    opened.current.delete(doc.recordId);
    panes.current.delete(id);
    setDocs(all => all.filter(d => d.id !== id));
    setRecent(r => r.filter(x => x !== id));
  };

  useEffect(() => () => docsRef.current.forEach(d => URL.revokeObjectURL(d.url)), []);

  useEffect(() => {
    const warn = e => { if (docsRef.current.some(hasUnsaved)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const update = useCallback((id, change) => {
    setDocs(all => all.map(d => (d.id === id ? { ...d, ...change(d) } : d)));
  }, []);

  useEffect(() => { if (!toolFits(tool, active)) setTool('pan'); }, [tool, activeId]);

  const pane = () => panes.current.get(activeId);

  // CAD Engineer: publish to everyone. Others: keep their own measurements here.
  const save = async () => {
    if (!active) return;
    const done = () => update(active.id, () => ({ savedJson: JSON.stringify(active.measurements), unitChanged: false, edited: false }));
    if (canManage) {
      try {
        await library.update(active.recordId, {
          measurements: active.measurements, notes: active.notes, fileUnit: active.fileUnit, calibration: active.calibration,
        });
        done();
      } catch (error) {
        setNotice(`Could not publish: ${error.message}`);
      }
    } else if (saveAnnotations(active.hash, userName, active)) done();
    else setNotice('Your measurements could not be saved on this browser.');
  };

  // Button and keyboard zoom keep the middle of the drawing still.
  const zoom = steps => {
    const host = rootRef.current?.querySelector(`[data-doc="${activeId}"] .dw-pane-body`);
    if (!host) return;
    pane()?.zoomAt(buttonFactor(speed) ** steps, { x: host.clientWidth / 2, y: host.clientHeight / 2 });
  };

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else rootRef.current?.requestFullscreen?.();
  };

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'F8') { e.preventDefault(); setOrtho(o => !o); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (active) save(); return; }
      if (e.target.closest?.('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') zoom(1);
      else if (e.key === '-') zoom(-1);
      else if (e.key === '0') pane()?.fit();
      else if (e.key.toLowerCase() === 'o') setOrtho(o => !o);
      else if (e.key === 'Escape') { setShowLayers(false); setSheet(''); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // `wanted(layer)` says whether each layer should be visible.
  const setLayers = wanted => {
    const turnOn = active.layers.filter(l => wanted(l) && !l.visible).map(l => l.name);
    const turnOff = active.layers.filter(l => !wanted(l) && l.visible).map(l => l.name);
    const next = active.layers.map(l => ({ ...l, visible: wanted(l) }));
    if (turnOn.length) pane()?.showLayers(turnOn, true);
    if (turnOff.length) pane()?.showLayers(turnOff, false);
    update(activeId, () => ({ layers: next }));
  };

  const button = (label, onClick, props = {}) => (
    <button type="button" onClick={onClick} {...props} className={`dw-btn ${props.className || ''}`}>{label}</button>
  );

  // A toolbar button: icon above its name.
  const command = (icon, label, onClick, props = {}) => (
    <button key={label} type="button" aria-label={label} onClick={onClick} {...props}
      className={`dw-btn dw-cmd ${props.className || ''}`}>
      <Icon name={icon} /><span>{label}</span>
    </button>
  );

  const group = (name, children) => (
    <div className="dw-set" role="group" aria-label={name}>
      <div className="dw-set-buttons">{children}</div>
      <div className="dw-set-name" aria-hidden="true">{name}</div>
    </div>
  );

  const unsaved = active ? hasUnsaved(active) : false;
  const saveName = canManage ? 'Publish' : 'Save';
  // The CAD Engineer always; others unless the uploader switched downloads off.
  const mayDownload = d => canManage || d.record?.download !== false;
  const { bare, ...tapHandlers } = useTapToHide(phone && tool === 'pan' && !sheet);

  const leave = () => { if (discardOk(docs)) onBack(); };
  const toggleSheet = name => setSheet(s => (s === name ? '' : name));
  const pickPan = () => { setTool('pan'); setMeasuring(false); setSheet(''); };
  const toggleMeasure = () => {
    setSheet('');
    if (measuring) { pickPan(); return; }
    setMeasuring(true);
    if (toolFits('distance', active)) setTool('distance');
  };

  const measureCommands = () => (
    <>
      {MEASURE_TOOLS.filter(([id]) => id !== 'calibrate' || canCalibrate).map(([id, label]) => (
        command(id, label, () => setTool(id), { 'aria-pressed': tool === id, disabled: !toolFits(id, active) })
      ))}
      {command('ortho', 'Ortho', () => setOrtho(o => !o), { 'aria-pressed': ortho, title: 'Horizontal and vertical only (O or F8)' })}
      {command('snap', 'Snap', () => setSnapping(s => !s), { 'aria-pressed': snapping, disabled: active?.kind !== 'dxf', title: 'Snap to ends, centres and crossings (DXF)' })}
      {command('undo', 'Undo', () => update(activeId, d => ({ measurements: d.measurements.slice(0, -1) })), { disabled: !active?.measurements.length })}
      {command('clear', 'Clear', () => update(activeId, () => ({ measurements: [] })), { disabled: !active?.measurements.length })}
      {command('save', unsaved ? saveName : `${saveName}ed ✓`.replace('Saveed', 'Saved'), save, { disabled: !unsaved, title: `${saveName} (Ctrl+S)`, className: unsaved ? 'primary' : '' })}
    </>
  );

  const speedControl = () => (
    <label className="dw-speed">
      Speed <output>{speed}×</output>
      <input type="range" aria-label="Zoom speed" min="0.25" max="10" step="0.25" value={speed}
        onChange={e => setSpeed(Number(e.target.value))} />
    </label>
  );

  const unitControls = () => (
    <>
      <label>Show measurements in{' '}
        <select value={unit} onChange={e => setUnit(e.target.value)}>
          {UNIT_CHOICES.map(u => <option key={u}>{u}</option>)}
        </select>
      </label>
      {active.kind === 'dxf' && (
        <label>This file was drawn in{' '}
          <select value={active.fileUnit} onChange={e => update(activeId, () => ({ fileUnit: e.target.value, unitChanged: true }))}>
            <option value="">not stated</option>
            {UNIT_CHOICES.map(u => <option key={u}>{u}</option>)}
          </select>
        </label>
      )}
    </>
  );

  const pageControls = () => active?.kind === 'pdf' && active.pages > 1 && (
    <span className="dw-group">
      {button('‹', () => update(activeId, d => ({ page: d.page - 1 })), { disabled: active.page <= 1, 'aria-label': 'Previous page' })}
      <span>Page {active.page} of {active.pages}</span>
      {button('›', () => update(activeId, d => ({ page: d.page + 1 })), { disabled: active.page >= active.pages, 'aria-label': 'Next page' })}
    </span>
  );

  const warnings = () => (
    <>
      {active.kind === 'dxf'
        ? <span className="dw-warn">No dashed lines or leaders in DXF: check the PDF.</span>
        : <span className="dw-warn">≈ Approximate here: use the DXF for exact values.</span>}
      {active.snapLimited && <span className="dw-warn">Very large drawing: snapping covers only part of it.</span>}
      <span className="dw-warn">Reference only: use the drawing’s dimensions.</span>
    </>
  );

  const recordList = done => records.map(record => (
    <div key={record.id} className="dw-layer">
      {button(record.name, () => { openRecord(record); done(); }, { className: 'dw-saved' })}
    </div>
  ));

  const notesBody = () => (canManage ? (
    <textarea aria-label="Notes for everyone" value={active.notes} maxLength={4000}
      placeholder="Shown to everyone who opens this drawing. Press Publish."
      onChange={e => update(activeId, () => ({ notes: e.target.value, edited: true }))} />
  ) : <p>{active.notes || 'No notes on this drawing.'}</p>);

  const layerList = () => active.layers.map(l => (
    <div key={l.name} className="dw-layer">
      <label>
        <input type="checkbox" checked={l.visible} onChange={e => setLayers(x => (x.name === l.name ? e.target.checked : x.visible))} />
        {l.color != null && <i style={{ background: `#${(l.color & 0xffffff).toString(16).padStart(6, '0')}` }} />}
        {l.displayName || l.name}
      </label>
      {button('Only', () => setLayers(x => x.name === l.name), { 'aria-label': `Show only ${l.displayName || l.name}` })}
    </div>
  ));

  const tabStrip = () => (
    <div className="dw-tabs" role="tablist">
      {docs.map(d => (
        <span key={d.id} className={`dw-tab${d.id === activeId ? ' on' : ''}`}>
          <button type="button" role="tab" aria-selected={d.id === activeId} onClick={() => activate(d.id)}>
            {d.name}{hasUnsaved(d) ? ' •' : ''}
          </button>
          <button type="button" aria-label={`Close ${d.name}`} onClick={() => close(d.id)}>×</button>
        </span>
      ))}
    </div>
  );

  const sheetTitle = { more: 'More', layers: 'Layers', notes: 'Notes', list: 'Drawings' }[sheet];
  const sheetBody = () => {
    if (sheet === 'list') return recordList(() => setSheet(''));
    if (!active) return <p>No drawing is open.</p>;
    if (sheet === 'notes') return <div className="dw-sheet-notes">{notesBody()}</div>;
    if (sheet === 'layers') return (
      <>
        <div className="dw-group">{button('All on', () => setLayers(() => true))}{button('All off', () => setLayers(() => false))}</div>
        {layerList()}
      </>
    );
    return (
      <>
        {docs.length > 1 && tabStrip()}
        <div className="dw-tiles">
          {records.length > 1 && command('saved', 'List', () => setSheet('list'))}
          {command('text', 'Notes', () => setSheet('notes'))}
          {command('text', 'Select text', () => { setTool('text'); setMeasuring(false); setSheet(''); }, { 'aria-pressed': tool === 'text', disabled: !toolFits('text', active) })}
          {command('rotate', 'Rotate', () => pane()?.rotate(), { disabled: active.kind === 'dxf' })}
          {command('zoomOut', 'Zoom out', () => zoom(-1))}
          {command('zoomIn', 'Zoom in', () => zoom(1))}
          {command(background === 'dark' ? 'light' : 'dark', background === 'dark' ? 'Light' : 'Dark',
            () => setBackground(b => (b === 'dark' ? 'light' : 'dark')))}
          {command('one', 'Single', () => setLayout(1), { 'aria-pressed': layout === 1 })}
          {command('two', 'Two', () => setLayout(2), { 'aria-pressed': layout === 2 })}
          {command('full', 'Full screen', toggleFull)}
          {active && mayDownload(active) && (
            <a className="dw-btn dw-cmd" href={active.url} download={active.name} aria-label="Download">
              <Icon name="download" /><span>Download</span>
            </a>
          )}
        </div>
        <div className="dw-sheet-row">{speedControl()}{unitControls()}{pageControls()}</div>
        <div className="dw-sheet-row">{warnings()}</div>
      </>
    );
  };

  return (
    <div ref={rootRef} className={`dw-root${phone ? ' dw-phone' : ''}${phone && bare ? ' dw-bare' : ''}`}>
      {!phone && <div className="dw-bar">
        {group('Drawings', (
          <>
            {onBack && command('back', 'Back', leave)}
            {records.length > 1 && command('saved', 'List', () => setShowList(v => !v), { 'aria-pressed': showList })}
            {command('text', 'Notes', () => setShowNotes(v => !v), { 'aria-pressed': showNotes, disabled: !active })}
            {active && mayDownload(active) && (
              <a className="dw-btn dw-cmd" href={active.url} download={active.name} aria-label="Download">
                <Icon name="download" /><span>Download</span>
              </a>
            )}
          </>
        ))}
        {group('Select', (
          <>
            {command('pan', 'Pan', () => setTool('pan'), { 'aria-pressed': tool === 'pan' })}
            {command('text', 'Text', () => setTool('text'), { 'aria-pressed': tool === 'text', disabled: !toolFits('text', active) })}
          </>
        ))}
        {group('Zoom', (
          <>
            {command('zoomOut', 'Out', () => zoom(-1), { disabled: !active, title: 'Zoom out (-)' })}
            {command('zoomIn', 'In', () => zoom(1), { disabled: !active, title: 'Zoom in (+)' })}
            {command('fit', 'Fit', () => pane()?.fit(), { disabled: !active, title: 'Fit to screen (0)' })}
            {speedControl()}
          </>
        ))}
        {group('View', (
          <>
            {command('rotate', 'Rotate', () => pane()?.rotate(), { disabled: !active || active.kind === 'dxf' })}
            {command('layers', 'Layers', () => setShowLayers(v => !v), { disabled: !active?.layers.length, 'aria-pressed': showLayers })}
            {command(background === 'dark' ? 'light' : 'dark', background === 'dark' ? 'Light' : 'Dark',
              () => setBackground(b => (b === 'dark' ? 'light' : 'dark')))}
            {command('full', 'Full screen', toggleFull)}
            {command('one', 'Single', () => setLayout(1), { 'aria-pressed': layout === 1 })}
            {command('two', 'Two', () => setLayout(2), { 'aria-pressed': layout === 2 })}
            {command('four', 'Four', () => setLayout(4), { 'aria-pressed': layout === 4 })}
          </>
        ))}
        {group('Measure', measureCommands())}
      </div>}

      {phone && !bare && (
        <div className="dw-top">
          {onBack && <button type="button" className="dw-round" aria-label="Back" onClick={leave}><Icon name="back" /></button>}
          <button type="button" className="dw-title" onClick={() => toggleSheet(records.length > 1 ? 'list' : 'more')}>
            {active ? `${active.name}${unsaved ? ' •' : ''}` : 'Drawings'}
          </button>
          {pageControls()}
        </div>
      )}

      {!phone && docs.length > 0 && tabStrip()}

      {!phone && active && (
        <div className="dw-info">
          {unitControls()}
          {pageControls()}
          {warnings()}
        </div>
      )}
      {notice && <div className="dw-notice" role="alert">{notice} {button('Dismiss', () => setNotice(''))}</div>}

      <div className="dw-main">
        {/* Floats over the drawing, so picking a tool never moves it. */}
        {active && HINTS[tool] && <div className="dw-hint">{HINTS[tool]}{ortho && tool !== 'radius' && tool !== 'text' ? ' Ortho is on.' : ''}</div>}
        {!docs.length && <div className="dw-empty"><p>{records.length ? 'Opening…' : 'No drawing to show.'}</p></div>}
        <div className={`dw-grid n${Math.min(layout, Math.max(1, shownCount))}`} {...tapHandlers}>
          {/* A drawing loads when first shown (a DXF needs a visible box to size
              itself) and then stays mounted, so switching tabs keeps its view. */}
          {docs.map(d => (
            <section key={d.id} data-doc={d.id} className={`dw-pane${d.id === activeId && shownCount > 1 ? ' on' : ''}`}
              style={{ display: onScreen.includes(d.id) ? undefined : 'none' }} aria-label={d.name}>
              {shownCount > 1 && <header>{d.name}</header>}
              {seen.current.has(d.id) && (
                <DrawingPane
                  doc={d} tool={d.id === activeId ? tool : 'pan'} unit={unit} speed={speed} ortho={ortho}
                  background={background} snapping={snapping}
                  active={d.id === activeId} onActivate={() => activate(d.id)}
                  onUpdate={change => update(d.id, change)}
                  onCalibrated={(page, value) => {
                    if (canManage) update(d.id, () => ({ edited: true }));   // goes out with Publish
                    else if (!saveCalibration(d.hash, page, value)) setNotice('The scale is set for now but could not be saved.');
                  }}
                  paneRef={view => { if (view) panes.current.set(d.id, view); }}
                />
              )}
            </section>
          ))}
        </div>
        {!phone && showList && (
          <aside className="dw-layers" aria-label="Drawings at this station">
            <div>{button('×', () => setShowList(false), { 'aria-label': 'Close list' })}</div>
            {recordList(() => setShowList(false))}
          </aside>
        )}
        {!phone && showNotes && active && (canManage || active.notes) && (
          <aside className="dw-notes" aria-label="Notes">
            <strong>Notes</strong>
            {notesBody()}
          </aside>
        )}
        {!phone && showLayers && active?.layers.length > 0 && (
          <aside className="dw-layers" aria-label="Layers">
            <div>
              {button('All on', () => setLayers(() => true))}
              {button('All off', () => setLayers(() => false))}
              {button('×', () => setShowLayers(false), { 'aria-label': 'Close layers' })}
            </div>
            {layerList()}
          </aside>
        )}
      </div>

      {phone && sheet && (
        <>
          <div className="dw-scrim" onClick={() => setSheet('')} />
          <div className="dw-sheet" role="dialog" aria-label={sheetTitle}>
            <header><strong>{sheetTitle}</strong>{button('×', () => setSheet(''), { 'aria-label': 'Close' })}</header>
            {sheetBody()}
          </div>
        </>
      )}

      {phone && !bare && (
        <div className="dw-foot">
          {measuring && !sheet && <div className="dw-strip" role="toolbar" aria-label="Measuring tools">{measureCommands()}</div>}
          <div className="dw-dock" role="toolbar" aria-label="Drawing tools">
            {command('pan', 'Pan', pickPan, { 'aria-pressed': tool === 'pan' && !measuring })}
            {command('distance', 'Measure', toggleMeasure, { 'aria-pressed': measuring, disabled: !active })}
            {command('fit', 'Fit', () => pane()?.fit(), { disabled: !active })}
            {command('layers', 'Layers', () => toggleSheet('layers'), { disabled: !active?.layers.length, 'aria-pressed': sheet === 'layers' })}
            {command('more', 'More', () => toggleSheet('more'), { 'aria-pressed': sheet === 'more' })}
          </div>
        </div>
      )}
    </div>
  );
}
