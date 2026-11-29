import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import DxfPane from './DxfPane';
import RasterPane from './RasterPane';
import { attachGestures } from './gestures';
import { textAt, textInRect } from './textItems';
import {
  CLICKS_NEEDED, MM_PER, UNIT_CHOICES, calibrationFrom, describeMeasurement, isExactSnap,
  orthoDirection, orthoPoint, resolveDistance,
} from './geometry';

// One open drawing: the picture, the measurements and text selection drawn over
// it, and the gestures that create them.

export default function DrawingPane({
  doc, tool, unit, speed, ortho, background, snapping, active, onActivate, onUpdate, onCalibrated, paneRef,
}) {
  const viewRef = useRef(null);
  const boxRef = useRef(null);
  const handlers = useRef({});
  const [pending, setPending] = useState([]);   // points of the measurement in progress
  const [hover, setHover] = useState(null);     // where the next point would land
  const [calibrating, setCalibrating] = useState(null);
  const [selected, setSelected] = useState([]); // selected text items
  const [rect, setRect] = useState(null);       // text selection rectangle
  const [copied, setCopied] = useState(false);
  const [, setTick] = useState(0);              // repaint the overlay when the view moves
  const redraw = useCallback(() => setTick(t => t + 1), []);

  const isDxf = doc.kind === 'dxf';
  const key = isDxf ? 0 : doc.page;
  const measurements = [...(doc.shared || []).map(m => ({ ...m, published: true })), ...doc.measurements]
    .filter(m => m.page === key);
  // Millimetres per drawing coordinate: the file's units, or the calibration.
  const mmPerUnit = isDxf ? MM_PER[doc.fileUnit] || null : doc.calibration[key]?.mmPerUnit || null;

  useEffect(() => {
    setPending([]); setHover(null); setCalibrating(null); setSelected([]); setRect(null);
  }, [tool, doc.page]);
  useLayoutEffect(() => { paneRef(viewRef.current); });

  const add = useCallback(measurement => {
    onUpdate(d => ({ measurements: [...d.measurements, { ...measurement, page: key }] }));
  }, [onUpdate, key]);

  const finishArea = useCallback(points => {
    if (points.length < 3) return;
    add({ type: 'area', points, exact: points.every(p => p.exact) });
    setPending([]);
  }, [add]);

  useEffect(() => {
    if (!active) return undefined;
    const onKey = e => {
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.key === 'Escape') { setPending([]); setCalibrating(null); setSelected([]); }
      if (e.key === 'Enter' && tool === 'area') { e.preventDefault(); finishArea(pending); }
      if (e.key === 'Backspace' && pending.length) setPending(p => p.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, tool, pending, finishArea]);

  const pointFrom = (screen, type) => {
    const world = viewRef.current?.toWorld(screen);
    if (!world) return null;
    const reach = type === 'touch' ? 24 : 12;
    const snapped = snapping ? viewRef.current.snap(world, reach) : null;
    return {
      screen, raw: world, reach,
      snap: snapped?.crowded ? 'points close together: zoom in' : snapped?.kind || '',
      world: {
        ...(snapped ? { x: snapped.x, y: snapped.y } : world),
        exact: isExactSnap(snapped?.kind) && !snapped.crowded,
        ...(snapped?.line && { line: snapped.line }),
      },
    };
  };

  const place = (screen, type) => {
    const p = pointFrom(screen, type);
    if (type === 'touch') setHover(null);
    if (!p) return;
    if (tool === 'radius') {
      const arc = viewRef.current.arcAt(p.raw, p.reach);
      if (arc) add({ type: 'radius', radius: arc.r, points: [{ ...arc.c }, p.raw], exact: true });
      return;
    }
    const last = pending[pending.length - 1];
    // Ortho squares area corners and calibration as they are picked; a distance
    // is worked out from both picks together, below.
    const next = ortho && last && (tool === 'area' || tool === 'calibrate') ? orthoPoint(last, p.world) : p.world;
    const points = [...pending, next];
    if (tool === 'area') {
      // Picking the first point again closes the outline.
      const first = pending.length >= 3 && viewRef.current.toScreen(pending[0]);
      if (first && Math.hypot(first.x - p.screen.x, first.y - p.screen.y) <= p.reach) finishArea(pending);
      else setPending(points);
      return;
    }
    if (points.length < CLICKS_NEEDED[tool]) { setPending(points); return; }
    setPending([]);
    if (tool === 'calibrate') setCalibrating({ points, length: '', unit });
    else if (tool === 'distance') {
      const edge = viewRef.current.toWorld({ x: p.screen.x + p.reach, y: p.screen.y });
      const reach = Math.hypot(edge.x - p.raw.x, edge.y - p.raw.y);
      const direction = ortho ? orthoDirection(points[0], points[1]) : 'free';
      add({ type: tool, ...resolveDistance(points[0], points[1], direction, reach) });
    } else add({ type: tool, points, exact: points.every(q => q.exact) });
  };

  const hiddenLayers = () => new Set(doc.layers.filter(l => !l.visible).map(l => l.name));
  const select = items => { setSelected(items); setCopied(false); };

  // The gesture listeners are attached once and always call the latest of these.
  handlers.current = {
    tool,
    speed,
    activate: onActivate,
    panBy: (dx, dy) => viewRef.current?.panBy(dx, dy),
    zoomAt: (factor, at) => viewRef.current?.zoomAt(factor, at),
    hover: (screen, type) => {
      if (tool === 'text') return;
      if (tool !== 'pan' || isDxf) setHover(screen ? pointFrom(screen, type) : null);
    },
    aim: (screen, type) => setHover(pointFrom(screen, type)),
    cancelAim: () => { setHover(null); setRect(null); },
    place,
    tapText: (screen, type) => select(textAt(
      viewRef.current?.texts() || [], viewRef.current.toScreen, screen, type === 'touch' ? 28 : 12, hiddenLayers(),
    )),
    box: (from, to) => setRect({ from, to }),
    boxEnd: (from, to) => {
      setRect(null);
      select(textInRect(viewRef.current?.texts() || [], viewRef.current.toScreen, from, to, hiddenLayers()));
    },
  };
  useEffect(() => attachGestures(boxRef.current, () => handlers.current), []);

  const saveCalibration = e => {
    e.preventDefault();
    const result = calibrationFrom(calibrating.points[0], calibrating.points[1], calibrating.length, calibrating.unit);
    if (!result) return;
    onUpdate(d => ({ calibration: { ...d.calibration, [key]: result } }));
    onCalibrated(key, result);
    setCalibrating(null);
  };

  const selectedText = selected.map(s => s.str).join('\n');
  const copy = async e => {
    const box = e.currentTarget.closest('.dw-pop').querySelector('textarea');
    try {
      await navigator.clipboard.writeText(selectedText);
      setCopied(true);
    } catch {
      box.select(); // the browser blocked the clipboard: leave it selected to copy by hand
    }
  };

  const at = p => viewRef.current?.toScreen(p);
  const shape = (points, closed) => {
    const s = points.map(at);
    if (s.some(p => !p)) return null;
    return { d: s.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ') + (closed ? ' Z' : ''), s };
  };
  const labelAt = (m, s) => {
    if (m.type === 'angle') return s[1];
    if (m.type === 'area') return { x: s.reduce((t, p) => t + p.x, 0) / s.length, y: s.reduce((t, p) => t + p.y, 0) / s.length };
    return { x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2 };
  };
  const measuring = tool !== 'pan' && tool !== 'text';
  const lastPick = pending[pending.length - 1];
  const aimed = hover && (ortho && lastPick && tool !== 'angle' ? orthoPoint(lastPick, hover.world) : hover.world);
  const draft = measuring && pending.length ? [...pending, ...(aimed ? [aimed] : [])] : [];
  const draftShape = draft.length ? shape(draft, tool === 'area' && draft.length > 2) : null;
  const marker = measuring && hover && at(hover.world);

  const View = isDxf ? DxfPane : RasterPane;

  return (
    <div ref={boxRef} className={`dw-pane-body${tool !== 'pan' ? ' measuring' : ''}`}>
      <View
        ref={viewRef} url={doc.url} kind={doc.kind} page={doc.page} background={background}
        onViewChange={redraw}
        onReady={info => {
          onUpdate(d => (isDxf
            ? { layers: info.layers, fileUnit: d.fileUnit || info.unit, snapLimited: info.snapLimited }
            : { pages: info.pages, layers: info.layers }));
          redraw();
        }}
      />

      <svg className="dw-overlay">
        {selected.map((item, i) => {
          const g = shape(item.box, true);
          return g && <path key={i} d={g.d} className="dw-text-hit" />;
        })}
        {rect && (
          <rect className="dw-select-rect" x={Math.min(rect.from.x, rect.to.x)} y={Math.min(rect.from.y, rect.to.y)}
            width={Math.abs(rect.to.x - rect.from.x)} height={Math.abs(rect.to.y - rect.from.y)} />
        )}
        {measurements.map((m, i) => {
          const g = shape(m.points, m.type === 'area');
          if (!g) return null;
          const label = labelAt(m, g.s);
          const text = describeMeasurement(m, mmPerUnit, unit)
            || (isDxf ? 'Choose the file units' : 'Not calibrated');
          return (
            <g key={i} className={m.published ? 'dw-published' : undefined}>
              <path d={g.d} className={m.type === 'area' ? 'dw-line area' : 'dw-line'} />
              {g.s.map((p, j) => <circle key={j} cx={p.x} cy={p.y} r="3.5" className="dw-dot" />)}
              <text x={label.x} y={label.y - 8} className="dw-label">{text}</text>
            </g>
          );
        })}
        {draftShape && <path d={draftShape.d} className="dw-line draft" />}
        {pending.map((p, i) => { const s = at(p); return s && <circle key={i} cx={s.x} cy={s.y} r="3.5" className="dw-dot" />; })}
        {marker && (
          <g className={hover.snap ? 'dw-snap on' : 'dw-snap'}>
            <circle cx={marker.x} cy={marker.y} r="10" />
            <path d={`M${marker.x - 18} ${marker.y}h36M${marker.x} ${marker.y - 18}v36`} />
          </g>
        )}
        {marker && hover.snap && <text x={marker.x + 14} y={marker.y - 14} className="dw-snap-name">{hover.snap}</text>}
      </svg>

      {isDxf && hover && mmPerUnit && (
        <div className="dw-coords">
          X {(hover.world.x * (mmPerUnit / MM_PER[unit])).toFixed(2)} · Y {(hover.world.y * (mmPerUnit / MM_PER[unit])).toFixed(2)} {unit}
        </div>
      )}
      {tool === 'area' && pending.length >= 3 && (
        <button type="button" className="dw-pop dw-finish" onClick={() => finishArea(pending)}>Finish area</button>
      )}
      {tool === 'text' && selected.length > 0 && (
        <div className="dw-pop dw-textbox">
          {/* The PDF library does not say which layer a piece of text is on. */}
          {!isDxf && doc.layers.some(l => !l.visible) && <p>May include text from hidden layers.</p>}
          <textarea readOnly aria-label="Selected text" value={selectedText} rows={Math.min(6, selectedText.split('\n').length)} />
          <div>
            <button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            <button type="button" onClick={() => setSelected([])}>Close</button>
          </div>
        </div>
      )}
      {calibrating && (
        <form className="dw-pop dw-calibrate" onSubmit={saveCalibration}>
          <label htmlFor={`cal-${doc.id}`}>Real length between the two points</label>
          <div>
            <input id={`cal-${doc.id}`} type="number" inputMode="decimal" min="0" step="any" autoFocus value={calibrating.length}
              onChange={e => setCalibrating(c => ({ ...c, length: e.target.value }))} />
            <select aria-label="Unit of that length" value={calibrating.unit} onChange={e => setCalibrating(c => ({ ...c, unit: e.target.value }))}>
              {UNIT_CHOICES.map(u => <option key={u}>{u}</option>)}
            </select>
            <button type="submit">Set scale</button>
            <button type="button" onClick={() => setCalibrating(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
